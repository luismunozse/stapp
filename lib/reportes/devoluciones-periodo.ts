/**
 * Devoluciones de ventas (y reintegros por garantía) de un período, como una
 * nota de crédito más: desde la migración 350 las de ventas viven solo en
 * devoluciones_venta, así que leer notas_credito no alcanza.
 *
 * Mismo criterio que Estado de resultados: se imputan en la fecha de la
 * devolución y solo si la venta sigue contando como ingreso (una anulada ya
 * salió entera). Acá van netas de IVA, igual que las ventas de estos reportes.
 */
import { supabaseAdmin } from "@/lib/supabase"
import { traerTodasOFallar } from "@/lib/supabase-paginar"
import type { ResultadoLectura } from "@/lib/sucursal"
import type { ItemDeVenta } from "@/lib/reportes/clasificacion-ingresos"

export interface DevolucionDelPeriodo {
  id: string
  venta_id: string
  orden_id: null
  /** Neto de IVA. */
  monto: number
  /** Lo devuelto, con el subtotal de la devolución. Vacío en una devolución por monto. */
  items: ItemDeVenta[]
  /** Costo de lo que volvió al stock. Lo descartado sigue siendo costo de la venta. */
  costoDevuelto: number
}

export async function leerDevolucionesPeriodo({
  organizationId,
  desdeISO,
  hastaISO,
  filtro,
}: {
  organizationId: string
  desdeISO: string
  hastaISO?: string | null
  filtro: ResultadoLectura
}): Promise<DevolucionDelPeriodo[]> {
  const filas = await traerTodasOFallar<any>(() => {
    let q = supabaseAdmin
      .from("devoluciones_venta")
      .select(`
        id, monto_devolucion, venta_id,
        ventas!inner (total, iva_neto, estado, sucursal_id),
        items_devolucion (
          cantidad, subtotal, restaurar_stock,
          items_venta (id, inventario_id, descripcion, costo_unitario_snapshot)
        )
      `)
      .eq("organization_id", organizationId)
      .eq("anulada", false)
      .eq("ventas.estado", "COMPLETADA")
      .gte("created_at", desdeISO)
      .order("id")
    if (hastaISO) q = q.lte("created_at", hastaISO)
    if (!filtro.verTodas && filtro.sucursalId) q = q.eq("ventas.sucursal_id", filtro.sucursalId)
    return q
  })

  return filas.map((d) => {
    const total = Number(d.ventas?.total || 0)
    const neto = Number(d.ventas?.iva_neto ?? total)
    const items = ((d.items_devolucion || []) as any[]).filter((it) => it.items_venta)
    return {
      id: d.id,
      venta_id: d.venta_id,
      orden_id: null,
      monto: Number(d.monto_devolucion || 0) * (total > 0 ? neto / total : 1),
      items: items.map((it) => ({ ...it.items_venta, cantidad: it.cantidad, subtotal: it.subtotal })),
      costoDevuelto: items.reduce(
        (s, it) =>
          it.restaurar_stock ? s + Number(it.cantidad || 0) * Number(it.items_venta.costo_unitario_snapshot || 0) : s,
        0
      ),
    }
  })
}
