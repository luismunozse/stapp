/**
 * Cálculo del monto a reembolsar en una devolución de venta.
 *
 * Regla de negocio: se reembolsa EXACTAMENTE lo que el cliente pagó por las
 * unidades devueltas — nunca el precio bruto. Para eso se toma la porción
 * proporcional de `venta.total` correspondiente al neto (post descuento de
 * línea) de las unidades devueltas. Al escalar sobre `venta.total`, el
 * descuento global y el IVA quedan plegados de forma proporcional.
 *
 * Espeja la lógica del RPC `registrar_devolucion_atomica` (migraciones 272 y 460):
 * cualquier cambio de fórmula debe replicarse en ambos lados.
 */

export interface RefundSaleItem {
  id: string
  cantidad: number | string
  precio_unitario: number | string
  descuento?: number | string | null
  tipo_descuento?: string | null
  porcentaje_descuento?: number | string | null
  /** Tasa de IVA de la línea (%). Solo pesa si la venta tiene IVA aditivo. */
  iva_tasa?: number | string | null
  /** Lo pone `conIvaDeVenta`; ausente = 1. */
  factor_iva?: number
}

/**
 * Agrega a cada línea su factor de IVA. Con IVA aditivo el cliente pagó el neto
 * más la tasa de SU línea; con IVA incluido o exento el precio ya es lo que pagó.
 */
export function conIvaDeVenta<T extends RefundSaleItem>(
  items: T[],
  venta: { regimen?: string | null; tasa?: number | string | null }
): T[] {
  if (venta.regimen !== "ADITIVO") return items
  return items.map((it) => ({ ...it, factor_iva: 1 + num(it.iva_tasa ?? venta.tasa ?? 21) / 100 }))
}

export interface RefundReturnLine {
  itemVentaId: string
  cantidad: number
}

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""))
  return Number.isFinite(n) ? n : 0
}

export interface AggregatableReturnItem {
  itemVentaId: string
  cantidad: number
  restaurarStock?: boolean
  [k: string]: unknown
}

/**
 * Agrega entradas de devolución con el mismo `itemVentaId` sumando la cantidad,
 * para que la validación de máximo devolvible y el cálculo del monto no puedan
 * ser burlados con líneas duplicadas (devolver más de lo vendido). No muta la
 * entrada. `restaurarStock` se combina con OR.
 */
export function aggregateReturnItems<T extends AggregatableReturnItem>(items: T[]): T[] {
  const map = new Map<string, T>()
  for (const it of items) {
    const existing = map.get(it.itemVentaId)
    if (existing) {
      existing.cantidad += num(it.cantidad)
      if (it.restaurarStock) existing.restaurarStock = true
    } else {
      map.set(it.itemVentaId, { ...it, cantidad: num(it.cantidad) })
    }
  }
  return Array.from(map.values())
}

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100

/** Neto total de la venta = Σ (neto de línea) sobre todas las líneas. */
export function saleNetTotal(items: RefundSaleItem[]): number {
  return items.reduce((sum, it) => sum + effectiveUnitNet(it) * num(it.cantidad), 0)
}

/**
 * Precio efectivamente pagado por unidad: neto de línea escalado por
 * `ventaTotal / netoTotal`, de modo que pliega el descuento global y el IVA.
 * Sirve para guardar `items_devolucion` de forma que sus subtotales reconcilien
 * con `monto_devolucion`.
 */
export function effectivePaidUnitPrice(
  item: RefundSaleItem,
  ventaTotal: number | string,
  saleNet: number
): number {
  if (saleNet <= 0) return 0
  return effectiveUnitNet(item) * (num(ventaTotal) / saleNet)
}

/** Precio por unidad de una línea, con su descuento y, si es aditivo, su IVA. */
export function effectiveUnitNet(item: RefundSaleItem): number {
  const cantidad = num(item.cantidad)
  const precio = num(item.precio_unitario)
  if (cantidad <= 0) return 0

  const bruto = cantidad * precio
  const esPorcentaje = (item.tipo_descuento ?? "MONTO") === "PORCENTAJE"
  const descuentoLinea = esPorcentaje
    ? bruto * (num(item.porcentaje_descuento) / 100)
    : Math.min(num(item.descuento), bruto)

  const neto = bruto - descuentoLinea
  return (neto / cantidad) * (item.factor_iva ?? 1)
}

export interface DevolucionMontoOpts {
  /** Suma de `monto_devolucion` de devoluciones previas de esta venta. */
  priorRefunded?: number
  /** True si este batch completa la devolución de toda la venta (tipo TOTAL). */
  isTotal?: boolean
}

/**
 * Monto a reembolsar por las unidades devueltas.
 * @param ventaTotal  `venta.total` (lo efectivamente cobrado, ya con global + IVA).
 * @param items       todos los `items_venta` de la venta.
 * @param returned    líneas + cantidad que se devuelven en ESTA devolución.
 * @param opts        cap/true-up contra lo ya devuelto (devoluciones secuenciales).
 *
 * Invariante: la suma de reembolsos de una venta nunca supera `venta.total`, y en
 * la devolución TOTAL cierra exactamente en el remanente (sin drift de centavos).
 */
export function computeDevolucionMonto(
  ventaTotal: number | string,
  items: RefundSaleItem[],
  returned: RefundReturnLine[],
  opts: DevolucionMontoOpts = {}
): number {
  const total = num(ventaTotal)
  const remaining = Math.max(0, round2(total - num(opts.priorRefunded)))

  // Devolución TOTAL: cierra en el remanente exacto.
  if (opts.isTotal) return remaining

  const byId = new Map(items.map((it) => [it.id, it]))

  // Neto total de la venta (post descuento de línea, pre global/IVA).
  const netoTotal = saleNetTotal(items)
  if (netoTotal <= 0) return 0

  // Neto de las unidades devueltas.
  const netoDevuelto = returned.reduce((sum, r) => {
    const it = byId.get(r.itemVentaId)
    if (!it) return sum
    return sum + effectiveUnitNet(it) * num(r.cantidad)
  }, 0)

  const proporcional = round2(total * (netoDevuelto / netoTotal))
  // Cap: nunca reembolsar más que lo que resta.
  return Math.min(proporcional, remaining)
}

export interface ReturnableSaleLine {
  id: string
  cantidad: number | string
}

/**
 * Sale lines that end up 100% returned once this batch is applied.
 *
 * A `garantias_venta` row covers a whole line, not a unit: returning 1 of 3
 * leaves the warranty legitimately covering the other 2. So a warranty may only
 * be voided when the line is fully returned counting every prior devolución.
 *
 * Only lines present in `batch` are reported — a line completed by an earlier
 * return already had its warranty voided back then.
 *
 * Espeja la lógica del RPC `registrar_devolucion_atomica` (migración 316):
 * cualquier cambio debe replicarse en ambos lados.
 *
 * @param saleItems       todos los `items_venta` de la venta.
 * @param alreadyReturned cantidad ya devuelta por `item_venta_id` (devoluciones previas).
 * @param batch           líneas + cantidad de ESTA devolución.
 */
export function fullyReturnedItemIds(
  saleItems: ReturnableSaleLine[],
  alreadyReturned: Record<string, number>,
  batch: RefundReturnLine[]
): string[] {
  const originalById = new Map(saleItems.map((it) => [it.id, num(it.cantidad)]))

  const ids: string[] = []
  for (const line of batch) {
    const original = originalById.get(line.itemVentaId)
    if (original === undefined) continue
    const returnedAfter = num(alreadyReturned[line.itemVentaId]) + num(line.cantidad)
    if (returnedAfter >= original) ids.push(line.itemVentaId)
  }
  return ids
}
