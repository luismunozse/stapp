interface ContadorMensual {
  ordenes_mes_actual: number | null
  periodo_inicio: string | null
}

/**
 * La fila de `organization_usage` con las órdenes del mes en curso.
 *
 * `ordenes_mes_actual` vuelve a cero recién cuando el taller carga una orden: hasta
 * entonces la fila conserva las de un mes viejo. El mes corta en UTC, igual que en la
 * base (`reset_ordenes_mes_if_needed`).
 */
export function usoDelMes<T extends ContadorMensual>(fila: T): T {
  const ahora = new Date()
  const inicioDelMes = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), 1))
  if (!fila.periodo_inicio || new Date(fila.periodo_inicio) >= inicioDelMes) return fila
  return { ...fila, ordenes_mes_actual: 0, periodo_inicio: inicioDelMes.toISOString() }
}
