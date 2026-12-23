import type { DescuentoConfig, PosCartItem } from "./pos-types"
import { nextLineId, resolveDiasGarantia } from "./pos-types"
import { convertirALocal } from "@/lib/currency/convert"
import { mensajeNoVendible, motivoNoVendible } from "@/lib/currency/venta-divisa"

/** Línea que devuelve GET /api/catalogo/pedidos/[id]/carrito. */
export interface LineaPedido {
  inventarioId: string | null
  codigo: string
  nombre: string
  cantidad: number
  precioUnitario: number
  stockDisponible: number
  /** Solo si no alcanza en el depósito de la venta: dónde sí hay. */
  stockEnOtrosDepositos?: Array<{ deposito: string; disponible: number }>
  trackeaSeries: boolean
  diasGarantiaDefault: number | null
  moneda: "USD" | "EUR" | null
  precioListaDivisa: number | null
  /** Tasa de IVA del producto (%); null/ausente = la del negocio. */
  ivaTasa?: number | null
  /** Descuento de la línea en el pedido; null/ausente = sin descuento. */
  descuento?: DescuentoConfig | null
}

/** Pedido del catálogo que el POS está cobrando. */
export interface PedidoEnCobro {
  id: string
  numero: string
  clienteNombre: string | null
}

type MonedaContexto = {
  config: Parameters<typeof motivoNoVendible>[1]
  tipoCambio: Parameters<typeof motivoNoVendible>[2]
  tc: number | null
  unidad: Parameters<typeof convertirALocal>[2]
}

/**
 * El pedido pide más de lo que hay en el depósito desde el que vende el POS (el
 * stock apartado puede estar en otra sucursal). La línea se carga igual: el
 * cajero puede bajar la cantidad o transferir antes de cobrar.
 */
export function avisoFaltante(l: LineaPedido): string {
  const otros = (l.stockEnOtrosDepositos ?? []).map((o) => `${o.deposito} (${o.disponible})`)
  const base = `${l.nombre}: el pedido es de ${l.cantidad} y en esta sucursal hay ${l.stockDisponible}.`
  return otros.length > 0
    ? `${base} Hay stock en ${otros.join(", ")}: transferilo o cobrá desde esa sucursal.`
    : base
}

function descuentoDeLinea(d: DescuentoConfig | null | undefined): Pick<PosCartItem, "tipoDescuento" | "descuento" | "porcentajeDescuento"> {
  if (!d) return {}
  return d.tipo === "PORCENTAJE"
    ? { tipoDescuento: "PORCENTAJE", descuento: 0, porcentajeDescuento: d.valor }
    : { tipoDescuento: "MONTO", descuento: d.valor, porcentajeDescuento: 0 }
}

/**
 * Arma el carrito con las líneas del pedido, al precio que se le pasó al
 * cliente. Las líneas en divisa siguen la regla del POS (precio de lista a la
 * cotización del día, porque así cobra el servidor) y se avisa; las que no se
 * pueden vender en divisa se dejan afuera con su motivo.
 */
export function lineasPedidoACarrito(
  lineas: LineaPedido[],
  moneda: MonedaContexto,
  orgGarantiaDefault: number | null | undefined,
): { items: PosCartItem[]; avisos: string[] } {
  const items: PosCartItem[] = []
  const avisos: string[] = []

  for (const l of lineas) {
    if (l.inventarioId && l.stockDisponible < l.cantidad) avisos.push(avisoFaltante(l))

    const base = {
      lineId: nextLineId(),
      inventarioId: l.inventarioId,
      codigo: l.codigo,
      nombre: l.nombre,
      cantidad: l.cantidad,
      stockDisponible: l.stockDisponible,
      diasGarantia: l.inventarioId ? resolveDiasGarantia(l.diasGarantiaDefault, orgGarantiaDefault ?? 0) : 0,
      trackeaSeries: l.trackeaSeries,
      serieIds: [] as string[],
      ivaTasa: l.ivaTasa ?? null,
    }

    if (l.moneda && l.precioListaDivisa != null) {
      const motivo = motivoNoVendible(l.moneda, moneda.config, moneda.tipoCambio)
      if (motivo || moneda.tc === null) {
        avisos.push(mensajeNoVendible(motivo ?? "SIN_COTIZACION", l.nombre, l.moneda))
        continue
      }
      const precioUnitario = convertirALocal(l.precioListaDivisa, moneda.tc, moneda.unidad)
      if (Math.abs(precioUnitario - l.precioUnitario) >= 0.01) {
        avisos.push(`${l.nombre}: tiene precio en ${l.moneda} y se cobra a la cotización de hoy, no al precio del pedido.`)
      }
      // Un monto fijo se pactó sobre el precio del pedido, que acá cambia: no se traslada.
      const montoFijo = l.descuento?.tipo === "MONTO"
      if (montoFijo) {
        avisos.push(`${l.nombre}: el pedido tenía un descuento de monto fijo que no se aplicó porque el precio se recalculó. Cargalo a mano si corresponde.`)
      }
      items.push({ ...base, ...descuentoDeLinea(montoFijo ? null : l.descuento), moneda: l.moneda, precioOrigen: l.precioListaDivisa, precioUnitario })
      continue
    }

    items.push({ ...base, ...descuentoDeLinea(l.descuento), precioUnitario: l.precioUnitario })
  }

  return { items, avisos }
}
