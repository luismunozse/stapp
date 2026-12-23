/**
 * Lo facturado en un período: el total del resumen de ingresos. Una sola cuenta
 * para el resumen (GET /api/reportes/resumen-ingresos) y para el porcentaje de
 * Costos de garantías, así los dos números coinciden siempre.
 *
 * Neto de IVA donde hay desglose; los cobros directos a órdenes van por su monto.
 */
import { supabaseAdmin } from "@/lib/supabase"
import { traerTodasOFallar } from "@/lib/supabase-paginar"
import type { ResultadoLectura } from "@/lib/sucursal"
import { facturasSinCobro } from "@/lib/reportes/facturas-sin-cobro"
import { leerDevolucionesPeriodo } from "@/lib/reportes/devoluciones-periodo"

export interface IngresosPeriodo {
  /** Sin las de órdenes que ya tienen cobro directo: se contarían dos veces. */
  facturas: any[]
  ventas: any[]
  cobros: any[]
  /** Notas de crédito de órdenes y devoluciones de ventas (estas con `items` y `costoDevuelto`). */
  notasCredito: any[]
  totalServicios: number
  totalVentas: number
  totalNotasCredito: number
  /** Servicios + ventas − notas de crédito y devoluciones. */
  totalIngresos: number
}

export async function leerIngresosPeriodo({
  organizationId,
  desdeISO,
  hastaISO,
  filtro,
}: {
  organizationId: string
  desdeISO: string
  hastaISO: string
  filtro: ResultadoLectura
}): Promise<IngresosPeriodo> {
  // Todas las lecturas van paginadas (PostgREST corta en 1000 filas sin
  // avisar: un rango de varios meses daba de menos) y tiran si fallan.

  // Facturas pagadas (branch-filtered via ordenes_servicio!inner)
  const todasLasFacturas = await traerTodasOFallar<any>(() => {
    let q = supabaseAdmin
      .from("facturas")
      .select(`
        id, total, subtotal, iva, fecha, orden_id,
        pagos_parciales (monto, metodo_pago),
        ordenes_servicio!inner (
          id, organization_id, sucursal_id, tipo_dispositivo, dispositivo,
          tipos_dispositivo:tipo_dispositivo_id(nombre)
        )
      `)
      .eq("ordenes_servicio.organization_id", organizationId)
      .eq("estado_pago", "PAGADO")
      .gte("fecha", desdeISO)
      .lte("fecha", hastaISO)
      .order("id")
    if (!filtro.verTodas && filtro.sucursalId) {
      q = q.eq("ordenes_servicio.sucursal_id", filtro.sucursalId)
    }
    return q
  })

  // Ventas completadas (branch-filtered directly)
  const ventas = await traerTodasOFallar<any>(() => {
    let q = supabaseAdmin
      .from("ventas")
      .select("id, total, iva_neto, iva_monto, metodo_pago, created_at, pagos_venta(monto, metodo_pago)")
      .eq("organization_id", organizationId)
      .eq("estado", "COMPLETADA")
      .gte("created_at", desdeISO)
      .lte("created_at", hastaISO)
      .order("id")
    if (!filtro.verTodas && filtro.sucursalId) {
      q = q.eq("sucursal_id", filtro.sucursalId)
    }
    return q
  })

  // Cobros directos a órdenes (branch-filtered via ordenes_servicio!inner)
  const cobros = await traerTodasOFallar<any>(() => {
    let q = supabaseAdmin
      .from("cobros_orden")
      .select(`
        id, monto, monto_original, created_at, orden_id, metodo_pago,
        ordenes_servicio!inner (
          organization_id, sucursal_id, tipo_dispositivo, dispositivo,
          tipos_dispositivo:tipo_dispositivo_id(nombre)
        )
      `)
      .eq("organization_id", organizationId)
      .eq("ordenes_servicio.organization_id", organizationId)
      .neq("anulado", true)
      .gte("created_at", desdeISO)
      .lte("created_at", hastaISO)
      .order("id")
    if (!filtro.verTodas && filtro.sucursalId) {
      q = q.eq("ordenes_servicio.sucursal_id", filtro.sucursalId)
    }
    return q
  })

  const facturas = await facturasSinCobro(organizationId, todasLasFacturas, cobros)

  // Notas de crédito de órdenes y devoluciones de ventas: restan del total del período.
  const notasDeOrdenes = await traerTodasOFallar<any>(() => {
    let q = supabaseAdmin
      .from("notas_credito")
      .select("id, monto, venta_id, orden_id")
      .eq("organization_id", organizationId)
      .eq("anulada", false)
      .gte("fecha", desdeISO)
      .lte("fecha", hastaISO)
      .order("id")
    if (!filtro.verTodas && filtro.sucursalId) {
      q = q.eq("sucursal_id", filtro.sucursalId)
    }
    return q
  })
  const devoluciones = await leerDevolucionesPeriodo({ organizationId, desdeISO, hastaISO, filtro })
  const notasCredito = [...notasDeOrdenes, ...devoluciones]

  // NET totals (IVA collected is a fiscal liability, not income)
  const suma = (filas: any[], monto: (f: any) => unknown) => filas.reduce((s, f) => s + Number(monto(f) || 0), 0)
  const totalServicios = suma(facturas, (f) => f.subtotal || f.total) + suma(cobros, (c) => c.monto)
  const totalVentas = suma(ventas, (v) => v.iva_neto ?? v.total)
  const totalNotasCredito = suma(notasCredito, (n) => n.monto)

  return {
    facturas,
    ventas,
    cobros,
    notasCredito,
    totalServicios,
    totalVentas,
    totalNotasCredito,
    totalIngresos: totalServicios + totalVentas - totalNotasCredito,
  }
}
