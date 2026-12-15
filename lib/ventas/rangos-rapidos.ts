import { resolverPeriodo } from "@/lib/ventas/periodo-resumen"

/** Atajos de fecha de la lista de ventas (mismas reglas que el resumen: la semana arranca el lunes). */
export const RANGOS_RAPIDOS = [
  { clave: "hoy", label: "Hoy" },
  { clave: "semana", label: "Esta semana" },
  { clave: "mes", label: "Este mes" },
] as const
export type RangoRapido = (typeof RANGOS_RAPIDOS)[number]["clave"]

/** Hoy en el reloj del navegador, "YYYY-MM-DD". */
export function hoyLocal(ahora: Date = new Date()): string {
  const y = ahora.getFullYear()
  const m = String(ahora.getMonth() + 1).padStart(2, "0")
  const d = String(ahora.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

export function rangoRapido(clave: RangoRapido, hoy: string): { desde: string; hasta: string } {
  return resolverPeriodo({ periodo: clave }, hoy).actual
}

/** Qué atajo corresponde a un par de fechas, si alguno. */
export function rangoRapidoActivo(desde: string, hasta: string, hoy: string): RangoRapido | null {
  for (const r of RANGOS_RAPIDOS) {
    const rango = rangoRapido(r.clave, hoy)
    if (rango.desde === desde && rango.hasta === hasta) return r.clave
  }
  return null
}
