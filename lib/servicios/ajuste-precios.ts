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
  /** Variantes de precio (448) con el ajuste aplicado; solo si alguna cambia. */
  variantes?: { nombre: string; precio: number }[]
  /** Cuántas variantes cambian de precio. */
  variantesCambiadas?: number
}

/**
 * Cambios de precio para cada servicio; omite los que quedan igual. Las
 * variantes de precio de un servicio se ajustan con el mismo porcentaje y
 * redondeo que su precio base.
 */
export function calcularAjuste(
  servicios: { id: string; precio: number; moneda: string | null; variantes?: { nombre: string; precio: number }[] }[],
  porcentaje: number,
  opciones: OpcionesAjuste
): CambioPrecio[] {
  const cambios: CambioPrecio[] = []
  for (const s of servicios) {
    const despues = precioAjustado(s.precio, porcentaje, s.moneda, opciones)
    const variantes = (s.variantes ?? []).map((v) => ({
      nombre: v.nombre,
      precio: precioAjustado(v.precio, porcentaje, s.moneda, opciones),
    }))
    const variantesCambiadas = variantes.filter((v, i) => v.precio !== s.variantes![i].precio).length
    if (despues === s.precio && variantesCambiadas === 0) continue
    cambios.push({
      id: s.id,
      antes: s.precio,
      despues,
      ...(variantesCambiadas > 0 ? { variantes, variantesCambiadas } : {}),
    })
  }
  return cambios
}
