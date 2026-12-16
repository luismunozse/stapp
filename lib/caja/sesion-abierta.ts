import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { MENSAJE_CAJA_CERRADA } from "@/lib/caja/mensajes"

/**
 * ¿Hay una sesión de caja ABIERTA donde cae una venta?
 *
 * El arqueo de una sesión suma los movimientos de SU sucursal desde que se abrió
 * (app/api/caja/sesiones/[id]/cerrar), así que "caja abierta" para una venta es
 * una sesión abierta en la sucursal de la venta. Con `sucursalId` null (org sin
 * sucursal resuelta) vale cualquier sesión abierta de la organización.
 *
 * Devuelve null si la consulta falla: quien llama decide qué hacer con la duda.
 * `limit(1)` y no `maybeSingle()`: con sucursalId null puede haber varias
 * abiertas y maybeSingle daría error en vez de "sí".
 */
export async function haySesionCajaAbierta(
  organizationId: string,
  sucursalId: string | null
): Promise<boolean | null> {
  let query = supabaseAdmin
    .from("sesiones_caja")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("estado", "ABIERTA")
  if (sucursalId) query = query.eq("sucursal_id", sucursalId)
  const { data, error } = await query.limit(1)
  if (error) return null
  return Array.isArray(data) && data.length > 0
}

/**
 * ¿La org prendió "exigir caja abierta" (migración 450)? Columna ausente o error
 * de lectura = apagado: el interruptor es opt-in y no puede frenar a quien no
 * lo pidió.
 */
export async function orgExigeCajaAbierta(organizationId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("organizations")
    .select("pos_exige_caja_abierta")
    .eq("id", organizationId)
    .single()
  if (error || !data) return false
  return (data as { pos_exige_caja_abierta?: boolean }).pos_exige_caja_abierta === true
}

/**
 * Respuesta para cortar un cobro o una venta cuando la org exige caja abierta y
 * no la hay en `sucursalId` (la sucursal que va a arquear esa plata). Null = se
 * puede seguir.
 *
 * `exige` permite pasar el flag ya leído (POST /api/ventas lo tiene en la fila de
 * la org); sin él se lee acá. Si la consulta de la sesión falla no se cobra
 * (503): con el interruptor prendido, plata sin caja es justo lo que la org pidió
 * evitar.
 */
export async function bloqueoCajaCerrada(
  organizationId: string,
  sucursalId: string | null,
  exige?: boolean
): Promise<NextResponse | null> {
  const exigida = exige ?? (await orgExigeCajaAbierta(organizationId))
  if (!exigida) return null
  const abierta = await haySesionCajaAbierta(organizationId, sucursalId)
  if (abierta === true) return null
  return abierta === false
    ? NextResponse.json({ error: MENSAJE_CAJA_CERRADA, code: "CAJA_CERRADA" }, { status: 409 })
    : NextResponse.json({ error: "No se pudo verificar si la caja está abierta. Volvé a intentar." }, { status: 503 })
}
