/**
 * Ajuste masivo de precios del inventario. El cálculo (porcentaje + redondeo)
 * es el mismo que el de servicios: lib/servicios/ajuste-precios.
 */

export type CampoPrecio = "precioVenta" | "precioCompra"

/** Texto que queda en el historial de precios: "Ajuste masivo de venta +10%, redondeado a 100". */
export function motivoAjustePrecios(campo: CampoPrecio, porcentaje: number, redondeo: number): string {
  const signo = porcentaje > 0 ? "+" : ""
  const que = campo === "precioCompra" ? "costo" : "venta"
  const pct = `${signo}${porcentaje.toLocaleString("es-AR")}%`
  const red = redondeo > 0 ? `, redondeado a ${redondeo.toLocaleString("es-AR")}` : ""
  return `Ajuste masivo de ${que} ${pct}${red}`
}

export interface ItemPrecios {
  id: string
  precioVenta: number
  precioCompra: number | null
}

/**
 * Cuántos ítems quedarían vendiéndose por debajo del costo tras el ajuste.
 * `nuevos` tiene el precio ajustado (del campo elegido) por id.
 */
export function quedanBajoCosto(items: ItemPrecios[], campo: CampoPrecio, nuevos: Map<string, number>): number {
  let n = 0
  for (const it of items) {
    const nuevo = nuevos.get(it.id)
    if (nuevo === undefined || it.precioCompra === null || it.precioCompra <= 0) continue
    const venta = campo === "precioVenta" ? nuevo : it.precioVenta
    const costo = campo === "precioCompra" ? nuevo : it.precioCompra
    if (venta < costo) n++
  }
  return n
}
