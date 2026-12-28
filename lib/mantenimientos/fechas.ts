/**
 * Fechas de los mantenimientos programados. Todo en "YYYY-MM-DD" y sobre las
 * partes del calendario: quien llama resuelve qué día es hoy en el taller.
 *
 * El día elegido (`dia`) viaja aparte de la fecha: un mantenimiento del 31 cae
 * el 28 en febrero, y sin ese dato quedaría en 28 para siempre.
 */

/** Cada cuántos meses se puede repetir. */
export const FRECUENCIAS = [1, 2, 3, 6, 12] as const

export function siguienteFecha(actual: string, dia: number, cadaMeses: number): string {
  const [anio, mes] = actual.split("-").map(Number)
  // Día 0 del mes que sigue al destino = último día del mes destino.
  const ultimo = new Date(Date.UTC(anio, mes + cadaMeses, 0)).getUTCDate()
  return new Date(Date.UTC(anio, mes - 1 + cadaMeses, Math.min(dia, ultimo))).toISOString().slice(0, 10)
}

/** `actual` si todavía no pasó; si no, la primera que toca de `desde` en adelante. */
export function proximaDesde(desde: string, actual: string, dia: number, cadaMeses: number): string {
  let fecha = actual
  while (fecha < desde) fecha = siguienteFecha(fecha, dia, cadaMeses)
  return fecha
}

export function textoFrecuencia(dia: number, cadaMeses: number): string {
  if (cadaMeses === 1) return `Día ${dia} de cada mes`
  if (cadaMeses === 12) return `Día ${dia}, una vez por año`
  return `Día ${dia}, cada ${cadaMeses} meses`
}
