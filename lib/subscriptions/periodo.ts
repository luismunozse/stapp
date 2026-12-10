/**
 * Cuentas de fechas de los períodos pagos.
 */

/**
 * Suma meses sin que el día desborde.
 *
 * `setMonth(+1)` sobre un 31 de enero cae en el 3 de marzo: febrero no tiene
 * día 31 y JavaScript corre el sobrante al mes siguiente. Quien pagaba a fin de
 * mes recibía dos o tres días de más en cada renovación, y el vencimiento se le
 * iba corriendo. Acá el día se recorta al último del mes de destino (31 de
 * enero + 1 mes = 28 o 29 de febrero).
 *
 * Trabaja en UTC, que es como se guardan current_period_start/end.
 */
export function sumarMeses(desde: Date, meses: number): Date {
  const d = new Date(desde)
  const dia = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + meses)
  const ultimoDia = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)
  ).getUTCDate()
  d.setUTCDate(Math.min(dia, ultimoDia))
  return d
}
