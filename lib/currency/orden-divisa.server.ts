/**
 * Multimoneda S6: lo que necesita una ruta de órdenes para cargar una línea en divisa.
 *
 * Una sola cotización por orden (REQ-4.1/4.4): si la orden ya tiene `tipo_cambio`, se usa esa;
 * si no, la vigente de la organización, y la RPC la fija con la orden bloqueada. Si entre la
 * lectura y la RPC otro request la fijó o la cambió, la RPC responde `COTIZACION_ORDEN` con la
 * vigente y `conCotizacionDeOrden` reintenta una vez con esa.
 */
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { unidadRedondeo, type MonedaExtranjera } from "./convert"
import { cargarConfigMoneda, resolverTipoCambio } from "./tipo-cambio.server"
import { mensajeNoVendible, type MotivoNoVendible } from "./venta-divisa"

export interface CotizacionOrden {
  moneda: MonedaExtranjera
  tipoCambio: number
  fuente: string
  /** Unidad de redondeo de la conversión (REQ-1.4). */
  unidad: number
}

type ResultadoCotizacion = { ok: true; cotizacion: CotizacionOrden } | { ok: false; respuesta: NextResponse }

/**
 * Cotización que debe usar una línea en `moneda` de la orden, o el 409 de por qué no se puede
 * (función apagada, otra divisa, sin cotización). `nombre` es el ítem, para el mensaje.
 */
export async function cotizacionParaOrden(params: {
  ordenId: string
  organizationId: string
  moneda: MonedaExtranjera
  nombre: string
}): Promise<ResultadoCotizacion> {
  const { ordenId, organizationId, moneda, nombre } = params
  const { config } = await cargarConfigMoneda(organizationId)
  const unidad = unidadRedondeo(config.redondeoConversion, config.monedaLocal)

  const rechazo = (motivo: MotivoNoVendible) => ({
    ok: false as const,
    respuesta: NextResponse.json(
      { error: mensajeNoVendible(motivo, nombre, moneda), code: "ITEM_EN_DIVISA", motivo },
      { status: 409 }
    ),
  })

  // Con la función apagada o con otra divisa, la línea no entra aunque la orden tenga cotización.
  if (!config.habilitada) return rechazo("DESHABILITADA")
  if (moneda !== config.monedaExtranjera) return rechazo("OTRA_DIVISA")

  const { data: orden, error } = await supabaseAdmin
    .from("ordenes_servicio")
    .select("tipo_cambio, tipo_cambio_fuente")
    .eq("id", ordenId)
    .eq("organization_id", organizationId)
    .single()
  if (error) throw error

  const deLaOrden = orden?.tipo_cambio != null ? Number(orden.tipo_cambio) : null
  // Sin líneas en divisa (se borraron todas), la cotización vieja ya no ata: va la del día,
  // igual que en asegurar_tipo_cambio_orden.
  const vigente = deLaOrden != null && Number.isFinite(deLaOrden) && deLaOrden > 0 && (await tieneLineasEnDivisa(ordenId))
  if (vigente && deLaOrden != null) {
    return {
      ok: true,
      cotizacion: { moneda, tipoCambio: deLaOrden, fuente: orden?.tipo_cambio_fuente ?? config.fuente, unidad },
    }
  }

  const tc = await resolverTipoCambio(organizationId)
  if (!tc.disponible) return rechazo("SIN_COTIZACION")
  return { ok: true, cotizacion: { moneda, tipoCambio: tc.valor, fuente: tc.fuente, unidad } }
}

async function tieneLineasEnDivisa(ordenId: string): Promise<boolean> {
  const [rep, srv] = await Promise.all([
    supabaseAdmin.from("repuestos_orden").select("id", { count: "exact", head: true }).eq("orden_id", ordenId).not("moneda_origen", "is", null),
    supabaseAdmin.from("servicios_orden").select("id", { count: "exact", head: true }).eq("orden_id", ordenId).not("moneda_origen", "is", null),
  ])
  if (rep.error) throw rep.error
  if (srv.error) throw srv.error
  if ((rep.count ?? 0) + (srv.count ?? 0) > 0) return true
  // S7 (455): las líneas en divisa del presupuesto del que nació la orden atan igual que las propias.
  const heredadas = await supabaseAdmin
    .from("cotizaciones")
    .select("id, items_cotizacion!inner(id)", { count: "exact", head: true })
    .eq("orden_id", ordenId)
    .eq("convertida_a_orden_id", ordenId)
    .is("deleted_at", null)
    .is("reemplazada_por", null)
    .neq("estado", "RECHAZADA")
    .not("items_cotizacion.moneda_origen", "is", null)
  if (heredadas.error) throw heredadas.error
  return (heredadas.count ?? 0) > 0
}

interface ResultadoRpc {
  error?: string
  code?: string
  tipo_cambio?: number | string
  [k: string]: unknown
}

/**
 * Llama a la RPC con la cotización de la orden y, si la RPC dice que la orden ya tiene otra
 * (`COTIZACION_ORDEN`), reintenta una vez con esa.
 */
export async function conCotizacionDeOrden<T extends ResultadoRpc>(
  cotizacion: CotizacionOrden,
  llamar: (c: CotizacionOrden) => Promise<T>
): Promise<T> {
  const primero = await llamar(cotizacion)
  if (primero?.code !== "COTIZACION_ORDEN") return primero
  const vigente = Number(primero.tipo_cambio)
  if (!Number.isFinite(vigente) || vigente <= 0) return primero
  return llamar({ ...cotizacion, tipoCambio: vigente })
}

/** Respuesta HTTP para un error de las RPC de órdenes en divisa (443). */
export function respuestaErrorDivisa(result: ResultadoRpc): NextResponse | null {
  if (!result?.error) return null
  const status =
    result.code === "COTIZACION_ORDEN" || result.code === "ITEM_EN_DIVISA" ? 409 :
    result.code === "SIN_COTIZACION" || result.code === "PRECIO_ORIGEN" ? 400 :
    null
  if (status == null) return null
  return NextResponse.json({ error: result.error, code: result.code }, { status })
}
