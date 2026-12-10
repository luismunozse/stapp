import { montoLocal, resolverContextoValuacion, type ContextoValuacion } from "@/lib/currency/valuacion.server"
import type { MonedaCatalogo } from "@/lib/currency/catalogo"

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

type OrdenConCotizaciones = { cotizaciones?: any[] | null }

const cuenta = (c: any) => !c.deleted_at && c.estado === "ACEPTADA"

/** Inventarios a los que cae el costo de las cotizaciones aceptadas sin `costo_unitario`. */
export function inventariosDeRespaldo(ordenes: OrdenConCotizaciones[]): InventarioCosto[] {
  const out: InventarioCosto[] = []
  for (const o of ordenes) {
    for (const c of o.cotizaciones || []) {
      if (!cuenta(c)) continue
      for (const it of c.items_cotizacion || []) {
        if (it.costo_unitario == null && it.inventario) out.push(it.inventario)
      }
    }
  }
  return out
}

/**
 * Costo de los ítems de las cotizaciones ACEPTADAS de una orden. Prefiere el
 * snapshot (`costo_unitario`, ya en moneda local); si falta, el costo actual
 * del inventario convertido a local. Lo desconocido no suma.
 */
export function costoCotizacionesAceptadas(
  cotizaciones: any[] | null | undefined,
  ctx: ContextoValuacion | null
): number {
  let total = 0
  for (const c of cotizaciones || []) {
    if (!cuenta(c)) continue
    for (const it of c.items_cotizacion || []) {
      const costo = it.costo_unitario != null
        ? parseFloat(it.costo_unitario)
        : costoInventarioLocal(it.inventario, ctx)
      if (costo == null || !(costo > 0)) continue
      total += (it.cantidad || 0) * costo
    }
  }
  return total
}
