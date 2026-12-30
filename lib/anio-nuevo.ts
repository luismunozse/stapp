import { DEFAULT_TIMEZONE, zonedTimeToUtc } from "@/lib/timezone"

/**
 * Saludo de Año Nuevo 2027: del 31/12 a las 00:00 al 6/1 a las 23:59 en la hora
 * de cada taller (el 1 es viernes y muchos vuelven el lunes 4). El año va fijo
 * para que no reaparezca. `fin` es el primer instante en que ya no se ve.
 */
export function ventanaSaludoAnioNuevo(zonaHoraria?: string | null): { inicio: number; fin: number } {
  const ventana = (zona: string) => ({
    inicio: zonedTimeToUtc(2026, 12, 31, 0, 0, 0, zona).getTime(),
    fin: zonedTimeToUtc(2027, 1, 7, 0, 0, 0, zona).getTime(),
  })
  try {
    return ventana(zonaHoraria || DEFAULT_TIMEZONE)
  } catch {
    // Una zona mal guardada no puede tirar abajo el panel.
    return ventana(DEFAULT_TIMEZONE)
  }
}
