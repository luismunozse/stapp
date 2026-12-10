/**
 * Comisión de vendedor devengada por una venta, con la misma base que
 * v_comisiones_ventas (mig 256/333): neto sin IVA y menos lo devuelto, salvo
 * que ya se haya liquidado. Estado de Resultados y Tendencia la calculaban
 * distinto (la tendencia usaba total × %, con IVA y sin devoluciones) y el
 * mismo mes daba dos comisiones.
 *
 * La venta tiene que traer `total, iva_neto, porcentaje_comision, vendedor_id,
 * comision_pagada, devoluciones_venta (monto_devolucion)`.
 */
export interface VentaParaComision {
  total?: number | string | null
  iva_neto?: number | string | null
  porcentaje_comision?: number | string | null
  vendedor_id?: string | null
  comision_pagada?: boolean | null
  devoluciones_venta?: Array<{ monto_devolucion?: number | string | null }> | null
}

const num = (v: number | string | null | undefined): number => parseFloat(String(v ?? "0")) || 0

export function comisionVendedorDevengada(v: VentaParaComision): number {
  if (!v.vendedor_id) return 0
  const pct = num(v.porcentaje_comision)
  if (pct <= 0) return 0
  const total = num(v.total)
  const neto = v.iva_neto != null ? num(v.iva_neto) : total
  const devuelto = (v.devoluciones_venta || []).reduce((s, d) => s + num(d.monto_devolucion), 0)
  const base = v.comision_pagada || total <= 0 || devuelto === 0
    ? neto
    : Math.max(neto * (1 - devuelto / total), 0)
  return (base * pct) / 100
}
