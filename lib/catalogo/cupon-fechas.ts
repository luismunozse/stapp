/**
 * Fechas de vigencia de un cupón ⇄ día calendario de la organización.
 *
 * `fecha_inicio` y `fecha_fin` son TIMESTAMPTZ, pero el formulario trabaja con
 * días ("YYYY-MM-DD"). El inicio es las 00:00 de ese día en la zona de la
 * organización y el fin su último instante. Ir y volver por acá deja el mismo
 * día: antes se guardaba el fin con la hora del navegador y se leía con
 * `slice(0, 10)` del ISO (UTC), así cada edición corría el vencimiento un día.
 */
import { DEFAULT_TIMEZONE, dayRangeUtc, todayInTimeZone } from "@/lib/timezone"

const DIA_RE = /^\d{4}-\d{2}-\d{2}$/
// Lo que guardaba la versión anterior para el inicio: `new Date("YYYY-MM-DD")`,
// medianoche UTC. Ese instante representa el día escrito, no la tarde anterior.
const MEDIANOCHE_UTC_RE = /^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.0+)?(?:Z|[+-]00:?00)$/

/** Día calendario ("YYYY-MM-DD") de una fecha guardada del cupón; "" si no hay. */
export function cuponFechaADia(valor: string | null | undefined, timeZone: string = DEFAULT_TIMEZONE): string {
  if (!valor) return ""
  if (DIA_RE.test(valor)) return valor
  const legado = MEDIANOCHE_UTC_RE.exec(valor)
  if (legado) return legado[1]
  const instante = new Date(valor)
  if (Number.isNaN(instante.getTime())) return ""
  return todayInTimeZone(timeZone, instante)
}

/** Inicio de vigencia: 00:00 del día en la zona de la organización (ISO UTC), o null. */
export function cuponDiaAInicio(dia: string, timeZone: string = DEFAULT_TIMEZONE): string | null {
  return DIA_RE.test(dia) ? dayRangeUtc(dia, timeZone).desde : null
}

/** Fin de vigencia: último instante del día en la zona de la organización (ISO UTC), o null. */
export function cuponDiaAFin(dia: string, timeZone: string = DEFAULT_TIMEZONE): string | null {
  return DIA_RE.test(dia) ? dayRangeUtc(dia, timeZone).hasta : null
}
