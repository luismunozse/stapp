import { fetchAllRowsIn } from "@/lib/fetch-all-rows"

/**
 * Historial de pagos del remito de una orden.
 *
 * La plata de una orden puede estar en dos libros: cobros_orden (el cobro de
 * la orden y, desde la migración 417, el pago registrado desde el remito) y
 * pagos_parciales (pagos viejos hechos desde el remito, más la copia de la
 * seña). Lo pagado del remito sale de total_cobrado_orden: el MAYOR de los
 * dos libros (345), porque en parte registran la misma plata (la seña
 * espejada, órdenes cargadas dos veces), más los cobros de la orden
 * posteriores al último pago del remito (430), que son plata nueva. Mostrar
 * los dos libros enteros duplicaría pagos; el historial sigue esa misma
 * regla, así la suma de la lista coincide con lo pagado.
 */
export interface PagoRemito {
  id: string
  monto: number
  metodoPago: string
  referencia: string | null
  fecha: string
  notas: string | null
  cuotas: number | null
  recargoPorcentaje: number | null
  montoOriginal: number | null
}

const num = (v: unknown): number | null =>
  v === null || v === undefined || v === "" ? null : Number(v)

export function pagoParcialARemito(p: any): PagoRemito {
  return {
    id: p.id,
    monto: Number(p.monto),
    metodoPago: p.metodo_pago,
    referencia: p.numero_referencia ?? null,
    fecha: p.fecha,
    notas: p.observaciones ?? null,
    cuotas: p.cuotas ?? null,
    recargoPorcentaje: num(p.recargo_porcentaje),
    montoOriginal: num(p.monto_original),
  }
}

export function cobroOrdenARemito(c: any): PagoRemito {
  return {
    id: c.id,
    monto: Number(c.monto),
    metodoPago: c.metodo_pago,
    referencia: c.numero_referencia ?? null,
    fecha: c.created_at,
    notas: c.observaciones ?? null,
    cuotas: c.cuotas ?? null,
    recargoPorcentaje: num(c.recargo_porcentaje),
    montoOriginal: num(c.monto_original),
  }
}

/**
 * Desde cuándo un cobro de la orden posterior al último pago del remito es
 * plata nueva (migración 430: la 345 se mergeó el 2026-10-11 a las 22:35 -03).
 */
export const CORTE_COBROS_NUEVOS = "2026-10-12T03:00:00Z"

const ms = (fecha: string | null | undefined): number => {
  const t = fecha ? new Date(fecha).getTime() : NaN
  return Number.isFinite(t) ? t : Infinity
}

/**
 * Espejo de total_cobrado_orden (migración 430): los cobros posteriores al
 * último pago del remito y al corte se suman siempre; para lo anterior se
 * elige el libro que manda (el de mayor suma; empate → cobros de la orden).
 */
export function pagosDeRemitoOrden(pagosParciales: any[] | null | undefined, cobrosOrden: any[] | null | undefined): PagoRemito[] {
  const parciales = (pagosParciales || []).map(pagoParcialARemito)
  const cobros = (cobrosOrden || []).filter((c) => !c.anulado).map(cobroOrdenARemito)
  const desde = Math.max(ms(CORTE_COBROS_NUEVOS), ...parciales.map((p) => ms(p.fecha)))
  const esNuevo = (c: PagoRemito) => Number.isFinite(ms(c.fecha)) && ms(c.fecha) > desde
  const nuevos = cobros.filter(esNuevo)
  const anteriores = cobros.filter((c) => !esNuevo(c))
  const suma = (xs: PagoRemito[]) => xs.reduce((s, p) => s + p.monto, 0)
  const base = suma(anteriores) >= suma(parciales) && anteriores.length > 0 ? anteriores : parciales
  return [...base, ...nuevos]
}

export const porFechaDesc = (a: PagoRemito, b: PagoRemito) =>
  new Date(b.fecha).getTime() - new Date(a.fecha).getTime()

/** Cobros no anulados de varias órdenes, agrupados por orden. */
export async function cobrosDeOrdenes(ordenIds: string[]): Promise<Map<string, any[]>> {
  const porOrden = new Map<string, any[]>()
  const ids = Array.from(new Set(ordenIds.filter(Boolean)))
  if (ids.length === 0) return porOrden
  let cobros: any[]
  try {
    // De a tramos: el listado trae todos los remitos y, con cientos, los ids no entraban en
    // una consulta. Fallaba sin aviso y los remitos se veían sin sus cobros.
    cobros = await fetchAllRowsIn(
      "cobros_orden",
      "id, orden_id, monto, metodo_pago, numero_referencia, observaciones, cuotas, recargo_porcentaje, monto_original, created_at, anulado",
      "orden_id",
      ids,
      (q) => q.eq("anulado", false)
    )
  } catch (error) {
    // Sin los cobros el historial cae a los pagos del remito, como antes.
    console.error("[remitos] no se pudieron leer los cobros de las órdenes:", error)
    return porOrden
  }
  for (const c of cobros) {
    const lista = porOrden.get(c.orden_id) ?? []
    lista.push(c)
    porOrden.set(c.orden_id, lista)
  }
  return porOrden
}
