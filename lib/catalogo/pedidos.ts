/**
 * Pedidos del catálogo público. Se guardan como cotizaciones (tipo PRESUPUESTO,
 * origen CATALOGO_PUBLICO); acá se traducen a los estados que ve el local:
 *
 *  - nuevo:      ENVIADA. El stock queda apartado `reserva_horas` (48 h por
 *                defecto); pasado ese plazo la reserva se libera sola
 *                (expirar_reservas_catalogo, migración 337) y el pedido queda
 *                "vencido": se puede confirmar o cobrar igual si hay stock.
 *  - confirmado: ACEPTADA sin venta. El local le avisó al cliente; la reserva ya
 *                no vence (solo vencen las ENVIADA).
 *  - cobrado:    tiene una venta que no está anulada.
 *  - cancelado:  RECHAZADA.
 */

export type EstadoPedido = "nuevo" | "vencido" | "confirmado" | "cobrado" | "cancelado"

export type FiltroPedidos = "pendientes" | "vencidos" | "cobrados" | "cancelados"

export const RESERVA_HORAS_DEFECTO = 48

interface PedidoBase {
  estado: string
  created_at: string
  venta_id: string | null
}

export function estadoPedido(
  p: PedidoBase,
  opts: { reservaHoras: number; ventaAnulada?: boolean; ahora?: Date },
): EstadoPedido {
  if (p.venta_id && !opts.ventaAnulada) return "cobrado"
  if (p.estado === "RECHAZADA") return "cancelado"
  if (p.estado === "ACEPTADA") return "confirmado"
  const vence = venceReserva(p.created_at, opts.reservaHoras)
  return vence.getTime() <= (opts.ahora ?? new Date()).getTime() ? "vencido" : "nuevo"
}

export function venceReserva(createdAt: string, reservaHoras: number): Date {
  return new Date(new Date(createdAt).getTime() + reservaHoras * 3600_000)
}

export function entraEnFiltro(estado: EstadoPedido, filtro: FiltroPedidos): boolean {
  if (filtro === "cobrados") return estado === "cobrado"
  if (filtro === "cancelados") return estado === "cancelado"
  // Los vencidos van aparte: el cliente no volvió y no tienen que tapar los pedidos vigentes.
  if (filtro === "vencidos") return estado === "vencido"
  return estado === "nuevo" || estado === "confirmado"
}

/** El cliente pidió un producto publicado sin precio ("a consultar"). */
export function tienePrecioPendiente(items: Array<{ precioUnitario: number }>): boolean {
  return items.some((i) => !(i.precioUnitario > 0))
}

/** "vence en 5 h", "vence en 40 min", "venció". */
export function textoVencimiento(vence: Date, ahora: Date = new Date()): string {
  const min = Math.round((vence.getTime() - ahora.getTime()) / 60_000)
  if (min <= 0) return "venció"
  if (min < 60) return `vence en ${min} min`
  const h = Math.round(min / 60)
  if (h < 48) return `vence en ${h} h`
  return `vence en ${Math.round(h / 24)} días`
}

/** Lista de ítems para el mensaje al cliente: "• 2× Funda (Roja)". */
export function listaItemsMensaje(
  items: Array<{ cantidad: number; descripcion: string }>,
  max = 8,
): string {
  const lineas = items.slice(0, max).map((i) => `• ${i.cantidad}× ${i.descripcion}`)
  if (items.length > max) lineas.push(`...y ${items.length - max} más`)
  return lineas.join("\n")
}
