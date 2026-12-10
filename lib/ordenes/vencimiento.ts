/**
 * Vencimiento de la fecha prometida de una orden, comparado POR DÍA en la zona
 * horaria de la organización.
 *
 * `fecha_prometida` se guarda anclada al mediodía UTC (ver `dateOnlyToNoonUtcISO`):
 * en Argentina eso son las 9:00. Comparar el instante contra `new Date()` marca
 * la orden como "Vencida" desde las 9:00 del mismo día prometido. Una orden vence
 * recién cuando termina el día prometido en la zona de la organización.
 *
 * Única fuente de verdad para la lista, la tarjeta mobile, el detalle y el
 * filtro de GET /api/ordenes.
 */
import type { EstadoOrden } from "@/types"
import { DEFAULT_TIMEZONE, dayRangeUtc, getZonedParts, todayInTimeZone } from "@/lib/timezone"

/** Estados en los que la orden ya está cerrada: la fecha prometida deja de correr. */
export const ESTADOS_SIN_VENCIMIENTO: readonly EstadoOrden[] = [
  "ENTREGADO",
  "ENTREGADO_SIN_REPARACION",
  "ENTREGADO_SIN_COBRO",
  "CANCELADO",
  "SIN_REPARACION",
  "SIN_FALLA_DETECTADA",
]

/** La misma lista en el formato de `.not("estado", "in", …)` de PostgREST. */
export const ESTADOS_SIN_VENCIMIENTO_IN = `(${ESTADOS_SIN_VENCIMIENTO.join(",")})`

const MS_POR_DIA = 24 * 60 * 60 * 1000

function diaCalendario(instante: Date, timeZone: string): number {
  const { year, month, day } = getZonedParts(instante, timeZone)
  return Date.UTC(year, month - 1, day)
}

/**
 * Días calendario (en `timeZone`) que faltan para la fecha prometida:
 * 0 = vence hoy, 1 = mañana, negativo = vencida hace N días.
 * Devuelve null si no hay fecha prometida (o no se puede leer) o si el estado
 * ya no vence.
 */
export function diasParaVencer(
  fechaPrometida: Date | string | null | undefined,
  estado: string | null | undefined,
  timeZone: string = DEFAULT_TIMEZONE,
  now: Date = new Date()
): number | null {
  if (!fechaPrometida) return null
  if (estado && (ESTADOS_SIN_VENCIMIENTO as readonly string[]).includes(estado)) return null
  const prometida = fechaPrometida instanceof Date ? fechaPrometida : new Date(fechaPrometida)
  if (Number.isNaN(prometida.getTime())) return null
  return Math.round((diaCalendario(prometida, timeZone) - diaCalendario(now, timeZone)) / MS_POR_DIA)
}

/** La orden está vencida: el día prometido ya terminó en la zona de la organización. */
export function ordenVencida(
  fechaPrometida: Date | string | null | undefined,
  estado: string | null | undefined,
  timeZone: string = DEFAULT_TIMEZONE,
  now: Date = new Date()
): boolean {
  const dias = diasParaVencer(fechaPrometida, estado, timeZone, now)
  return dias !== null && dias < 0
}

/** La orden vence hoy (día calendario de la organización). */
export function ordenVenceHoy(
  fechaPrometida: Date | string | null | undefined,
  estado: string | null | undefined,
  timeZone: string = DEFAULT_TIMEZONE,
  now: Date = new Date()
): boolean {
  return diasParaVencer(fechaPrometida, estado, timeZone, now) === 0
}

/**
 * Instantes UTC (ISO) que acotan "hoy" en `timeZone`, para filtrar
 * `fecha_prometida` en la base: vencida = anterior a `desde`; vence hoy = entre
 * `desde` y `hasta`.
 */
export function limitesHoyUtc(
  timeZone: string = DEFAULT_TIMEZONE,
  now: Date = new Date()
): { desde: string; hasta: string } {
  return dayRangeUtc(todayInTimeZone(timeZone, now), timeZone)
}
