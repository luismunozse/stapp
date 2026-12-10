import { DEFAULT_TIMEZONE, dayRangeUtc, getZonedParts, monthRangeUtc, todayInTimeZone } from "@/lib/timezone"

const FECHA = /^\d{4}-\d{2}-\d{2}$/

export type RangoReporte =
  | { ok: true; desde: Date; hasta: Date }
  | { ok: false; error: string }

/**
 * Rango `desde`/`hasta` de un reporte, en días de la ORGANIZACIÓN.
 *
 * - Sin parámetro: del 1° del mes actual al fin del día de hoy, en la zona de
 *   la org. Antes salía de `setDate(1)` / `setHours(0)` con la hora del
 *   servidor (UTC): en UTC-3 el mes "empezaba" a las 21 h del último día del
 *   mes anterior, y entre las 21 y las 24 h del último día ya era el mes
 *   siguiente.
 * - "YYYY-MM-DD": ese día calendario de la org (inicio para `desde`, último
 *   milisegundo para `hasta`).
 * - Instante ISO completo: se respeta tal cual (lo que mandan hoy las
 *   pantallas, que ya arman el día con la hora del navegador).
 */
export function rangoReporte(
  desdeParam: string | null,
  hastaParam: string | null,
  timeZone: string = DEFAULT_TIMEZONE,
  now: Date = new Date()
): RangoReporte {
  let desde: Date
  let hasta: Date

  if (!desdeParam) {
    const { year, month } = getZonedParts(now, timeZone)
    desde = monthRangeUtc(year, month, timeZone).desde
  } else {
    desde = new Date(FECHA.test(desdeParam) ? dayRangeUtc(desdeParam, timeZone).desde : desdeParam)
    if (Number.isNaN(desde.getTime())) return { ok: false, error: "Parámetro 'desde' inválido" }
  }

  if (!hastaParam) {
    hasta = new Date(dayRangeUtc(todayInTimeZone(timeZone, now), timeZone).hasta)
  } else {
    hasta = new Date(FECHA.test(hastaParam) ? dayRangeUtc(hastaParam, timeZone).hasta : hastaParam)
    if (Number.isNaN(hasta.getTime())) return { ok: false, error: "Parámetro 'hasta' inválido" }
  }

  if (desde > hasta) return { ok: false, error: "'desde' no puede ser posterior a 'hasta'" }
  return { ok: true, desde, hasta }
}
