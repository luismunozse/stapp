/** Traduce un error de `aprobar_cotizacion_atomica` a lo que ve el cliente que está aprobando. */
export function errorDeAprobacion(rpcError: { message?: string | null }): { error: string; status: number } {
  const mensaje = (rpcError.message ?? "").toLowerCase()
  if (mensaje.includes("no encontrada")) return { error: "Cotización no encontrada", status: 404 }
  if (mensaje.includes("enviadas")) return { error: "Solo se pueden aprobar cotizaciones enviadas", status: 400 }
  if (mensaje.includes("stock insuficiente")) {
    return {
      error: "No hay stock disponible para todos los items de esta cotización. Comunicate con el local.",
      status: 409,
    }
  }
  return { error: "Error al aprobar cotización", status: 500 }
}
