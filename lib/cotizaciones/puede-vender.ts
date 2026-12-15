/**
 * Si una cotización muestra "Convertir a venta". Una ACEPTADA, siempre; un
 * pedido del catálogo público también en ENVIADA: el pedido ya es la solicitud
 * del cliente, no hay firma que pedirle, y la pantalla lo acepta y abre la
 * venta en un solo paso. Un PRESUPUESTO va a orden de servicio, no a venta.
 */
export function puedeVenderCotizacion(
  c: { estado: string; tipo?: string | null; origen?: string | null; ventaId?: string | null },
  puedeConvertirAVenta: boolean,
): boolean {
  if (!puedeConvertirAVenta || c.tipo === "PRESUPUESTO" || c.ventaId) return false
  return c.estado === "ACEPTADA" || (c.estado === "ENVIADA" && c.origen === "CATALOGO_PUBLICO")
}
