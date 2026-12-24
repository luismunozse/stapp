/**
 * Rango de período para la sección Finanzas.
 * Fuente única de verdad para los presets y su (de)serialización,
 * de modo que Estado de Resultados, Ingresos y Gastos compartan
 * exactamente el mismo modelo de tiempo.
 */

export interface PeriodRange {
  desde: string // YYYY-MM-DD
  hasta: string // YYYY-MM-DD
}

export type PeriodPresetId =
  | "mes-actual"
  | "mes-anterior"
  | "ultimos-30"
  | "ultimos-90"
  | "este-anio"
  | "personalizado"

/** Formatea una fecha local a YYYY-MM-DD sin desfase por zona horaria. */
function ymd(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

export function mesActual(now: Date = new Date()): PeriodRange {
  const desde = new Date(now.getFullYear(), now.getMonth(), 1)
  const hasta = new Date(now.getFullYear(), now.getMonth() + 1, 0)
  return { desde: ymd(desde), hasta: ymd(hasta) }
}

export function mesAnterior(now: Date = new Date()): PeriodRange {
  const desde = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const hasta = new Date(now.getFullYear(), now.getMonth(), 0)
  return { desde: ymd(desde), hasta: ymd(hasta) }
}

/** Ventana inclusiva de `n` días que termina hoy (n días contando hoy). */
export function ultimosDias(n: number, now: Date = new Date()): PeriodRange {
  const hasta = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const desde = new Date(hasta)
  desde.setDate(desde.getDate() - (n - 1))
  return { desde: ymd(desde), hasta: ymd(hasta) }
}

export function esteAnio(now: Date = new Date()): PeriodRange {
  const desde = new Date(now.getFullYear(), 0, 1)
  const hasta = new Date(now.getFullYear(), 11, 31)
  return { desde: ymd(desde), hasta: ymd(hasta) }
}

export function defaultRange(now: Date = new Date()): PeriodRange {
  return mesActual(now)
}

interface PresetDef {
  id: Exclude<PeriodPresetId, "personalizado">
  label: string
  range: (now: Date) => PeriodRange
}

export const PERIOD_PRESETS: PresetDef[] = [
  { id: "mes-actual", label: "Mes actual", range: mesActual },
  { id: "mes-anterior", label: "Mes anterior", range: mesAnterior },
  { id: "ultimos-30", label: "Últimos 30 días", range: (n) => ultimosDias(30, n) },
  { id: "ultimos-90", label: "Últimos 90 días", range: (n) => ultimosDias(90, n) },
  { id: "este-anio", label: "Este año", range: esteAnio },
]

const sameRange = (a: PeriodRange, b: PeriodRange) =>
  a.desde === b.desde && a.hasta === b.hasta

/** Devuelve el preset que coincide con el rango, o "personalizado". */
export function detectPreset(range: PeriodRange, now: Date = new Date()): PeriodPresetId {
  for (const p of PERIOD_PRESETS) {
    if (sameRange(range, p.range(now))) return p.id
  }
  return "personalizado"
}

/**
 * Nombre del mes civil (`year`, `month1` en 1-12) formateado en `tz`.
 *
 * Ancla al mediodía UTC del día 1 para que el mes se renderice correcto sin
 * importar el offset horario del server. Construir el marcador con
 * `new Date(y, m, 1)` cae a medianoche LOCAL del server (UTC en Vercel) y, al
 * formatear con una tz de offset negativo, se corría al mes anterior ("julio"
 * salía "junio"). Misma convención de ancla al mediodía UTC que
 * `addDaysInTimeZone` en `lib/timezone.ts`.
 */
export function nombreMesCivil(
  year: number,
  month1: number,
  tz: string
): { corto: string; completo: string } {
  const anchor = new Date(Date.UTC(year, month1 - 1, 1, 12, 0, 0))
  return {
    corto: anchor.toLocaleDateString("es-AR", { month: "short", timeZone: tz }),
    completo: anchor.toLocaleDateString("es-AR", {
      month: "long",
      year: "numeric",
      timeZone: tz,
    }),
  }
}

/** Lee un rango de los search params de la URL; cae en el default si faltan. */
export function rangeFromParams(
  params: { desde?: string | null; hasta?: string | null },
  now: Date = new Date()
): PeriodRange {
  const { desde, hasta } = params
  if (desde && hasta) return { desde, hasta }
  return defaultRange(now)
}

/** Partes de una fecha `YYYY-MM-DD` (mes 1-12). Todo el cálculo es de calendario, sin husos. */
function partes(fecha: string): [number, number, number] {
  const [y, m, d] = fecha.split("-").map(Number)
  return [y, m, d]
}

/** `Date.UTC` acomoda meses y días fuera de rango (mes 0 = diciembre anterior, día 0 = último del mes previo). */
function fechaCivil(y: number, m: number, d: number): string {
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10)
}

const diasDelMes = (y: number, m: number) => partes(fechaCivil(y, m + 1, 0))[2]

/**
 * Contra qué período se compara `rango`. `hoy` es el día de la organización (YYYY-MM-DD).
 *
 * - Mes (o año) en curso: los mismos días del anterior. Contra el mes entero, a mitad de mes
 *   siempre parecía una caída.
 * - Mes o año cerrado: el anterior completo, aunque tenga otra cantidad de días.
 * - Cualquier otro rango: la misma cantidad de días justo antes.
 *
 * null = el rango todavía no empezó.
 */
export function rangoDeComparacion(rango: PeriodRange, hoy: string): PeriodRange | null {
  if (rango.desde > hoy) return null
  const enCurso = rango.hasta > hoy
  const hasta = enCurso ? hoy : rango.hasta
  const [y1, m1, d1] = partes(rango.desde)
  const [y2, m2, d2] = partes(hasta)

  const anioCompleto = d1 === 1 && m1 === 1 && rango.hasta === `${y1}-12-31`
  if (anioCompleto) {
    return { desde: fechaCivil(y1 - 1, 1, 1), hasta: fechaCivil(y1 - 1, m2, Math.min(d2, diasDelMes(y1 - 1, m2))) }
  }

  if (d1 === 1 && y1 === y2 && m1 === m2) {
    const desde = fechaCivil(y1, m1 - 1, 1)
    const [ya, ma] = partes(desde)
    const ultimo = diasDelMes(ya, ma)
    const mesCerrado = !enCurso && d2 === diasDelMes(y2, m2)
    return { desde, hasta: fechaCivil(ya, ma, mesCerrado ? ultimo : Math.min(d2, ultimo)) }
  }

  const dias = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000) + 1
  return { desde: fechaCivil(y1, m1, d1 - dias), hasta: fechaCivil(y1, m1, d1 - 1) }
}

/** "1 al 23 de noviembre", "octubre", "diciembre de 2025". El año va solo si no es el de `hoy`. */
export function etiquetaRango(rango: PeriodRange, hoy: string): string {
  const [y1, m1, d1] = partes(rango.desde)
  const [y2, m2, d2] = partes(rango.hasta)
  const mes = (y: number, m: number) =>
    new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("es-AR", { month: "long", timeZone: "UTC" })
  const anio = y2 !== partes(hoy)[0] ? ` de ${y2}` : ""

  if (y1 === y2 && m1 === m2) {
    if (d1 === 1 && d2 === diasDelMes(y2, m2)) return `${mes(y2, m2)}${anio}`
    if (d1 === d2) return `${d1} de ${mes(y2, m2)}${anio}`
    return `${d1} al ${d2} de ${mes(y2, m2)}${anio}`
  }
  const anioInicio = y1 !== y2 ? ` de ${y1}` : ""
  return `${d1} de ${mes(y1, m1)}${anioInicio} al ${d2} de ${mes(y2, m2)}${anio}`
}
