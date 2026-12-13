/**
 * Período del resumen de ventas y el período con el que se compara.
 * Todo en días calendario de la organización ("YYYY-MM-DD", extremos incluidos);
 * la ruta los pasa a instantes UTC con dayRangeUtc.
 */

export const PERIODOS_RESUMEN = ["hoy", "semana", "mes", "mes_anterior", "30d", "rango"] as const
export type PeriodoResumen = (typeof PERIODOS_RESUMEN)[number]

export const ETIQUETAS_PERIODO: Record<PeriodoResumen, string> = {
  hoy: "Hoy",
  semana: "Esta semana",
  mes: "Este mes",
  mes_anterior: "Mes anterior",
  "30d": "Últimos 30 días",
  rango: "Personalizado",
}

/** Un rango a medida no puede pasar de un año (el resumen trae todas las filas). */
export const MAX_DIAS_RANGO = 366

export interface RangoDias {
  desde: string
  hasta: string
}

export interface PeriodoResuelto {
  periodo: PeriodoResumen
  actual: RangoDias
  anterior: RangoDias
  /** Cómo se nombra el período de comparación: "vs. ayer", "vs. el mes pasado"… */
  comparaCon: string
}

const ES_DIA = /^\d{4}-\d{2}-\d{2}$/

function parse(fecha: string): Date {
  const [y, m, d] = fecha.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function fmt(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export function sumarDias(fecha: string, dias: number): string {
  const d = parse(fecha)
  d.setUTCDate(d.getUTCDate() + dias)
  return fmt(d)
}

/** Días entre dos fechas, contando ambos extremos. */
export function diasEntre(desde: string, hasta: string): number {
  return Math.round((parse(hasta).getTime() - parse(desde).getTime()) / 86_400_000) + 1
}

function esFechaValida(f: string | null | undefined): f is string {
  return !!f && ES_DIA.test(f) && fmt(parse(f)) === f
}

function ultimoDiaDelMes(y: number, m0: number): number {
  return new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate()
}

export function esPeriodoResumen(v: string | null | undefined): v is PeriodoResumen {
  return (PERIODOS_RESUMEN as readonly string[]).includes(v ?? "")
}

/**
 * Resuelve el período pedido a partir del día de hoy de la organización.
 * Un período desconocido, o un rango inválido, cae en "mes" (lo de siempre).
 */
export function resolverPeriodo(
  pedido: { periodo?: string | null; desde?: string | null; hasta?: string | null },
  hoy: string
): PeriodoResuelto {
  const periodo: PeriodoResumen = esPeriodoResumen(pedido.periodo) ? pedido.periodo : "mes"
  const h = parse(hoy)
  const y = h.getUTCFullYear()
  const m0 = h.getUTCMonth()
  const dia = h.getUTCDate()

  switch (periodo) {
    case "hoy":
      return { periodo, actual: { desde: hoy, hasta: hoy }, anterior: { desde: sumarDias(hoy, -1), hasta: sumarDias(hoy, -1) }, comparaCon: "vs. ayer" }
    case "semana": {
      // La semana arranca el lunes.
      const desdeLunes = (h.getUTCDay() + 6) % 7
      const desde = sumarDias(hoy, -desdeLunes)
      return {
        periodo,
        actual: { desde, hasta: hoy },
        anterior: { desde: sumarDias(desde, -7), hasta: sumarDias(hoy, -7) },
        comparaCon: "vs. la semana pasada",
      }
    }
    case "mes_anterior": {
      const desde = fmt(new Date(Date.UTC(y, m0 - 1, 1)))
      const hasta = fmt(new Date(Date.UTC(y, m0, 0)))
      return {
        periodo,
        actual: { desde, hasta },
        anterior: { desde: fmt(new Date(Date.UTC(y, m0 - 2, 1))), hasta: fmt(new Date(Date.UTC(y, m0 - 1, 0))) },
        comparaCon: "vs. el mes previo",
      }
    }
    case "30d":
      return {
        periodo,
        actual: { desde: sumarDias(hoy, -29), hasta: hoy },
        anterior: { desde: sumarDias(hoy, -59), hasta: sumarDias(hoy, -30) },
        comparaCon: "vs. los 30 días previos",
      }
    case "rango": {
      const { desde, hasta } = pedido
      if (esFechaValida(desde) && esFechaValida(hasta) && desde <= hasta && diasEntre(desde, hasta) <= MAX_DIAS_RANGO) {
        const largo = diasEntre(desde, hasta)
        return {
          periodo,
          actual: { desde, hasta },
          anterior: { desde: sumarDias(desde, -largo), hasta: sumarDias(desde, -1) },
          comparaCon: "vs. el período anterior",
        }
      }
      return resolverPeriodo({ periodo: "mes" }, hoy)
    }
    case "mes":
    default: {
      // Mes en curso hasta hoy, contra el mes pasado hasta el mismo día
      // (o su último día, si era más corto): comparar 12 días con 31 no dice nada.
      const ultimoAnterior = ultimoDiaDelMes(y, m0 - 1)
      return {
        periodo: "mes",
        actual: { desde: fmt(new Date(Date.UTC(y, m0, 1))), hasta: hoy },
        anterior: {
          desde: fmt(new Date(Date.UTC(y, m0 - 1, 1))),
          hasta: fmt(new Date(Date.UTC(y, m0 - 1, Math.min(dia, ultimoAnterior)))),
        },
        comparaCon: "vs. el mes pasado a esta altura",
      }
    }
  }
}

/** Variación porcentual contra el período anterior; null si antes no hubo nada con qué comparar. */
export function variacion(actual: number, anterior: number): number | null {
  if (!anterior) return null
  return ((actual - anterior) / Math.abs(anterior)) * 100
}
