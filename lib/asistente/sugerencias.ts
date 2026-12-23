import type { Herramienta } from "./herramientas"

/** Cuántas preguntas sobre datos se muestran; el resto son del manual. */
const MAX_DE_DATOS = 3

/**
 * Preguntas de ejemplo del panel vacío. Muestran lo que el usuario puede preguntar CON SUS
 * permisos: si una herramienta no está disponible (o un técnico no ve deudas), su sugerencia
 * no aparece. Siempre cierran con una del manual.
 */
export function sugerenciasPara(
  herramientas: readonly Pick<Herramienta, "definicion">[],
  verDeuda: boolean,
  soloSusVentas = false
): string[] {
  const hay = new Set(herramientas.map((h) => h.definicion.name))
  // De mayor a menor interés: entran las primeras que el usuario puede consultar.
  const deDatos: [string, string][] = [
    ["buscar_ordenes", "¿Qué órdenes están atrasadas?"],
    ["resumen_ventas", soloSusVentas ? "¿Cuánto vendí esta semana?" : "¿Cuánto vendimos esta semana?"],
    ["resumen_caja", "¿Cómo viene la caja hoy?"],
    ["turnos_agenda", "¿Qué turnos hay hoy?"],
    ["resumen_ordenes", "¿Cómo vienen las órdenes hoy?"],
    ["resumen_cliente", verDeuda ? "¿Cuánto me debe un cliente?" : "¿Qué órdenes tiene un cliente?"],
    ["consultar_stock", "¿Qué productos tienen poco stock?"],
  ]
  const sugerencias = deDatos
    .filter(([nombre]) => hay.has(nombre))
    .slice(0, MAX_DE_DATOS)
    .map(([, pregunta]) => pregunta)
  sugerencias.push("¿Cómo creo una orden de servicio?")
  if (sugerencias.length < 4) sugerencias.push("¿Cómo cargo stock en el inventario?")
  if (sugerencias.length < 4) sugerencias.push("¿Cómo conecto WhatsApp?")
  return sugerencias.slice(0, 4)
}

/** Las del manual, para cuando no se pudo saber qué herramientas tiene el usuario. */
export const SUGERENCIAS_MANUAL = [
  "¿Cómo creo una orden de servicio?",
  "¿Cómo abro y cierro la caja?",
  "¿Cómo cargo stock en el inventario?",
  "¿Cómo conecto WhatsApp?",
]
