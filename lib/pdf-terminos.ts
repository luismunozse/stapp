/**
 * Términos y condiciones enteros y en letra grande, para el PDF que se comparte con el cliente.
 *
 * Ese PDF se mira en el celular: agregar páginas no gasta papel, así que acá los términos nunca
 * se cortan ni se achican. Empiezan en la página que ya está dibujada si entran al menos los
 * primeros renglones, y siguen en las que hagan falta.
 */
import type { PDFDocument, PDFFont, PDFPage } from "pdf-lib"
import { wrapText } from "@/lib/pdf-orden-compact"
import { TERMINOS_MAX, TEXTO_MIN } from "@/lib/pdf-orden-dos-hojas"
import { ORDEN_PAGE_POINTS } from "@/lib/orden-papel"
import { MONO, drawRule } from "@/lib/pdf-style"

const [ANCHO, ALTO] = ORDEN_PAGE_POINTS.A4
const MARGEN = 28
const RENGLON = TERMINOS_MAX * 1.28
/** Aire entre un término y el siguiente. */
const ENTRE = TERMINOS_MAX * 0.25
const CHICO = 10
/** Lugar para avisar al pie que el texto sigue en otra página. */
const AVISO = CHICO * 1.28 + 4
const TITULO = 26
/** No se empieza en una página donde solo entran uno o dos renglones sueltos. */
const RENGLONES_MIN = 3

type Opciones = {
  /** Página ya dibujada donde pueden empezar; sin ella arrancan en una nueva. */
  page: PDFPage | null
  /** Hasta dónde llega lo dibujado en `page`. */
  y: number
  terminos: string[]
  /** "#1042": encabeza cada página nueva. */
  numero: string
  regular: PDFFont
  bold: PDFFont
}

/** Dibuja los términos y devuelve hasta dónde quedó ocupada la página recibida. */
export function dibujarTerminosCompletos(doc: PDFDocument, { page, y, terminos, numero, regular, bold }: Opciones): number {
  const medir = (s: string) => regular.widthOfTextAtSize(s, TERMINOS_MAX)
  const lineas = terminos.flatMap((t) => wrapText(t, medir, ANCHO - MARGEN * 2).map((text, i, todas) => ({ text, alto: RENGLON + (i === todas.length - 1 ? ENTRE : 0) })))
  if (lineas.length === 0) return y

  let actual = page
  let cursor = y
  let ocupado = y
  const paginaNueva = (titulo: string) => {
    actual = doc.addPage([ANCHO, ALTO])
    cursor = ALTO - MARGEN - CHICO
    const orden = `Orden ${numero}`
    actual.drawText(titulo, { x: MARGEN, y: cursor, size: CHICO, font: bold, color: MONO.ink })
    actual.drawText(orden, { x: ANCHO - MARGEN - bold.widthOfTextAtSize(orden, CHICO), y: cursor, size: CHICO, font: bold, color: MONO.ink })
    cursor -= 7
    drawRule(actual, MARGEN, ANCHO - MARGEN, cursor, { color: MONO.ink, thickness: 1 })
    cursor -= 10
  }

  let falta = lineas.reduce((s, l) => s + l.alto, 0)
  if (actual && cursor - TITULO - Math.min(falta, RENGLON * RENGLONES_MIN + AVISO) >= MARGEN) {
    actual.drawText("TÉRMINOS Y CONDICIONES", { x: MARGEN, y: cursor - 16, size: TEXTO_MIN, font: bold, color: MONO.label })
    cursor -= TITULO
  } else {
    paginaNueva("TÉRMINOS Y CONDICIONES")
  }

  for (const l of lineas) {
    const piso = cursor - falta >= MARGEN ? MARGEN : MARGEN + AVISO
    if (cursor - l.alto < piso) {
      actual!.drawText("Los términos siguen en la página siguiente.", { x: MARGEN, y: MARGEN + 2, size: CHICO, font: bold, color: MONO.ink })
      if (actual === page) ocupado = MARGEN
      paginaNueva("TÉRMINOS Y CONDICIONES (continuación)")
    }
    actual!.drawText(l.text, { x: MARGEN, y: cursor - TERMINOS_MAX, size: TERMINOS_MAX, font: regular, color: MONO.ink })
    cursor -= l.alto
    falta -= l.alto
    if (actual === page) ocupado = cursor
  }
  return ocupado
}
