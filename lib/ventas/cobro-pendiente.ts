/**
 * Ventas con plata por cobrar: completadas (una anulada no le debe nada a
 * nadie) y sin cobrar del todo o cobradas en parte.
 */

export const FILTROS_COBRO = ["pendiente", "sin_cobrar", "parcial"] as const
export type FiltroCobro = (typeof FILTROS_COBRO)[number]

/** Valores de ventas.estado_pago que corresponden a cada filtro. */
export function estadosPagoDeFiltro(filtro: FiltroCobro): string[] {
  if (filtro === "sin_cobrar") return ["PENDIENTE"]
  if (filtro === "parcial") return ["PAGADO_PARCIAL"]
  return ["PENDIENTE", "PAGADO_PARCIAL"]
}

export function esFiltroCobro(valor: string | null): valor is FiltroCobro {
  return (FILTROS_COBRO as readonly string[]).includes(valor ?? "")
}

/**
 * Filtro de cobro sobre una consulta de ventas (supabase-js). Genérico para
 * no atarse al tipo del builder.
 */
export function aplicarFiltroCobro<Q extends { eq: (c: string, v: unknown) => Q; in: (c: string, v: unknown[]) => Q }>(
  query: Q,
  filtro: FiltroCobro
): Q {
  return query.eq("estado", "COMPLETADA").in("estado_pago", estadosPagoDeFiltro(filtro))
}
