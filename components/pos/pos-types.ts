import type { AtributoVariante } from "@/types"
import type { PedidoEnCobro } from "./pos-pedido"
import {
  calcularTotalesVenta,
  type DescuentoConfig,
  type FiscalConfig,
  type TipoDescuento,
  type VentaTotales,
} from "@/lib/ventas/totales"

export type { TipoDescuento, DescuentoConfig, IvaRegimen, FiscalConfig, VentaTotales } from "@/lib/ventas/totales"

export interface PosCartItem {
  lineId: string
  inventarioId: string | null
  codigo: string
  nombre: string
  precioUnitario: number
  cantidad: number
  stockDisponible: number
  diasGarantia: number
  trackeaSeries: boolean
  serieIds: string[]
  costo?: number
  // Línea en divisa: `precioUnitario` es el local ya convertido; `precioOrigen` el precio en `moneda`.
  moneda?: "USD" | "EUR" | null
  precioOrigen?: number | null
  // Descuento por línea (opcional; ausente = sin descuento). MONTO = `descuento`
  // ($ off de la línea); PORCENTAJE = `porcentajeDescuento` (% sobre el bruto).
  tipoDescuento?: TipoDescuento
  descuento?: number
  porcentajeDescuento?: number
  /** Tasa de IVA del producto (%); null = la del negocio. El servidor la lee del producto. */
  ivaTasa?: number | null
}

/**
 * Totales de la venta con la misma función que usa POST /api/ventas
 * (lib/ventas/totales.ts), así el total que ve el cajero es el que valida el
 * servidor. `factor` es el recargo del método de pago (1 = precio de lista).
 */
export function computeVentaTotals(
  items: PosCartItem[],
  global?: DescuentoConfig | null,
  fiscal?: FiscalConfig | null,
  roundCash = false,
  factor = 1
): VentaTotales {
  return calcularTotalesVenta(
    items.map((i) => ({ ...i, ivaTasa: i.ivaTasa ?? undefined })),
    global,
    fiscal,
    roundCash,
    factor
  )
}

/**
 * Cobro en efectivo de mostrador: lo que entregó el cliente y el vuelto que se
 * le devuelve. El checkout lo calcula; la API de ventas no lo conoce, por eso
 * viaja aparte de la venta (segundo argumento de onComplete).
 */
export interface CobroMostrador {
  montoRecibido: number
  vuelto: number
}

/** Clave de idempotencia de un cobro que se mandó, con la firma de lo que se cobraba (firmaVenta). */
export interface ClaveCobro {
  firma: string
  clave: string
}

export interface PosCliente {
  id: string | null
  nombre: string
  telefono: string
}

/**
 * Descuento sobre el total. `origen: "CLIENTE"` = lo puso el % del cliente
 * mayorista y nadie lo cambió: se va o se reemplaza al cambiar de cliente.
 */
export type DescuentoVenta = DescuentoConfig & { origen?: "CLIENTE" }

export interface HeldSale {
  id: string
  timestamp: number
  cliente: PosCliente
  items: PosCartItem[]
  nota: string
  /** Descuento sobre el total (antes se perdía al apartar). */
  descuentoGlobal?: DescuentoVenta | null
  descuentoMotivo?: string
  /** Pedido del catálogo que se estaba cobrando (sin esto se cobraba suelta y el pedido quedaba pendiente). */
  pedido?: PedidoEnCobro | null
  /** Se intentó cobrar y no hubo respuesta: al volver a cobrarla va con la misma clave. */
  claveCobro?: ClaveCobro | null
}

export interface InventarioResult {
  id: string
  codigo: string
  nombre: string
  stock: number
  precioVenta: number
  trackeaSeries?: boolean
  diasGarantiaDefault?: number | null
  /** Divisa del precio de lista; null/ausente = moneda local. */
  moneda?: "USD" | "EUR" | null
  /** Tasa de IVA del producto (%); null/ausente = la del negocio. */
  ivaTasa?: number | null
  // Variant fields (additive): present only on a variant, absent on a standalone item and while
  // migration 355 is not applied. `etiqueta` is e.g. "Azul / M"; `grupoNombre` is the group's base name.
  grupoId?: string | null
  etiqueta?: string | null
  atributos?: AtributoVariante[] | null
  grupoNombre?: string | null
  // The variant's own photo, and (grupoId page only) the borrowed photo of a sibling when it has none.
  imagenUrl?: string | null
  imagenRespaldo?: { url: string; etiqueta: string } | null
}

/**
 * Resolves the warranty days for a cart item using a product > org > 0 cascade.
 * - `productDefault`: the item-level override (dias_garantia_default from inventario).
 * - `orgDefault`: the organization-level default (garantia_dias_default from organizations).
 * Resolution: productDefault wins if it is a finite integer >= 0.
 *             0 IS a valid explicit value (explicit "no warranty"). Negative, NaN,
 *             null and undefined are treated as "not set" and fall through.
 */
export function resolveDiasGarantia(
  productDefault?: number | null,
  orgDefault?: number | null
): number {
  if (productDefault != null && Number.isFinite(productDefault) && productDefault >= 0) {
    return productDefault
  }
  if (orgDefault != null && Number.isFinite(orgDefault) && orgDefault >= 0) {
    return orgDefault
  }
  return 0
}

export interface SerieDisponible {
  id: string
  numeroSerie: string
}

// FIFO: la lista llega ya ordenada por created_at asc desde la API.
// Toma las primeras N. Si N excede, devuelve todas las disponibles.
export function autoSelectSeries(series: SerieDisponible[], cantidad: number): string[] {
  if (cantidad <= 0) return []
  return series.slice(0, cantidad).map((s) => s.id)
}

export const EMPTY_CLIENT: PosCliente = { id: null, nombre: "", telefono: "" }

let _lineId = 0
export function nextLineId(): string {
  return `pos_${++_lineId}_${Date.now()}`
}
