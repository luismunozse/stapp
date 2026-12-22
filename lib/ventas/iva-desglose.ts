/**
 * Desglose de IVA por tasa de una venta ya guardada. Lo usan el ticket y la
 * factura a ARCA. Las líneas guardadas (items_venta) ya llevan el recargo del
 * método de pago en precio_unitario y descuento, por eso se recalcula con
 * factor 1 y sin redondeo de efectivo (el redondeo queda fuera del IVA).
 */
import {
  calcularTotalesVenta,
  descuentoGlobalDeVenta,
  round2,
  type IvaPorTasa,
  type IvaRegimen,
  type LineaVenta,
  type TipoDescuento,
} from "./totales"

export interface VentaGuardada {
  iva_regimen: unknown
  iva_tasa: unknown
  iva_neto: unknown
  iva_monto: unknown
  descuento: unknown
  tipo_descuento: unknown
  porcentaje_descuento: unknown
}

export interface ItemGuardado {
  cantidad: unknown
  precio_unitario: unknown
  descuento: unknown
  tipo_descuento: unknown
  porcentaje_descuento: unknown
  iva_tasa: unknown
}

const tasaValida = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** Tasa de una línea guardada: la de la línea, si no la de la venta, si no 21. */
export function tasaDeLinea(item: { iva_tasa?: unknown }, venta: { iva_tasa?: unknown }): number {
  return tasaValida(item.iva_tasa) ?? tasaValida(venta.iva_tasa) ?? 21
}

const tipoDescuento = (v: unknown): TipoDescuento | undefined =>
  v === "PORCENTAJE" || v === "MONTO" ? v : undefined

/**
 * IVA por tasa de una venta guardada, o null si no discrimina IVA (EXENTO o
 * sin IVA). La suma de neto e IVA coincide con lo guardado en la venta: la
 * diferencia de centavos va al grupo de mayor base.
 */
export function desgloseIvaDeVenta(venta: VentaGuardada, items: ItemGuardado[]): IvaPorTasa[] | null {
  const regimen = venta.iva_regimen
  if (regimen !== "INCLUIDO" && regimen !== "ADITIVO") return null
  const ivaMonto = Number(venta.iva_monto)
  if (!(ivaMonto > 0)) return null

  const lineas: LineaVenta[] = items.map((it) => ({
    cantidad: Number(it.cantidad),
    precioUnitario: Number(it.precio_unitario),
    descuento: Number(it.descuento) || 0,
    tipoDescuento: tipoDescuento(it.tipo_descuento),
    porcentajeDescuento: Number(it.porcentaje_descuento) || 0,
    ivaTasa: tasaDeLinea(it, venta),
  }))
  const global = descuentoGlobalDeVenta({
    descuento: Number(venta.descuento) || 0,
    tipoDescuento: tipoDescuento(venta.tipo_descuento),
    porcentajeDescuento: Number(venta.porcentaje_descuento) || 0,
    items: lineas,
  })
  const { porTasa } = calcularTotalesVenta(
    lineas,
    global,
    { regimen: regimen as IvaRegimen, tasa: tasaValida(venta.iva_tasa) ?? 21, redondeoEfectivo: 0 },
    false,
    1
  )

  const grupos = porTasa.map((g) => ({ ...g }))
  let mayor = 0
  grupos.forEach((g, i) => {
    if (g.base > grupos[mayor].base) mayor = i
  })
  const difNeto = round2(Number(venta.iva_neto) - grupos.reduce((a, g) => a + g.neto, 0))
  const difIva = round2(ivaMonto - grupos.reduce((a, g) => a + g.iva, 0))
  if (Number.isFinite(difNeto)) grupos[mayor].neto = round2(grupos[mayor].neto + difNeto)
  if (Number.isFinite(difIva)) grupos[mayor].iva = round2(grupos[mayor].iva + difIva)
  return grupos
}
