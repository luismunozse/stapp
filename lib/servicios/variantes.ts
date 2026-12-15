/**
 * Variantes de precio de un servicio (migración 448): el mismo servicio con un
 * precio por modelo de equipo, por ejemplo "Cambio de pantalla" para
 * "iPhone 11", "iPhone 12" y "Samsung A54".
 *
 * Lo usan la API (validar y resolver la variante elegida) y los formularios
 * (autoselección por el equipo de la orden, búsqueda en presupuestos), para que
 * las dos puntas comparen los nombres igual.
 */
import { z } from "zod"
import { normalizarTexto } from "@/lib/servicios/filtrar-servicios"
import { parseMonto } from "@/lib/parse-money"

export interface VarianteServicio {
  nombre: string
  precio: number
}

export const MAX_VARIANTES = 300
export const MAX_NOMBRE_VARIANTE = 80

export const variantesSchema = z
  .array(
    z.object({
      nombre: z
        .string()
        .trim()
        .min(1, "Cada variante necesita un nombre")
        .max(MAX_NOMBRE_VARIANTE, `El nombre de una variante no puede superar ${MAX_NOMBRE_VARIANTE} caracteres`),
      precio: z.number().min(0, "El precio de una variante no puede ser negativo"),
    })
  )
  .max(MAX_VARIANTES, `Un servicio puede tener hasta ${MAX_VARIANTES} variantes`)
  .superRefine((variantes, ctx) => {
    const vistos = new Set<string>()
    for (const v of variantes) {
      const clave = normalizarTexto(v.nombre)
      if (vistos.has(clave)) {
        ctx.addIssue({ code: "custom", message: `La variante "${v.nombre}" está repetida` })
        return
      }
      vistos.add(clave)
    }
  })

/** Variantes guardadas en la base, tolerando filas viejas o mal formadas (devuelve [] ante cualquier cosa rara). */
export function leerVariantes(valor: unknown): VarianteServicio[] {
  if (!Array.isArray(valor)) return []
  const out: VarianteServicio[] = []
  for (const v of valor) {
    if (!v || typeof v !== "object") continue
    const nombre = typeof (v as any).nombre === "string" ? (v as any).nombre.trim() : ""
    const precio = Number((v as any).precio)
    if (nombre && Number.isFinite(precio) && precio >= 0) out.push({ nombre, precio })
  }
  return out
}

/** La variante con ese nombre (sin distinguir mayúsculas, tildes ni espacios), o null. */
export function buscarVariante(variantes: VarianteServicio[], nombre: string): VarianteServicio | null {
  const clave = normalizarTexto(nombre)
  return variantes.find((v) => normalizarTexto(v.nombre) === clave) ?? null
}

/** Nombre de la línea de orden o presupuesto: "Cambio de pantalla – iPhone 12". */
export function nombreConVariante(servicio: string, variante: string | null | undefined): string {
  return variante ? `${servicio} – ${variante}` : servicio
}

function palabras(texto: string): string[] {
  return normalizarTexto(texto)
    .split(/[^a-z0-9+]+/)
    .filter(Boolean)
}

/**
 * Variante que corresponde al equipo de la orden ("Apple iPhone 12 Pro"), o null.
 * Una variante coincide si todas sus palabras están en el equipo, como palabras
 * enteras ("12" no coincide con "128"). Si coinciden varias, gana la más
 * específica: para un "iPhone 12 Pro", "iPhone 12 Pro" antes que "iPhone 12".
 * Si dos empatan, no se adivina.
 */
export function varianteParaEquipo(variantes: VarianteServicio[], equipo: string | null | undefined): VarianteServicio | null {
  if (!equipo) return null
  const delEquipo = new Set(palabras(equipo))
  if (delEquipo.size === 0) return null
  let mejor: VarianteServicio | null = null
  let mejorLargo = 0
  let empate = false
  for (const v of variantes) {
    const p = palabras(v.nombre)
    if (p.length === 0 || !p.every((w) => delEquipo.has(w))) continue
    if (p.length > mejorLargo) {
      mejor = v
      mejorLargo = p.length
      empate = false
    } else if (p.length === mejorLargo) {
      empate = true
    }
  }
  return empate ? null : mejor
}

/** true si todas las palabras de la búsqueda están en el texto (sin tildes ni mayúsculas, como prefijo de palabra). */
export function coincideBusqueda(texto: string, busqueda: string): boolean {
  const buscadas = palabras(busqueda)
  if (buscadas.length === 0) return true
  const delTexto = palabras(texto)
  return buscadas.every((b) => delTexto.some((t) => t.startsWith(b)))
}

/**
 * Lista pegada (por ejemplo, copiada de una planilla) a variantes. Una variante
 * por línea, con el precio al final: "iPhone 12<TAB>85000", "iPhone 12; 85.000"
 * o "iPhone 12 $85.000". Devuelve los números de línea (desde 1) que no se
 * pudieron leer, para avisarle a la persona en vez de descartarlas en silencio.
 */
export function parsearListaVariantes(texto: string): { variantes: VarianteServicio[]; lineasConError: number[] } {
  const variantes: VarianteServicio[] = []
  const lineasConError: number[] = []
  texto.split(/\r?\n/).forEach((linea, i) => {
    if (!linea.trim()) return
    let nombre: string
    let precioTexto: string
    const sep = Math.max(linea.lastIndexOf("\t"), linea.lastIndexOf(";"))
    if (sep >= 0) {
      nombre = linea.slice(0, sep)
      precioTexto = linea.slice(sep + 1)
    } else {
      const m = linea.match(/^(.*?)\s*(\$?\s*[\d][\d.,]*)\s*$/)
      if (!m) {
        lineasConError.push(i + 1)
        return
      }
      nombre = m[1]
      precioTexto = m[2]
    }
    nombre = nombre.replace(/[\s:=\-–$]+$/, "").trim()
    const precio = parseMonto(precioTexto.trim())
    if (!nombre || nombre.length > MAX_NOMBRE_VARIANTE || precio === null || precio < 0) {
      lineasConError.push(i + 1)
      return
    }
    variantes.push({ nombre, precio })
  })
  return { variantes, lineasConError }
}

/**
 * Suma variantes nuevas a las que ya hay: si el nombre ya existe, se actualiza
 * su precio (pegar la lista de nuevo con precios nuevos no duplica nada).
 */
export function combinarVariantes(actuales: VarianteServicio[], nuevas: VarianteServicio[]): VarianteServicio[] {
  const out = [...actuales]
  for (const n of nuevas) {
    const i = out.findIndex((v) => normalizarTexto(v.nombre) === normalizarTexto(n.nombre))
    if (i >= 0) out[i] = { ...out[i], precio: n.precio }
    else out.push(n)
  }
  return out
}
