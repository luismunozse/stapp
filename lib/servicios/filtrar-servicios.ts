/**
 * Filtros de la pantalla de catálogo de servicios. La categoría es texto libre,
 * así que "Software", "software " y "Sóftware" se tratan como la misma categoría.
 */

export const SIN_CATEGORIA = "__sin_categoria__"

export type EstadoFiltro = "todos" | "activos" | "inactivos"

export interface ServicioFiltrable {
  codigo: string
  nombre: string
  descripcion: string | null
  categoria: string | null
  activo: boolean
}

/** Minúsculas, sin tildes y sin espacios sobrantes: la forma de comparar textos que escribe la gente. */
export function normalizarTexto(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().replace(/\s+/g, " ").toLowerCase()
}

/** Clave de una categoría, o SIN_CATEGORIA si está vacía. */
export function claveCategoria(categoria: string | null): string {
  const clave = categoria ? normalizarTexto(categoria) : ""
  return clave === "" ? SIN_CATEGORIA : clave
}

export interface OpcionCategoria {
  clave: string
  /** La forma de escribirla más usada en el catálogo. */
  etiqueta: string
  cantidad: number
}

/** Categorías distintas del catálogo, ordenadas por nombre; "Sin categoría" al final si hay. */
export function categoriasDe(servicios: ServicioFiltrable[]): OpcionCategoria[] {
  const grupos = new Map<string, { cantidad: number; escrituras: Map<string, number> }>()
  for (const s of servicios) {
    const clave = claveCategoria(s.categoria)
    const grupo = grupos.get(clave) ?? { cantidad: 0, escrituras: new Map() }
    grupo.cantidad++
    if (clave !== SIN_CATEGORIA) {
      const escrita = s.categoria!.trim().replace(/\s+/g, " ")
      grupo.escrituras.set(escrita, (grupo.escrituras.get(escrita) ?? 0) + 1)
    }
    grupos.set(clave, grupo)
  }

  const opciones: OpcionCategoria[] = []
  for (const [clave, { cantidad, escrituras }] of grupos) {
    if (clave === SIN_CATEGORIA) continue
    const etiqueta = [...escrituras.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es"))[0][0]
    opciones.push({ clave, etiqueta, cantidad })
  }
  opciones.sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, "es"))
  const sin = grupos.get(SIN_CATEGORIA)
  if (sin) opciones.push({ clave: SIN_CATEGORIA, etiqueta: "Sin categoría", cantidad: sin.cantidad })
  return opciones
}

export interface FiltrosServicios {
  busqueda: string
  /** "" = todas. */
  categoria: string
  estado: EstadoFiltro
}

/** Aplica búsqueda (nombre, código, categoría o descripción), categoría y estado. */
export function filtrarServicios<T extends ServicioFiltrable>(servicios: T[], filtros: FiltrosServicios): T[] {
  const termino = normalizarTexto(filtros.busqueda)
  return servicios.filter((s) => {
    if (filtros.estado === "activos" && !s.activo) return false
    if (filtros.estado === "inactivos" && s.activo) return false
    if (filtros.categoria && claveCategoria(s.categoria) !== filtros.categoria) return false
    if (!termino) return true
    return [s.nombre, s.codigo, s.categoria ?? "", s.descripcion ?? ""].some((campo) =>
      normalizarTexto(campo).includes(termino)
    )
  })
}
