import { NextResponse } from "next/server"
import { requireInventarioAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { resolverContextoValuacion, montoLocal } from "@/lib/currency/valuacion.server"
import type { MonedaCatalogo } from "@/lib/currency/catalogo"

/** Tamaño de cada tanda de ids: una lista larga en `.in()` no entra en la URL. */
const TANDA_IDS = 200

const redondear = (n: number) => Math.round(n * 100) / 100

/**
 * Moneda de cada artículo sugerido (null = moneda local). La RPC
 * calcular_reposicion_sugerida devuelve precio_compra tal cual está cargado, en
 * la moneda del artículo, y no dice cuál es.
 */
async function monedasDe(organizationId: string, ids: string[]): Promise<Map<string, MonedaCatalogo>> {
  const monedas = new Map<string, MonedaCatalogo>()
  for (let i = 0; i < ids.length; i += TANDA_IDS) {
    const { data, error } = await supabaseAdmin
      .from("inventario")
      .select("id, moneda")
      .eq("organization_id", organizationId)
      .in("id", ids.slice(i, i + TANDA_IDS))
    // Sin la moneda no se sabe qué precios están en divisa: mejor fallar que
    // volver a sumar dólares como pesos.
    if (error) throw error
    for (const r of data || []) monedas.set(r.id, (r.moneda ?? null) as MonedaCatalogo)
  }
  return monedas
}

// GET /api/inventario/reposicion?coberturaDias=30&soloCriticos=true
// Devuelve sugerencias agrupadas por proveedor.
export async function GET(request: Request) {
  try {
    const { error, organizationId, role } = await requireInventarioAccess()
    if (error) return error

    const { searchParams } = new URL(request.url)
    const cobertura = Math.max(1, Math.min(180, parseInt(searchParams.get("coberturaDias") || "30")))
    const soloCriticos = searchParams.get("soloCriticos") === "true"

    const { data, error: rpcErr } = await supabaseAdmin.rpc("calcular_reposicion_sugerida", {
      p_organization_id: organizationId!,
      p_cobertura_dias: cobertura,
      p_solo_criticos: soloCriticos,
    })

    if (rpcErr) throw rpcErr

    type Row = {
      inventarioId: string
      codigo: string
      nombre: string
      categoria: string
      tipoDispositivo: string
      proveedorId: string | null
      proveedorNombre: string | null
      leadTimeDias: number | null
      stockActual: number
      stockMinimo: number | null
      puntoReorden: number | null
      stockMaximo: number | null
      umbralAplicado: number
      demanda30d: number
      demandaDiariaAvg: number
      diasStockRestante: number | null
      cantidadSugerida: number
      /** En moneda local. 0 si el artículo está en divisa y no hay cotización. */
      precioCompra: number
      /** En moneda local, igual que precioCompra. */
      costoEstimado: number
      prioridad: "CRITICA" | "ALTA" | "MEDIA" | "BAJA"
      /** Moneda en la que está cargado el costo del artículo (null = local). */
      moneda: MonedaCatalogo
      /** Costo tal cual está cargado, en `moneda`. */
      precioCompraOrigen: number
      /** Artículo en divisa sin cotización vigente: no se pudo pasar a moneda local. */
      sinCotizacion: boolean
    }

    // El costo de un artículo en USD/EUR está en esa divisa. Las órdenes de
    // compra y estos totales van en moneda local, así que se convierte a la
    // cotización de hoy (una sola vez por request, y solo si hace falta). Antes
    // un artículo de USD 10 sumaba $10 al costo y salía a la OC con precio $10.
    const filas = (data || []) as any[]
    const monedas = await monedasDe(
      organizationId!,
      filas.map((r) => r.inventario_id)
    )
    const ctx = await resolverContextoValuacion(
      organizationId!,
      filas.map((r) => ({ moneda: monedas.get(r.inventario_id) ?? null }))
    )

    const rows: Row[] = filas.map((r: any) => {
      const moneda = monedas.get(r.inventario_id) ?? null
      const precioCompraOrigen = Number(r.precio_compra ?? 0)
      const costoOrigen = Number(r.costo_estimado)
      const local = montoLocal(precioCompraOrigen, moneda, ctx)
      const precioCompra = local ?? 0
      // costo_estimado = unidades a reponer x precio: se escala por la misma
      // cotización en vez de recalcular las unidades acá.
      const costoEstimado =
        moneda === null
          ? costoOrigen
          : precioCompraOrigen > 0
            ? redondear(costoOrigen * (precioCompra / precioCompraOrigen))
            : 0

      return {
        inventarioId: r.inventario_id,
        codigo: r.codigo,
        nombre: r.nombre,
        categoria: r.categoria,
        tipoDispositivo: r.tipo_dispositivo,
        proveedorId: r.proveedor_id,
        proveedorNombre: r.proveedor_nombre,
        leadTimeDias: r.lead_time_dias,
        stockActual: r.stock_actual,
        stockMinimo: r.stock_minimo,
        puntoReorden: r.punto_reorden,
        stockMaximo: r.stock_maximo,
        umbralAplicado: r.umbral_aplicado,
        demanda30d: r.demanda_30d,
        demandaDiariaAvg: Number(r.demanda_diaria_avg),
        diasStockRestante: r.dias_stock_restante !== null ? Number(r.dias_stock_restante) : null,
        cantidadSugerida: r.cantidad_sugerida,
        precioCompra,
        costoEstimado,
        prioridad: r.prioridad as "CRITICA" | "ALTA" | "MEDIA" | "BAJA",
        moneda,
        precioCompraOrigen,
        sinCotizacion: moneda !== null && local === null,
      }
    })

    // Agrupar por proveedor
    const grupos = new Map<string, { proveedorId: string | null; proveedorNombre: string | null; leadTimeDias: number | null; items: typeof rows; subtotal: number }>()
    for (const r of rows) {
      const key = r.proveedorId || "__sin_proveedor__"
      let g = grupos.get(key)
      if (!g) {
        g = {
          proveedorId: r.proveedorId,
          proveedorNombre: r.proveedorNombre,
          leadTimeDias: r.leadTimeDias,
          items: [],
          subtotal: 0,
        }
        grupos.set(key, g)
      }
      g.items.push(r)
      g.subtotal += r.costoEstimado
    }

    const totales = {
      items: rows.length,
      criticos: rows.filter((r) => r.prioridad === "CRITICA").length,
      altos: rows.filter((r) => r.prioridad === "ALTA").length,
      costoTotal: redondear(rows.reduce((s, r) => s + r.costoEstimado, 0)),
      /** Artículos en divisa pasados a moneda local a la cotización de hoy. */
      convertidos: rows.filter((r) => r.moneda !== null && !r.sinCotizacion).length,
      /** Artículos en divisa sin cotización: van con costo 0 y no suman. */
      sinCotizacion: rows.filter((r) => r.sinCotizacion).length,
    }

    return NextResponse.json({
      coberturaDias: cobertura,
      totales,
      proveedores: Array.from(grupos.values()).map((g) => ({ ...g, subtotal: redondear(g.subtotal) })),
      // Generar las OC es de ADMIN (igual que crearlas a mano): la pantalla
      // esconde el botón al resto en vez de mostrar uno que responde 403.
      puedeGenerarOC: role === "ADMIN",
    })
  } catch (err) {
    console.error("Error calculating reposicion:", err)
    return NextResponse.json({ error: "Error al calcular reposición" }, { status: 500 })
  }
}
