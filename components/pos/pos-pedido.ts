import type { PosCartItem } from "./pos-types"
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
  trackeaSeries: boolean
  diasGarantiaDefault: number | null
  moneda: "USD" | "EUR" | null
  precioListaDivisa: number | null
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
      items.push({ ...base, moneda: l.moneda, precioOrigen: l.precioListaDivisa, precioUnitario })
      continue
    }

    items.push({ ...base, precioUnitario: l.precioUnitario })
  }

  return { items, avisos }
}
