/**
 * Fotos que el cliente adjuntó a una línea desde el catálogo público. La
 * columna nació TEXT[] (156) y la función del catálogo le escribe JSON: se
 * acepta cualquiera de las dos formas y solo se devuelven URLs http(s).
 */
export function adjuntosDeLinea(valor: unknown): string[] {
  let lista: unknown = valor
  if (typeof valor === "string") {
    try { lista = JSON.parse(valor) } catch { return [] }
  }
  if (!Array.isArray(lista)) return []
  return lista.filter((u): u is string => typeof u === "string" && /^https?:\/\//.test(u))
}
