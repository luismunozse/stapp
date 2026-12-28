/**
 * El tipo que queda elegido de entrada cuando el negocio trabaja con uno solo:
 * no hay nada que preguntar. null si hay varios o todavía no cargaron.
 * "TODOS" es interno del inventario y no cuenta.
 */
export function tipoUnico<T extends { codigo: string }>(tipos: T[] | null | undefined): T | null {
  const elegibles = (tipos ?? []).filter((t) => t.codigo !== "TODOS")
  return elegibles.length === 1 ? elegibles[0] : null
}
