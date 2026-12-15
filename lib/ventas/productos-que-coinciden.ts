/**
 * Productos de una venta que coinciden con lo buscado (para mostrarlos en la
 * fila). Sin distinguir mayúsculas ni tildes.
 */
export function productosQueCoinciden(items: Array<{ descripcion: string }>, busqueda: string): string[] {
  const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim()
  const q = norm(busqueda)
  if (q.length < 2) return []
  return items.map((i) => i.descripcion).filter((d) => d && norm(d).includes(q))
}
