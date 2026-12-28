/**
 * Multimoneda S7: lo que necesitan POST y PUT de /api/cotizaciones para guardar líneas en divisa.
 *
 * Solo se llama cuando el presupuesto tiene, o va a tener, algo en divisa: un presupuesto en moneda
 * local no pasa por acá y hace las mismas consultas que siempre.
 */
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import type { MonedaExtranjera } from "./convert"
import {
  resolverLineasPresupuesto,
  type CotizacionDocumento,
  type FilaGuardada,
  type ItemCatalogoPresupuesto,
  type LineaDivisaPresupuesto,
  type LineaPedidaPresupuesto,
} from "./presupuesto-divisa"
import { cargarConfigMoneda, resolverTipoCambio } from "./tipo-cambio.server"

export type ResultadoDivisaPresupuesto =
  | {
      ok: true
      lineas: Array<LineaDivisaPresupuesto | null>
      /** null = ninguna línea en divisa. */
      cotizacion: CotizacionDocumento | null
    }
  | { ok: false; respuesta: NextResponse }

async function catalogo(
  tabla: "inventario" | "servicios",
  ids: Array<string | null | undefined>,
  organizationId: string
): Promise<Map<string, ItemCatalogoPresupuesto>> {
  const unicos = [...new Set(ids.filter((x): x is string => !!x))]
  const mapa = new Map<string, ItemCatalogoPresupuesto>()
  if (unicos.length === 0) return mapa
  const { data, error } = await supabaseAdmin
    .from(tabla)
    .select(tabla === "inventario" ? "id, nombre, moneda, precio_compra" : "id, nombre, moneda")
    .in("id", unicos)
    .eq("organization_id", organizationId)
  if (error) throw error
  for (const f of (data ?? []) as unknown as Array<{ id: string; nombre: string; moneda: MonedaExtranjera | null; precio_compra?: number | string | null }>) {
    mapa.set(f.id, {
      nombre: f.nombre,
      moneda: f.moneda ?? null,
      precioCompra: f.precio_compra == null ? null : Number(f.precio_compra),
    })
  }
  return mapa
}

export async function resolverDivisaPresupuesto(params: {
  organizationId: string
  lineas: LineaPedidaPresupuesto[]
  guardadas?: Array<FilaGuardada | undefined>
  /** Cotización del presupuesto, solo si hoy tiene líneas en divisa. */
  documento?: { tipoCambio: number; fuente: string | null } | null
  /** Respuesta de rechazarItemsEnDivisa: con la función apagada se devuelve tal cual. */
  rechazo: NextResponse | null
}): Promise<ResultadoDivisaPresupuesto> {
  const { organizationId, lineas, guardadas, documento, rechazo } = params
  const { config } = await cargarConfigMoneda(organizationId)
  if (!config.habilitada && rechazo) return { ok: false, respuesta: rechazo }

  let cotizacion: CotizacionDocumento | null = null
  if (documento) {
    cotizacion = { tipoCambio: documento.tipoCambio, fuente: documento.fuente ?? config.fuente, en: null }
  } else if (config.habilitada) {
    const tc = await resolverTipoCambio(organizationId)
    if (tc.disponible) cotizacion = { tipoCambio: tc.valor, fuente: tc.fuente, en: tc.en }
  }

  const [inventario, servicios] = await Promise.all([
    catalogo("inventario", lineas.map((l) => l.inventarioId), organizationId),
    catalogo("servicios", lineas.map((l) => l.servicioId), organizationId),
  ])

  const r = resolverLineasPresupuesto({ lineas, guardadas, inventario, servicios, config, cotizacion })
  if (!r.ok) {
    return {
      ok: false,
      respuesta: NextResponse.json(
        { error: r.error, code: r.code, ...(r.motivo ? { motivo: r.motivo } : {}) },
        { status: r.status }
      ),
    }
  }
  return { ok: true, lineas: r.lineas, cotizacion: r.lineas.some(Boolean) ? cotizacion : null }
}
