import { DEFAULT_TIMEZONE, getZonedParts } from "@/lib/timezone"

/** Temporada navideña: del 8 de diciembre al 6 de enero inclusive, hora argentina. */
export function esNavidad(fecha: Date): boolean {
  const { month, day } = getZonedParts(fecha, DEFAULT_TIMEZONE)
  return (month === 12 && day >= 8) || (month === 1 && day <= 6)
}
