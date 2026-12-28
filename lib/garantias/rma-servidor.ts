/** Lecturas y escrituras de los reclamos al proveedor (migración 446). Solo ADMIN: lo exigen las rutas. */
import { z } from "zod"
import { supabaseAdmin } from "@/lib/supabase"
import { DEFAULT_TIMEZONE, todayInTimeZone } from "@/lib/timezone"
import { ErrorReclamo } from "./errores"
import type { FilaVistaGarantia } from "./listado"
import {
  ESTADOS_RMA,
  fechasDeEstado,
  recuperaMonto,
  type EstadoRma,
  type RespuestaRma,
  type RmaApi,
  type SugerenciaRma,
} from "./rma"

const COLUMNAS =
  "id, proveedor_id, proveedor_nombre, descripcion, estado, monto_reclamado, monto_recuperado, fecha_envio, fecha_respuesta, notas, created_at"

const ID = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "Id inválido")
const MONTO = z.number().min(0, "El monto no puede ser negativo.").max(9_999_999_999, "El monto es demasiado grande.")
const DIA = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha no es válida.")
  .refine((d) => {
    const f = new Date(`${d}T00:00:00Z`)
    return !Number.isNaN(f.getTime()) && f.toISOString().slice(0, 10) === d
  }, "La fecha no es válida.")

export const rmaSchema = z.object({
  proveedorId: ID,
  descripcion: z.string().trim().min(1, "Escribí qué le reclamás.").max(300),
  estado: z.enum(ESTADOS_RMA, { message: "Ese estado no existe." }),
  montoReclamado: MONTO.optional().nullable(),
  montoRecuperado: MONTO.optional().nullable(),
  fechaEnvio: DIA.optional().nullable(),
  fechaRespuesta: DIA.optional().nullable(),
  notas: z.string().trim().max(1000).optional().nullable(),
})
export const rmaNuevoSchema = rmaSchema.extend({
  inventarioId: ID.optional().nullable(),
  serieId: ID.optional().nullable(),
  /** La genera la pantalla una vez por formulario: un doble clic no crea dos. */
  clave: ID,
})
export type DatosRma = z.infer<typeof rmaSchema>

interface FilaRma {
  id: string
  proveedor_id: string | null
  proveedor_nombre: string
  descripcion: string
  estado: EstadoRma
  monto_reclamado: unknown
  monto_recuperado: unknown
  fecha_envio: string | null
  fecha_respuesta: string | null
  notas: string | null
  created_at: string
}

export function formatRma(f: FilaRma): RmaApi {
  return {
    id: f.id,
    proveedorId: f.proveedor_id,
    proveedor: f.proveedor_nombre,
    descripcion: f.descripcion,
    estado: f.estado,
    montoReclamado: f.monto_reclamado == null ? null : Number(f.monto_reclamado),
    montoRecuperado: Number(f.monto_recuperado) || 0,
    fechaEnvio: f.fecha_envio,
    fechaRespuesta: f.fecha_respuesta,
    notas: f.notas,
    creado: f.created_at,
  }
}

type ReclamoRma = { id: string; estado: string; serie_id?: string | null; cantidad?: number | null }

function exigirAceptado(reclamo: ReclamoRma) {
  if (reclamo.estado !== "ACEPTADO" && reclamo.estado !== "RESUELTO") {
    throw new ErrorReclamo(409, "RECLAMO_NO_ACEPTADO", "Primero hay que aceptar el reclamo de garantía.")
  }
}

const aNumero = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100) / 100)

/** Lo que se le puede reclamar: los repuestos de la orden original o el producto vendido. */
async function sugerenciasRma(organizationId: string, reclamo: ReclamoRma, garantia: FilaVistaGarantia): Promise<SugerenciaRma[]> {
  const proveedorDe = async (ids: (string | null)[]) => {
    const inv = [...new Set(ids.filter((v): v is string => !!v))]
    if (inv.length === 0) return new Map<string, string | null>()
    const { data, error } = await supabaseAdmin
      .from("inventario")
      .select("id, proveedor_id")
      .eq("organization_id", organizationId)
      .in("id", inv)
    if (error) throw error
    return new Map(((data ?? []) as { id: string; proveedor_id: string | null }[]).map((i) => [i.id, i.proveedor_id]))
  }

  if (garantia.origen === "REPARACION") {
    if (!garantia.orden_id) return []
    const { data, error } = await supabaseAdmin
      .from("repuestos_orden")
      .select("id, inventario_id, nombre, precio_unitario")
      .eq("orden_id", garantia.orden_id)
      .order("id", { ascending: true })
    if (error) throw error
    const filas = (data ?? []) as { id: string; inventario_id: string | null; nombre: string | null; precio_unitario: unknown }[]
    const proveedores = await proveedorDe(filas.map((f) => f.inventario_id))
    return filas.map((f) => ({
      clave: f.id,
      descripcion: f.nombre?.trim() || "Repuesto",
      inventarioId: f.inventario_id,
      serieId: null,
      proveedorId: (f.inventario_id && proveedores.get(f.inventario_id)) || null,
      // repuestos_orden.precio_unitario es el COSTO de una unidad, en moneda local (443).
      costo: aNumero(f.precio_unitario),
    }))
  }

  const { data: gv, error: errGv } = await supabaseAdmin
    .from("garantias_venta")
    .select("item_venta_id, venta_id")
    .eq("id", garantia.id)
    .eq("organization_id", organizationId)
    .maybeSingle()
  if (errGv) throw errGv
  if (!gv) return []
  const { data: item, error } = await supabaseAdmin
    .from("items_venta")
    .select("id, descripcion, inventario_id, costo_unitario_snapshot")
    .eq("id", gv.item_venta_id)
    .eq("venta_id", gv.venta_id)
    .maybeSingle()
  if (error) throw error
  if (!item) return []
  const inventarioId = (item.inventario_id as string | null) ?? null
  // Proveedor: el del lote de la unidad vendida si se conoce; si no, el del producto.
  let proveedorId: string | null = null
  if (reclamo.serie_id) {
    const { data: serie } = await supabaseAdmin
      .from("inventario_series")
      .select("lote_id")
      .eq("id", reclamo.serie_id)
      .eq("organization_id", organizationId)
      .maybeSingle()
    if (serie?.lote_id) {
      const { data: lote } = await supabaseAdmin
        .from("inventario_lotes")
        .select("proveedor_id")
        .eq("id", serie.lote_id)
        .eq("organization_id", organizationId)
        .maybeSingle()
      proveedorId = (lote?.proveedor_id as string | null | undefined) ?? null
    }
  }
  if (!proveedorId && inventarioId) proveedorId = (await proveedorDe([inventarioId])).get(inventarioId) ?? null
  const unitario = aNumero(item.costo_unitario_snapshot)
  return [
    {
      clave: item.id as string,
      descripcion: item.descripcion as string,
      inventarioId,
      serieId: reclamo.serie_id ?? null,
      proveedorId,
      costo: unitario === null ? null : aNumero(unitario * (reclamo.cantidad ?? 1)),
    },
  ]
}

export async function leerRma(organizationId: string, reclamo: ReclamoRma, garantia: FilaVistaGarantia): Promise<RespuestaRma> {
  exigirAceptado(reclamo)
  const [rmaR, provR, sugerencias] = await Promise.all([
    supabaseAdmin
      .from("reclamos_proveedor")
      .select(COLUMNAS)
      .eq("organization_id", organizationId)
      .eq("reclamo_id", reclamo.id)
      .order("created_at", { ascending: true }),
    supabaseAdmin
      .from("proveedores")
      .select("id, nombre, activo")
      .eq("organization_id", organizationId)
      .order("nombre", { ascending: true })
      .limit(1000),
    sugerenciasRma(organizationId, reclamo, garantia),
  ])
  if (rmaR.error) throw rmaR.error
  if (provR.error) throw provR.error
  return {
    reclamos: ((rmaR.data ?? []) as unknown as FilaRma[]).map(formatRma),
    sugerencias,
    proveedores: ((provR.data ?? []) as { id: string; nombre: string; activo: boolean | null }[])
      .filter((p) => p.activo !== false)
      .map((p) => ({ id: p.id, nombre: p.nombre })),
  }
}

/** Las columnas que se guardan, ya coherentes con el estado. */
async function filaDesdeDatos(organizationId: string, d: DatosRma) {
  if (recuperaMonto(d.estado) && d.montoRecuperado == null) {
    throw new ErrorReclamo(400, "MONTO_REQUERIDO", "Indicá cuánto recuperaste del proveedor.")
  }
  const [provR, orgR] = await Promise.all([
    supabaseAdmin.from("proveedores").select("id, nombre").eq("id", d.proveedorId).eq("organization_id", organizationId).maybeSingle(),
    supabaseAdmin.from("organizations").select("zona_horaria").eq("id", organizationId).maybeSingle(),
  ])
  if (provR.error) throw provR.error
  if (!provR.data) throw new ErrorReclamo(400, "PROVEEDOR_INVALIDO", "Ese proveedor no existe.")
  const fechas = fechasDeEstado(d.estado, {
    envio: d.fechaEnvio,
    respuesta: d.fechaRespuesta,
    hoy: todayInTimeZone((orgR.data?.zona_horaria as string | null) ?? DEFAULT_TIMEZONE),
  })
  if (fechas.fecha_envio && fechas.fecha_respuesta && fechas.fecha_respuesta < fechas.fecha_envio) {
    throw new ErrorReclamo(400, "FECHAS_INVALIDAS", "La respuesta no puede ser anterior al envío.")
  }
  return {
    proveedor_id: d.proveedorId,
    proveedor_nombre: provR.data.nombre as string,
    descripcion: d.descripcion,
    estado: d.estado,
    monto_reclamado: d.montoReclamado ?? null,
    // Sin respuesta o rechazado no hay nada recuperado, mande lo que mande la pantalla.
    monto_recuperado: recuperaMonto(d.estado) ? d.montoRecuperado! : 0,
    notas: d.notas || null,
    ...fechas,
  }
}

function errorDeRma(error: { code?: string; message?: string }): unknown {
  const m = /^(RECLAMO_NO_ACEPTADO|PROVEEDOR_INVALIDO|PRODUCTO_INVALIDO|SERIE_INVALIDA): ([\s\S]+)$/.exec(error.message ?? "")
  return m ? new ErrorReclamo(m[1] === "RECLAMO_NO_ACEPTADO" ? 409 : 400, m[1], m[2]) : error
}

export async function crearRma(p: {
  organizationId: string
  userId: string
  reclamo: ReclamoRma
  datos: z.infer<typeof rmaNuevoSchema>
}): Promise<{ rma: RmaApi; repetido: boolean }> {
  exigirAceptado(p.reclamo)
  const fila = await filaDesdeDatos(p.organizationId, p.datos)
  const { data, error } = await supabaseAdmin
    .from("reclamos_proveedor")
    .insert({
      ...fila,
      reclamo_id: p.reclamo.id,
      organization_id: p.organizationId,
      inventario_id: p.datos.inventarioId ?? null,
      serie_id: p.datos.serieId ?? null,
      clave_idempotencia: p.datos.clave,
      created_by: p.userId,
    })
    .select(COLUMNAS)
    .single()
  if (error?.code === "23505") {
    // Doble clic o reintento: el primero ya lo cargó.
    const { data: previo, error: errPrevio } = await supabaseAdmin
      .from("reclamos_proveedor")
      .select(COLUMNAS)
      .eq("organization_id", p.organizationId)
      .eq("reclamo_id", p.reclamo.id)
      .eq("clave_idempotencia", p.datos.clave)
      .single()
    if (errPrevio) throw errPrevio
    return { rma: formatRma(previo as unknown as FilaRma), repetido: true }
  }
  if (error) throw errorDeRma(error)
  return { rma: formatRma(data as unknown as FilaRma), repetido: false }
}

const noEncontrado = () => new ErrorReclamo(404, "RMA_NO_ENCONTRADO", "No encontramos ese reclamo al proveedor.")

export async function editarRma(p: {
  organizationId: string
  reclamoId: string
  rmaId: string
  datos: DatosRma
}): Promise<{ antes: RmaApi; rma: RmaApi }> {
  const { data: actual, error: errActual } = await supabaseAdmin
    .from("reclamos_proveedor")
    .select(COLUMNAS)
    .eq("id", p.rmaId)
    .eq("reclamo_id", p.reclamoId)
    .eq("organization_id", p.organizationId)
    .maybeSingle()
  if (errActual) throw errActual
  if (!actual) throw noEncontrado()
  const { data, error } = await supabaseAdmin
    .from("reclamos_proveedor")
    .update(await filaDesdeDatos(p.organizationId, p.datos))
    .eq("id", p.rmaId)
    .eq("reclamo_id", p.reclamoId)
    .eq("organization_id", p.organizationId)
    .select(COLUMNAS)
    .single()
  if (error) throw errorDeRma(error)
  return { antes: formatRma(actual as unknown as FilaRma), rma: formatRma(data as unknown as FilaRma) }
}

/** Borra uno cargado por error. Lo ya enviado o respondido queda en el historial. */
export async function borrarRma(p: { organizationId: string; reclamoId: string; rmaId: string }): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from("reclamos_proveedor")
    .delete()
    .eq("id", p.rmaId)
    .eq("reclamo_id", p.reclamoId)
    .eq("organization_id", p.organizationId)
    .eq("estado", "PENDIENTE")
    .select("id")
  if (error) throw error
  if ((data ?? []).length > 0) return
  const { data: existe } = await supabaseAdmin
    .from("reclamos_proveedor")
    .select("id")
    .eq("id", p.rmaId)
    .eq("reclamo_id", p.reclamoId)
    .eq("organization_id", p.organizationId)
    .maybeSingle()
  if (!existe) throw noEncontrado()
  throw new ErrorReclamo(409, "RMA_YA_ENVIADO", "Solo se puede borrar mientras está por enviar.")
}
