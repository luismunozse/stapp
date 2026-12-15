/**
 * Fotos de un reclamo de garantía (migración 444, tabla reclamos_garantia_fotos).
 *
 * Quién puede subir o ver lo resuelve quien llama (la ruta lee el reclamo con
 * leerReclamoEnAlcance). Acá: tope de fotos, límite de storage del plan,
 * subida, registro y, si algo falla después de subir, borrar el archivo para
 * no dejar huérfanos en el bucket.
 */
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { base64ToBuffer, deleteFile, uploadReclamoPhoto } from "@/lib/storage"
import { firmarCampo } from "@/lib/storage-privado"
import { enforcePlanLimit, isPlanLimitError, planLimitErrorResponse } from "@/lib/plan-limits"
import { updateStorageUsage } from "@/lib/subscriptions"

import { FOTOS_RECLAMO_MAX } from "./fotos-reclamo-limites"

export { FOTOS_RECLAMO_MAX }
const MAX_BYTES = 5 * 1024 * 1024

export interface FotoReclamo {
  id: string
  url: string
  createdAt: string
}

type FilaFoto = { id: string; storage_path: string; created_at: string; url?: string | null }

async function firmar(organizationId: string, filas: FilaFoto[]): Promise<FotoReclamo[]> {
  const firmadas = await firmarCampo("FOTOS_ORDENES", filas.map((f) => ({ ...f, url: f.storage_path })), "url", {
    campoPath: "storage_path",
    prefijo: organizationId,
  })
  return firmadas
    .filter((f) => typeof f.url === "string" && f.url)
    .map((f) => ({ id: f.id, url: f.url as string, createdAt: f.created_at }))
}

export async function listarFotosReclamo(organizationId: string, reclamoId: string): Promise<FotoReclamo[]> {
  const { data, error } = await supabaseAdmin
    .from("reclamos_garantia_fotos")
    .select("id, storage_path, created_at")
    .eq("reclamo_id", reclamoId)
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: true })
  if (error) throw error
  return firmar(organizationId, (data ?? []) as FilaFoto[])
}

export interface FotoReclamoAGuardar {
  organizationId: string
  reclamoId: string
  /** Base64 sin el prefijo data:...;base64, */
  data: string
  mime: string
  userId: string
}

export async function guardarFotoReclamo(
  input: FotoReclamoAGuardar
): Promise<{ foto: FotoReclamo } | { error: NextResponse }> {
  const { organizationId, reclamoId, data, mime, userId } = input

  const { count, error: countError } = await supabaseAdmin
    .from("reclamos_garantia_fotos")
    .select("id", { count: "exact", head: true })
    .eq("reclamo_id", reclamoId)
    .eq("organization_id", organizationId)
  if (countError) throw countError
  if ((count ?? 0) >= FOTOS_RECLAMO_MAX) {
    return { error: NextResponse.json({ error: `Un reclamo admite hasta ${FOTOS_RECLAMO_MAX} fotos.` }, { status: 400 }) }
  }

  const limite = await enforcePlanLimit(organizationId, "storage")
  if (limite) return { error: limite }

  if (data.length * 0.75 > MAX_BYTES) {
    return { error: NextResponse.json({ error: "La imagen excede el tamaño máximo de 5MB" }, { status: 400 }) }
  }

  const buffer = base64ToBuffer(data)
  const { path } = await uploadReclamoPhoto(organizationId, reclamoId, buffer, mime)

  let fila: FilaFoto
  try {
    const { data: insertada, error } = await supabaseAdmin
      .from("reclamos_garantia_fotos")
      .insert({ reclamo_id: reclamoId, storage_path: path, mime, size: buffer.length, created_by: userId })
      .select("id, storage_path, created_at")
      .single()
    if (error || !insertada) throw error ?? new Error("No se registró la foto del reclamo")
    fila = insertada as FilaFoto
  } catch (err) {
    await deleteFile("FOTOS_ORDENES", path)
    throw err
  }

  // El conteo de arriba no ve otra subida en paralelo: se vuelve a contar con
  // la foto ya registrada y, si el reclamo se pasó del tope, esta se deshace.
  const { count: despues, error: recuentoError } = await supabaseAdmin
    .from("reclamos_garantia_fotos")
    .select("id", { count: "exact", head: true })
    .eq("reclamo_id", reclamoId)
    .eq("organization_id", organizationId)
  if (recuentoError) throw recuentoError
  if ((despues ?? 0) > FOTOS_RECLAMO_MAX) {
    await supabaseAdmin.from("reclamos_garantia_fotos").delete().eq("id", fila.id).eq("organization_id", organizationId)
    await deleteFile("FOTOS_ORDENES", path)
    return { error: NextResponse.json({ error: `Un reclamo admite hasta ${FOTOS_RECLAMO_MAX} fotos.` }, { status: 400 }) }
  }

  // La RPC raisea si se pasa el límite del plan (carrera que el pre-check no ve): se deshace todo.
  const { error: usoError } = await updateStorageUsage(organizationId, buffer.length)
  if (usoError) {
    if (isPlanLimitError(usoError)) {
      await deleteFile("FOTOS_ORDENES", path)
      await supabaseAdmin.from("reclamos_garantia_fotos").delete().eq("id", fila.id)
      return { error: planLimitErrorResponse(usoError) }
    }
    console.error("Error updating storage usage:", usoError)
  }

  const [foto] = await firmar(organizationId, [fila])
  return { foto: foto ?? { id: fila.id, url: "", createdAt: fila.created_at } }
}

/** Borra la foto (fila + archivo). Devuelve false si no existe en esa org y reclamo. */
export async function borrarFotoReclamo(
  organizationId: string,
  reclamoId: string,
  fotoId: string,
  puedeBorrar: (creadaPor: string | null) => boolean
): Promise<"borrada" | "no_existe" | "prohibido"> {
  const { data, error } = await supabaseAdmin
    .from("reclamos_garantia_fotos")
    .select("id, storage_path, size, created_by")
    .eq("id", fotoId)
    .eq("reclamo_id", reclamoId)
    .eq("organization_id", organizationId)
    .maybeSingle()
  if (error) throw error
  if (!data) return "no_existe"
  if (!puedeBorrar((data as { created_by?: string | null }).created_by ?? null)) return "prohibido"

  // Primero el archivo: si el storage falla, no cambia nada y se puede
  // reintentar. Al revés quedaría el archivo suelto y el uso sin descontar.
  await deleteFile("FOTOS_ORDENES", (data as { storage_path: string }).storage_path)
  const { error: delError } = await supabaseAdmin
    .from("reclamos_garantia_fotos")
    .delete()
    .eq("id", fotoId)
    .eq("organization_id", organizationId)
  if (delError) throw delError
  const size = Number((data as { size?: number }).size ?? 0)
  if (size > 0) await updateStorageUsage(organizationId, -size)
  return "borrada"
}
