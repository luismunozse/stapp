/**
 * Qué impide eliminar una orden. El borrado arrastra en cascada los cobros, los
 * remitos y la garantía, así que con plata registrada la caja y los reportes
 * pasados cambiarían sin dejar rastro.
 */

/** Relaciones que hay que traer con la orden para decidir. */
export const RELACIONES_BLOQUEO_ORDEN = "cobros_orden (id, anulado), notas_credito (id)"

/** Los cobros de estas órdenes no se pueden anular (DELETE /api/ordenes/[id]/cobros). */
const COBROS_CERRADOS = ["ENTREGADO", "ENTREGADO_SIN_REPARACION"]

export const MENSAJE_ORDEN_CON_DEPENDENCIAS =
  "Hay otros registros que dependen de esta orden, por ejemplo un re-ingreso por garantía. Eliminá primero el re-ingreso."

interface OrdenParaEliminar {
  estado?: string | null
  cobros_orden?: ReadonlyArray<{ anulado?: boolean | null }> | null
  notas_credito?: ReadonlyArray<unknown> | null
}

/** Motivo por el que la orden no se puede eliminar, o null si se puede. */
export function motivoNoEliminable(orden: OrdenParaEliminar, tieneCargoVigente: boolean): string | null {
  // La base no deja borrar una orden con notas de crédito, tampoco anuladas.
  if ((orden.notas_credito ?? []).length > 0) {
    return "La orden tiene una nota de crédito y queda en el historial."
  }
  if ((orden.cobros_orden ?? []).some((c) => !c.anulado)) {
    return COBROS_CERRADOS.includes(orden.estado ?? "")
      ? "La orden ya está entregada y tiene cobros registrados. Queda en el historial para que la caja y los reportes no cambien."
      : "La orden tiene cobros registrados. Anulalos primero desde la orden, o cancelá la orden para conservar el historial."
  }
  if (tieneCargoVigente) {
    return "La orden está cargada a la cuenta corriente del cliente. Revertí ese cargo desde la ficha del cliente y después eliminá la orden."
  }
  return null
}

/** Lo que se le avisa a la persona antes de eliminar. */
export function textoConfirmarEliminar(codigo: string): string {
  return `Se elimina la orden ${codigo} con sus fotos, presupuestos, remitos y garantía. No se puede deshacer. Si querés conservar el historial, cancelá la orden en lugar de eliminarla.`
}
