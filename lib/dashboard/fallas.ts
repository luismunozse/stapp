/**
 * Qué parte del Inicio no se pudo leer. Un error de lectura no es un cero: la
 * página muestra "—" en lo que falta y avisa arriba.
 */
export type BloqueInicio =
  | "ordenes"
  | "clientes"
  | "ingresos"
  | "comparacion"
  | "cobros"
  | "vencidas"
  | "garantias"
  | "reclamos"
  | "stock"
  | "graficos"
  | "misOrdenes"
  | "misVentas"

const NOMBRES: Record<BloqueInicio, string> = {
  ingresos: "los ingresos",
  comparacion: "la comparación con el mes anterior",
  ordenes: "las órdenes",
  clientes: "los clientes",
  cobros: "los cobros pendientes",
  vencidas: "las fechas vencidas",
  garantias: "las garantías por vencer",
  reclamos: "los reclamos",
  stock: "el stock bajo",
  graficos: "los gráficos",
  misOrdenes: "tus órdenes",
  misVentas: "tus ventas",
}

/** Lo que alimenta "Todo en orden": si falta algo de esto, no se puede afirmar. */
export const BLOQUES_DE_ACCIONES: BloqueInicio[] = ["cobros", "vencidas", "garantias", "reclamos", "stock"]

/** Lo que cada rol tiene a la vista: no se le avisa de lo que no ve. */
const BLOQUES_POR_ROL: Record<string, BloqueInicio[]> = {
  ADMIN: ["ingresos", "comparacion", "ordenes", "clientes", ...BLOQUES_DE_ACCIONES, "graficos"],
  VENDEDOR: ["misVentas", "ordenes", "clientes", "garantias", "stock"],
  TECNICO: ["misOrdenes"],
}

export function fallasALaVista(fallas: Iterable<BloqueInicio>, rol: string): BloqueInicio[] {
  const todas = new Set(fallas)
  return (BLOQUES_POR_ROL[rol] ?? []).filter((b) => todas.has(b))
}

/** "los ingresos, el stock bajo y los gráficos". */
export function nombrarFallas(fallas: BloqueInicio[]): string {
  return new Intl.ListFormat("es", { type: "conjunction" }).format(fallas.map((f) => NOMBRES[f]))
}
