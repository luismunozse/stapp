/**
 * Los remitos PAGADO que suman como ingreso, sin repetir la plata que ya entró
 * como cobro de la orden (cobros_orden).
 *
 * Desde la migración 417 el remito de una orden cobrada queda PAGADO y su fecha
 * es la de emisión: remito de noviembre cobrado en diciembre sumaba en los dos
 * meses. Por eso se miran los cobros de la orden de CUALQUIER fecha.
 *
 * Excepción: antes de la 417 el remito se pagaba en su propio libro
 * (pagos_parciales). Si ese libro tiene más plata que los cobros de la orden
 * (seña en la orden, resto en el remito), el remito sigue contando.
 */
import { fetchAllRowsIn } from "@/lib/fetch-all-rows"

export interface FacturaDeOrden {
  orden_id: string
  pagos_parciales?: Array<{ monto?: number | string | null }> | null
}

const sumar = (filas: Array<{ monto?: number | string | null }> | null | undefined) =>
  (filas || []).reduce((s, f) => s + Number(f.monto || 0), 0)

/** Órdenes de esas facturas cuya plata ya está en cobros_orden, sea cual sea la fecha. Tira si la lectura falla. */
export async function ordenesYaCobradas(organizationId: string, facturas: FacturaDeOrden[]): Promise<Set<string>> {
  const ordenIds = [...new Set(facturas.map((f) => f.orden_id).filter(Boolean))]
  const cobros = await fetchAllRowsIn<{ orden_id: string; monto: number | string | null }>(
    "cobros_orden",
    "id, orden_id, monto",
    "orden_id",
    ordenIds,
    (q) => q.eq("organization_id", organizationId).neq("anulado", true)
  )
  const cobrado = new Map<string, number>()
  for (const c of cobros) cobrado.set(c.orden_id, (cobrado.get(c.orden_id) ?? 0) + Number(c.monto || 0))
  return new Set(
    facturas
      .filter((f) => cobrado.has(f.orden_id) && cobrado.get(f.orden_id)! >= sumar(f.pagos_parciales) - 0.01)
      .map((f) => f.orden_id)
  )
}

/** `facturas` del período sin las de órdenes cobradas, en el período o fuera de él. */
export async function facturasSinCobro<T extends FacturaDeOrden>(
  organizationId: string,
  facturas: T[],
  cobrosDelPeriodo: Array<{ orden_id: string }>
): Promise<T[]> {
  const enElPeriodo = new Set(cobrosDelPeriodo.map((c) => c.orden_id))
  const candidatas = facturas.filter((f) => !enElPeriodo.has(f.orden_id))
  const cobradas = await ordenesYaCobradas(organizationId, candidatas)
  return candidatas.filter((f) => !cobradas.has(f.orden_id))
}
