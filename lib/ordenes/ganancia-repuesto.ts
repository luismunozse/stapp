/** Ganancia de un repuesto como porcentaje sobre el COSTO: costo 1000 + 50 % = 1500. */

export function precioConGanancia(costo: number, porcentaje: number): number {
  return Math.round(costo * (1 + porcentaje / 100) * 100) / 100
}

/** Porcentaje de ganancia, con un decimal. null si no hay costo contra el que calcularlo. */
export function porcentajeDeGanancia(costo: number | null | undefined, venta: number | null | undefined): number | null {
  if (!costo || costo <= 0 || venta === null || venta === undefined || !Number.isFinite(venta)) return null
  return Math.round(((venta - costo) / costo) * 1000) / 10
}
