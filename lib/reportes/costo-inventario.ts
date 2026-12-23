import { montoLocal, resolverContextoValuacion, type ContextoValuacion } from "@/lib/currency/valuacion.server"
import type { MonedaCatalogo } from "@/lib/currency/catalogo"
import { costoUnitarioItemCotizacion, type ItemCotizacionDeOrden } from "@/lib/ordenes/detalle-cobro"
import { cotizacionesVigentes, type CotizacionDeOrden } from "@/lib/servicios/suma-lineas-orden"

/**
 * Costo de compra ACTUAL del inventario como respaldo cuando una línea no
 * guardó su costo (items_venta.costo_unitario_snapshot o
 * items_cotizacion.costo_unitario en NULL).
 *
 * `inventario.precio_compra` está en la moneda del ítem (`inventario.moneda`:
 * NULL = local, "USD" / "EUR"). Los reportes lo sumaban tal cual: un repuesto
 * de USD 10 entraba al margen como $ 10. Acá se pasa a moneda local con la
 * cotización vigente (la misma valuación que el stock); si no hay cotización
 * el costo es DESCONOCIDO (null) y no se suma, en vez de sumarlo como pesos.
 */
export interface InventarioCosto {
  precio_compra?: number | string | null
  moneda?: string | null
}

/** Cotización una sola vez, y solo si algún ítem de respaldo está en divisa. */
export async function contextoCostoInventario(
  organizationId: string,
  inventarios: Array<InventarioCosto | null | undefined>
): Promise<ContextoValuacion | null> {
  return resolverContextoValuacion(
    organizationId,
    inventarios.filter((i): i is InventarioCosto => !!i).map((i) => ({ moneda: (i.moneda ?? null) as MonedaCatalogo }))
  )
}

/** Costo unitario en moneda local; null = desconocido (sin precio o en divisa sin cotización). */
export function costoInventarioLocal(
  inventario: InventarioCosto | null | undefined,
  ctx: ContextoValuacion | null
): number | null {
  if (!inventario || inventario.precio_compra == null) return null
  const precio = Number(inventario.precio_compra)
  if (!Number.isFinite(precio)) return null
  return montoLocal(precio, (inventario.moneda ?? null) as MonedaCatalogo, ctx)
}

/** Lo que hay que pedir de una orden para `costoRepuestosDeOrden`. */
export const SELECT_COSTO_REPUESTOS = `
  repuestos_orden (cantidad, precio_unitario, incluido_en_presupuesto),
  cotizaciones!cotizaciones_orden_id_fkey (
    estado, deleted_at, reemplazada_por,
    items_cotizacion (cantidad, costo_unitario, moneda_origen, tipo_cambio, inventario:inventario_id(precio_compra, moneda))
  )
`

interface OrdenConCostos {
  repuestos_orden?: Array<{
    cantidad?: number | string | null
    /** COSTO unitario. */
    precio_unitario?: number | string | null
    incluido_en_presupuesto?: boolean | null
  }> | null
  cotizaciones?: Array<CotizacionDeOrden & { items_cotizacion?: ItemCotizacionDeOrden[] | null }> | null
}

const itemsAceptados = (orden: OrdenConCostos) =>
  cotizacionesVigentes(orden.cotizaciones)
    .filter((c) => c.estado === "ACEPTADA")
    .flatMap((c) => c.items_cotizacion || [])

/** Inventarios a los que cae el costo de los ítems de cotización que no lo guardaron. */
export function inventariosDeRespaldo(ordenes: OrdenConCostos[]): InventarioCosto[] {
  return ordenes
    .flatMap(itemsAceptados)
    .filter((it) => costoUnitarioItemCotizacion(it) === null && it.inventario)
    .map((it) => it.inventario!)
}

/**
 * Costo de los repuestos de una orden, con la regla de costo_repuestos_orden
 * (migración 428), la base de la comisión del técnico: ítems de la cotización +
 * repuestos de la orden. Un repuesto "incluido en el presupuesto" es la misma
 * pieza que un ítem de la cotización: su costo cuenta solo si la cotización no
 * trae ninguno.
 *
 * Dos diferencias a propósito con la 428:
 *   - solo cotizaciones ACEPTADAS: una enviada que el cliente no aceptó no
 *     gastó repuestos;
 *   - un ítem en divisa sin cotización guardada (costo desconocido, no suma en
 *     la 428) se estima con la de hoy, salvo que un repuesto incluido ya aporte
 *     el costo real.
 */
export function costoRepuestosDeOrden(orden: OrdenConCostos, ctx: ContextoValuacion | null): number {
  const items = itemsAceptados(orden).map((it) => ({ it, costo: costoUnitarioItemCotizacion(it) }))
  const repuestos = orden.repuestos_orden || []
  const traeCostos = items.some((i) => i.costo !== null)
  const estimar = traeCostos || !repuestos.some((r) => r.incluido_en_presupuesto)

  let total = 0
  for (const { it, costo } of items) {
    const unitario = costo ?? (estimar ? costoInventarioLocal(it.inventario, ctx) : null)
    total += Number(it.cantidad || 0) * (unitario ?? 0)
  }
  for (const r of repuestos) {
    if (r.incluido_en_presupuesto && traeCostos) continue
    total += Number(r.cantidad || 0) * Number(r.precio_unitario || 0)
  }
  return total
}
