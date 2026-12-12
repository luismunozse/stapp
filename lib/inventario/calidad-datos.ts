/**
 * Calidad de datos del inventario: costos que no son reales y categorías
 * escritas de varias formas.
 *
 * Todo lo de acá es puro (sin base ni red) para poder usarlo en la API, en la
 * lista y en los tests.
 */

import { normalizarTexto } from "@/lib/servicios/filtrar-servicios"

/**
 * Por encima de esta relación venta/costo el costo se da por "de relleno".
 *
 * En prod hay cientos de repuestos con costo $100 que se venden a $72.600: el
 * costo nunca se cargó de verdad y el valor a costo y el margen salen falsos.
 * Un recargo real de 20 veces (+1900%) no aparece en repuestos ni accesorios.
 *
 * El mismo número vive en la función SQL `costo_por_revisar` (migración 440):
 * si cambia acá, cambia allá.
 */
export const RELACION_COSTO_SOSPECHOSO = 20

export type MotivoCosto = "sin-costo" | "sospechoso"

/**
 * Por qué el costo de un ítem necesita revisión, o null si parece real.
 * `precioCompra` null significa que el rol no puede ver costos: no se opina.
 */
export function motivoCostoPorRevisar(
  precioCompra: number | null | undefined,
  precioVenta: number | null | undefined
): MotivoCosto | null {
  if (precioCompra === null || precioCompra === undefined) return null
  const costo = Number(precioCompra) || 0
  const venta = Number(precioVenta) || 0
  if (costo <= 0) return "sin-costo"
  if (venta > costo * RELACION_COSTO_SOSPECHOSO) return "sospechoso"
  return null
}

/**
 * Ganancia sobre el costo, en porcentaje entero (lo que en un mostrador se
 * llama "le pongo el 50%"). null sin costo: no hay base para calcularla.
 */
export function gananciaSobreCosto(
  precioCompra: number | null | undefined,
  precioVenta: number | null | undefined
): number | null {
  const costo = Number(precioCompra) || 0
  if (precioCompra === null || precioCompra === undefined || costo <= 0) return null
  const venta = Number(precioVenta) || 0
  return Math.round(((venta - costo) / costo) * 100)
}

/** Porcentaje para mostrar: "50%", "1.250%". */
export function formatearPorcentaje(pct: number): string {
  return `${pct.toLocaleString("es-AR")}%`
}

// ---------------------------------------------------------------------------
// Categorías
// ---------------------------------------------------------------------------

/** Letras tras las que una "e" final es la del plural en "-es" (procesador/es, flex/es). */
const ANTES_DE_ES = new Set(["r", "n", "l", "d", "z", "j", "x"])

/**
 * Una palabra en singular, aproximado: alcanza con que "Pantalla" y
 * "Pantallas", o "Procesador" y "Procesadores", den lo mismo. Nunca se
 * muestra: solo se usa para agrupar.
 */
function singular(palabra: string): string {
  let p = palabra
  if (p.length > 3 && p.endsWith("s")) p = p.slice(0, -1)
  if (p.length > 3 && p.endsWith("e") && ANTES_DE_ES.has(p[p.length - 2])) p = p.slice(0, -1)
  return p
}

/**
 * Clave de agrupación de una categoría: sin mayúsculas, tildes, espacios de
 * más ni plural. "Pantallas", "pantalla " y "PANTALLA" dan la misma clave.
 */
export function claveCategoriaInventario(categoria: string): string {
  return normalizarTexto(categoria)
    .replace(/[-_/]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map(singular)
    .join(" ")
}

export interface VarianteCategoria {
  /** Como está escrita en la base, tal cual. */
  nombre: string
  cantidad: number
}

export interface GrupoCategoria {
  clave: string
  /** La escritura más usada: la que se muestra y la que se propone al unificar. */
  etiqueta: string
  total: number
  /** Ordenadas de más a menos usada. */
  variantes: VarianteCategoria[]
}

/**
 * Agrupa las categorías del inventario por clave. Recibe cuántos ítems tiene
 * cada escritura y devuelve los grupos ordenados por etiqueta.
 */
export function agruparCategorias(conteos: VarianteCategoria[]): GrupoCategoria[] {
  const grupos = new Map<string, Map<string, number>>()
  for (const { nombre, cantidad } of conteos) {
    if (!nombre || !nombre.trim()) continue
    const clave = claveCategoriaInventario(nombre)
    if (!clave) continue
    const escrituras = grupos.get(clave) ?? new Map<string, number>()
    escrituras.set(nombre, (escrituras.get(nombre) ?? 0) + cantidad)
    grupos.set(clave, escrituras)
  }

  const resultado: GrupoCategoria[] = []
  for (const [clave, escrituras] of grupos) {
    const variantes = [...escrituras]
      .map(([nombre, cantidad]) => ({ nombre, cantidad }))
      .sort((a, b) => b.cantidad - a.cantidad || preferirEscritura(a.nombre, b.nombre))
    resultado.push({
      clave,
      etiqueta: variantes[0].nombre.trim(),
      total: variantes.reduce((s, v) => s + v.cantidad, 0),
      variantes,
    })
  }
  return resultado.sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, "es"))
}

/**
 * Desempate entre dos escrituras igual de usadas: primero la que empieza con
 * mayúscula ("Pantallas" antes que "pantallas"), después la que tiene tildes
 * ("Baterías" antes que "Baterias"), después orden alfabético.
 */
function preferirEscritura(a: string, b: string): number {
  const mayA = /^\p{Lu}/u.test(a.trim()) ? 0 : 1
  const mayB = /^\p{Lu}/u.test(b.trim()) ? 0 : 1
  if (mayA !== mayB) return mayA - mayB
  const tildesA = a.normalize("NFD").length - a.length
  const tildesB = b.normalize("NFD").length - b.length
  if (tildesA !== tildesB) return tildesB - tildesA
  return a.localeCompare(b, "es")
}

/** Grupos con más de una escritura: los que se pueden unificar. */
export function gruposRepetidos(grupos: GrupoCategoria[]): GrupoCategoria[] {
  return grupos.filter((g) => g.variantes.length > 1)
}
