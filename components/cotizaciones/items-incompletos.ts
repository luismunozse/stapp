/**
 * Ítems a medias de un presupuesto. Antes se descartaban al guardar, en silencio, y el
 * presupuesto salía con un renglón menos.
 */
export type CampoFaltante = "descripcion" | "cantidad" | "precio"

interface ItemRevisable {
  descripcion: string
  cantidad: number
  precioUnitario: number
  moneda?: string | null
  precioOrigen?: number | null
  costoUnitario?: number | null
  descuentoValor?: number
  inventarioId?: string | null
  servicioId?: string | null
}

const precioEscrito = (i: ItemRevisable) => (i.moneda ? i.precioOrigen ?? 0 : i.precioUnitario)

/** Fila sin nada cargado: se ignora al guardar. La cantidad no cuenta porque viene en 1. */
export function itemVacio(i: ItemRevisable): boolean {
  return (
    !i.descripcion.trim() &&
    !(precioEscrito(i) > 0) &&
    !((i.costoUnitario ?? 0) > 0) &&
    !((i.descuentoValor ?? 0) > 0) &&
    !i.inventarioId &&
    !i.servicioId
  )
}

/** Lo que la API exige y la fila no tiene. Un precio 0 tampoco lo acepta. */
export function faltantesDeItem(i: ItemRevisable): CampoFaltante[] {
  const faltantes: CampoFaltante[] = []
  if (!i.descripcion.trim()) faltantes.push("descripcion")
  if (!(i.cantidad > 0)) faltantes.push("cantidad")
  if (!(precioEscrito(i) > 0)) faltantes.push("precio")
  return faltantes
}

const NOMBRES: Record<CampoFaltante, string> = {
  descripcion: "la descripción",
  cantidad: "la cantidad",
  precio: "el precio",
}

export function avisoDeFaltantes(faltantes: CampoFaltante[]): string {
  const nombres = faltantes.map((f) => NOMBRES[f])
  const lista = nombres.length > 1 ? `${nombres.slice(0, -1).join(", ")} y ${nombres[nombres.length - 1]}` : nombres[0]
  const aclaracion = faltantes.includes("precio") ? " (tiene que ser mayor a 0)" : ""
  return `Falta ${lista}${aclaracion}. Completá el ítem o quitalo.`
}
