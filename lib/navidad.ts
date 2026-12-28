import { DEFAULT_TIMEZONE, getZonedParts, zonedTimeToUtc } from "@/lib/timezone"

/** Temporada navideña: del 8 de diciembre al 6 de enero inclusive, hora argentina. */
export function esNavidad(fecha: Date): boolean {
  const { month, day } = getZonedParts(fecha, DEFAULT_TIMEZONE)
  return (month === 12 && day >= 8) || (month === 1 && day <= 6)
}

/**
 * Saludo de Luis (Navidad 2026): se ve hasta las 23:59 del 25/12 en la hora de
 * cada taller. El año va fijo para que no reaparezca la Navidad siguiente.
 */
export function finSaludoNavidad(zonaHoraria?: string | null): number {
  const medianoche = (zona: string) => zonedTimeToUtc(2026, 12, 26, 0, 0, 0, zona).getTime()
  try {
    return medianoche(zonaHoraria || DEFAULT_TIMEZONE)
  } catch {
    // Una zona mal guardada no puede tirar abajo el panel.
    return medianoche(DEFAULT_TIMEZONE)
  }
}
