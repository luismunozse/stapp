/**
 * Si una cotización muestra "Convertir a venta". Una ACEPTADA, siempre; un
 * pedido del catálogo público también en ENVIADA: el pedido ya es la solicitud
 * del cliente, no hay firma que pedirle, y la pantalla lo acepta y abre la
 * venta en un solo paso. Un PRESUPUESTO va a orden de servicio, no a venta,
 * salvo el pedido del catálogo, que se guarda como PRESUPUESTO pero es una compra.
 */
export function puedeVenderCotizacion(
  c: { estado: string; tipo?: string | null; origen?: string | null; ventaId?: string | null },
  puedeConvertirAVenta: boolean,
): boolean {
  if (!puedeConvertirAVenta || c.ventaId) return false
  const esPedidoCatalogo = c.origen === "CATALOGO_PUBLICO"
  if (c.tipo === "PRESUPUESTO" && !esPedidoCatalogo) return false
  return c.estado === "ACEPTADA" || (c.estado === "ENVIADA" && esPedidoCatalogo)
}
