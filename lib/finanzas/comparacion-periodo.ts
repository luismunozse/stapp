import type { StatChange } from "@/components/dashboard/stat-card"
import type { PeriodRange } from "@/lib/finanzas-period"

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

/** Con qué días se compara el mes en curso de `hoy`: los mismos del mes anterior. */
export function mismosDiasDelMesAnterior(hoy: string): PeriodRange {
  const [y, m] = partes(hoy)
  return rangoDeComparacion({ desde: fechaCivil(y, m, 1), hasta: fechaCivil(y, m + 1, 0) }, hoy)!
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

/**
 * Cambio contra el período comparado. `comparacion` va escrita al lado del porcentaje.
 * undefined = no hay nada que mostrar; null = no hubo movimiento en el período comparado.
 */
export function calcularCambio(
  actual: number,
  previo: number | undefined,
  comparacion: string,
  { buenoSiBaja = false }: { buenoSiBaja?: boolean } = {}
): StatChange | null | undefined {
  if (previo === undefined || (previo === 0 && actual === 0)) return undefined
  if (previo === 0) return null
  const pct = Math.round(((actual - previo) / Math.abs(previo)) * 1000) / 10
  return {
    pct: Math.abs(pct),
    direction: pct > 0 ? "up" : pct < 0 ? "down" : "neutral",
    comparacion,
    buenoSiBaja,
  }
}
