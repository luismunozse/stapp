/**
 * Stock mínimo sugerido a partir del consumo (ver la función SQL
 * sugerir_stock_minimo, migración 441). Lo de acá es puro: decide qué ítems
 * cambian según las opciones del diálogo y cuántos quedarían en "bajo stock".
 */

/** Días de consumo que se miran para sugerir. */
export const DIAS_CONSUMO_OPCIONES = [30, 90, 180] as const
export type DiasConsumo = (typeof DIAS_CONSUMO_OPCIONES)[number]
export const DIAS_CONSUMO_DEFAULT: DiasConsumo = 90

export interface SugerenciaMinimo {
  id: string
  codigo: string | null
  nombre: string
  stock: number
  /** Mínimo propio del ítem; null = usa el umbral general. */
  stockMinimo: number | null
  /** Unidades consumidas en el período (ventas + órdenes − anulaciones). */
  consumo: number
  leadTimeDias: number
  sugerido: number
}

export interface OpcionesMinimo {
  /** También pisar los mínimos que el usuario ya cargó a mano. */
  reemplazarPropios: boolean
  /** Fijar 0 en los ítems sin consumo (dejan de avisar hasta agotarse). */
  incluirSinConsumo: boolean
}

export interface CambioMinimo {
  id: string
  stockMinimo: number
}

/** Qué ítems cambian de mínimo con estas opciones. */
export function cambiosDeMinimo(items: SugerenciaMinimo[], opciones: OpcionesMinimo): CambioMinimo[] {
  const cambios: CambioMinimo[] = []
  for (const it of items) {
    if (it.stockMinimo !== null && !opciones.reemplazarPropios) continue
    if (it.consumo === 0 && !opciones.incluirSinConsumo) continue
    if (it.stockMinimo === it.sugerido) continue
    cambios.push({ id: it.id, stockMinimo: it.sugerido })
  }
  return cambios
}

/**
 * Ítems en "bajo stock" (con stock, en o bajo su mínimo; los de stock 0 van
 * en "sin stock"), igual que la card de la pantalla.
 */
export function contarBajoStock(
  items: Pick<SugerenciaMinimo, "id" | "stock" | "stockMinimo">[],
  umbralGeneral: number,
  cambios: CambioMinimo[] = []
): number {
  const nuevos = new Map(cambios.map((c) => [c.id, c.stockMinimo]))
  let n = 0
  for (const it of items) {
    const minimo = nuevos.get(it.id) ?? it.stockMinimo ?? umbralGeneral
    if (it.stock > 0 && it.stock <= minimo) n++
  }
  return n
}

/** Agrupa los cambios por valor, para escribirlos con pocos UPDATE. */
export function agruparPorValor(cambios: CambioMinimo[]): Map<number, string[]> {
  const grupos = new Map<number, string[]>()
  for (const c of cambios) {
    const ids = grupos.get(c.stockMinimo) ?? []
    ids.push(c.id)
    grupos.set(c.stockMinimo, ids)
  }
  return grupos
}
