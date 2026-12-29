/**
 * Cancelar en el momento deja la suscripción en CANCELED, que bloquea al taller
 * (`hasValidAccess`). Al final del período, en cambio, pasa al plan Free.
 */
export function AvisoCancelacionInmediata() {
  return (
    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950 text-destructive-text text-sm">
      El taller queda bloqueado en el momento, aunque tenga días pagos: nadie de su equipo puede usar el sistema.
      Si no marcás esta opción, conserva el plan hasta el final del período y después pasa al plan Free.
    </div>
  )
}
