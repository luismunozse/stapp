/**
 * Ajuste masivo de precios del catálogo de servicios: un porcentaje (positivo o
 * negativo) aplicado a un conjunto de servicios, con redondeo opcional.
 *
 * Lo usan la vista previa del cliente y el endpoint, para que lo que se ve sea
 * exactamente lo que se guarda.
 */

/** Múltiplos a los que se puede redondear un precio en moneda local (0 = sin redondeo). */
export const REDONDEOS_AJUSTE = [0, 1, 10, 100, 1000] as const
export type RedondeoAjuste = (typeof REDONDEOS_AJUSTE)[number]

/** Límites del porcentaje: evita un -100% que deje el catálogo en cero o un tipeo con un cero de más. */
export const PORCENTAJE_MIN = -90
export const PORCENTAJE_MAX = 500

export interface OpcionesAjuste {
  /** Múltiplo de redondeo para precios en moneda local; 0 = solo los decimales de la moneda. */
  redondeo: number
  /** Decimales de la moneda local (0 en CLP, PYG, etc.). */
  decimalesLocal: number
}

function redondearDecimales(valor: number, decimales: number): number {
  const f = 10 ** decimales
  // EPSILON corrige casos como 1.005 que en binario quedan apenas por debajo.
  return Math.round((valor + Number.EPSILON) * f) / f
}

/**
 * Precio nuevo tras aplicar `porcentaje`. Los precios en divisa (moneda no nula)
 * no usan el redondeo local: quedan con 2 decimales.
 */
export function precioAjustado(
  precio: number,
  porcentaje: number,
  moneda: string | null,
  { redondeo, decimalesLocal }: OpcionesAjuste
): number {
  const crudo = Math.max(0, precio * (1 + porcentaje / 100))
  if (moneda !== null) return redondearDecimales(crudo, 2)
  if (redondeo > 0) return Math.round(crudo / redondeo) * redondeo
  return redondearDecimales(crudo, decimalesLocal)
}

export interface CambioPrecio {
  id: string
  antes: number
  despues: number
}

/** Cambios de precio para cada servicio; omite los que quedan igual. */
export function calcularAjuste(
  servicios: { id: string; precio: number; moneda: string | null }[],
  porcentaje: number,
  opciones: OpcionesAjuste
): CambioPrecio[] {
  const cambios: CambioPrecio[] = []
  for (const s of servicios) {
    const despues = precioAjustado(s.precio, porcentaje, s.moneda, opciones)
    if (despues !== s.precio) cambios.push({ id: s.id, antes: s.precio, despues })
  }
  return cambios
}
