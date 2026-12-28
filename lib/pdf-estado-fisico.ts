import { rgb, type PDFDocument, type PDFFont, type PDFPage } from "pdf-lib"
import { diagramaPorRef } from "@/components/ordenes/danos/diagramas"
import { TIPO_DANO_META } from "@/lib/ordenes/danos"
import { lineasEstadoFisico, type EstadoFisicoPDF } from "@/lib/ordenes/estado-fisico-lineas"
import { MONO } from "@/lib/pdf-style"
import { wrapPdfTexto } from "@/lib/pdf"

export { hayEstadoFisico, lineasEstadoFisico, TEXTO_SIN_DANOS, type EstadoFisicoPDF } from "@/lib/ordenes/estado-fisico-lineas"

/** Reemplaza por "?" lo que la fuente no puede codificar (emojis, etc.) para que drawText nunca tire. */
function textoSeguro(font: PDFFont, texto: string): string {
  let set: Set<number>
  try {
    set = new Set(font.getCharacterSet())
  } catch {
    return texto
  }
  return Array.from(texto.replace(/[\r\n\t]+/g, " "))
    .map((ch) => (set.has(ch.codePointAt(0)!) ? ch : "?"))
    .join("")
}

const SIZE_TITULO = 9
const SIZE_LISTA = 7.5
const LINE_H = 9.5
const MAX_VISTA_H = 100
const MAX_VISTA_H_COMPACTO = 56
const LINE_H_COMPACTO = 8.5
const GAP_VISTAS = 10

/**
 * `compacto` achica el dibujo (y, en la A4 de una hoja, también la letra); `grande` lleva la
 * letra al tamaño de la orden en dos hojas, con el dibujo grande o compacto.
 */
export interface OpcionesEstadoFisico {
  compacto?: boolean
  grande?: boolean
}

function medidas({ compacto = false, grande = false }: OpcionesEstadoFisico) {
  const vistaH = compacto ? MAX_VISTA_H_COMPACTO : MAX_VISTA_H
  if (grande) return { vistaH, titulo: 8.5, lista: 10, lineH: 12.5, etiqueta: 8.5, pin: 6, pinNumero: 7 }
  return { vistaH, titulo: SIZE_TITULO, lista: compacto ? 7 : SIZE_LISTA, lineH: compacto ? LINE_H_COMPACTO : LINE_H, etiqueta: 6, pin: 5, pinNumero: 6 }
}

function lineasAjustadas(lineas: string[], font: PDFFont, maxW: number, size = SIZE_LISTA): string[] {
  const salida: string[] = []
  for (const l of lineas) {
    const partes = wrapPdfTexto(textoSeguro(font, l), font, size, maxW)
    salida.push(...(partes.length ? partes : [""]))
  }
  return salida
}

/** Alto de la etiqueta debajo de cada fila de vistas que tiene otra fila debajo. */
const ALTO_ETIQUETA = 12

/**
 * Reparte las vistas en una fila o, si son más de dos, en filas de a dos: gana la
 * distribución que las dibuja más grandes dentro de `maxW` x `maxAlto`.
 */
function medirVistas(e: EstadoFisicoPDF, maxW: number, maxAlto: number) {
  const vistas = diagramaPorRef(e.diagrama).vistas.map((v) => {
    const [, , w, h] = v.viewBox.split(/\s+/).map(Number)
    return { v, w, h }
  })
  const distribuir = (porFila: number) => {
    const filas: (typeof vistas)[] = []
    for (let i = 0; i < vistas.length; i += porFila) filas.push(vistas.slice(i, i + porFila))
    const altos = filas.map((f) => Math.max(...f.map((x) => x.h)))
    const sumH = altos.reduce((a, h) => a + h, 0)
    const extra = ALTO_ETIQUETA * (filas.length - 1)
    const scale = Math.min(
      (maxAlto - extra) / sumH,
      ...filas.map((f) => (maxW - GAP_VISTAS * (f.length - 1)) / f.reduce((a, x) => a + x.w, 0)),
    )
    return { filas: filas.map((f, i) => ({ vistas: f, alto: altos[i] * scale })), scale, alto: sumH * scale + extra }
  }
  const unaFila = distribuir(vistas.length)
  if (vistas.length <= 2) return unaFila
  const dosPorFila = distribuir(2)
  return dosPorFila.scale > unaFila.scale ? dosPorFila : unaFila
}

/**
 * Dibuja el bloque "Estado físico al ingreso" con `box.y` como borde superior.
 * Devuelve la altura usada. Solo comandos simples de trazo: nunca se pasa `color` a
 * drawSvgPath (los subpaths abiertos se rellenarían como figuras cerradas).
 */
export function dibujarEstadoFisico(
  page: PDFPage,
  e: EstadoFisicoPDF,
  box: { x: number; y: number; w: number },
  fonts: { regular: PDFFont; bold: PDFFont },
  opts: OpcionesEstadoFisico = {},
): number {
  const { regular, bold } = fonts
  const M = medidas(opts)
  const { lineH, lista: sizeLista } = M
  const titulo = (s: string) => (opts.grande ? s.toUpperCase() : s)
  let y = box.y
  page.drawText(titulo("Estado físico al ingreso"), { x: box.x, y: y - 8, size: M.titulo, font: bold, color: MONO.label })
  y -= 14

  const recepcion = lineasEstadoFisico(e, "recepcion")
  const hayPinsRecepcion = e.danos.some((d) => d.momento === "recepcion")
  const diag = e.danos.some((d) => d.momento === "diagnostico") ? lineasEstadoFisico(e, "diagnostico") : []

  if (!hayPinsRecepcion && diag.length === 0) {
    const lineas = lineasAjustadas(recepcion, regular, box.w, sizeLista)
    for (const l of lineas) {
      page.drawText(l, { x: box.x, y: y - 7, size: sizeLista + 0.5, font: regular, color: MONO.ink })
      y -= lineH + 1
    }
    return box.y - y + 2
  }

  const dibujoW = box.w * 0.55
  const listaX = box.x + dibujoW + 14
  const listaW = box.w - dibujoW - 14
  const { filas, scale, alto } = medirVistas(e, dibujoW, M.vistaH)

  // Vistas en filas + pins numerados (todos los momentos, misma numeración que la lista).
  let vy = y
  for (const fila of filas) {
    let vx = box.x
    for (const { v, w, h } of fila.vistas) {
      page.drawSvgPath(v.paths.join(" "), { x: vx, y: vy, scale, borderColor: MONO.ink, borderWidth: 1 / scale })
      page.drawText(textoSeguro(regular, v.label), { x: vx, y: vy - h * scale - 8, size: M.etiqueta, font: regular, color: MONO.faint })
      for (const d of e.danos.filter((p) => p.vista === v.id)) {
        const cx = vx + Math.min(Math.max(d.x, 0), 1) * w * scale
        const cy = vy - Math.min(Math.max(d.y, 0), 1) * h * scale
        const [r, g, b] = TIPO_DANO_META[d.tipo]?.pdfRgb ?? [0.28, 0.33, 0.41]
        page.drawCircle({ x: cx, y: cy, size: M.pin, color: rgb(r, g, b), borderColor: rgb(1, 1, 1), borderWidth: 0.6 })
        const num = String(d.numero)
        const nw = bold.widthOfTextAtSize(num, M.pinNumero)
        page.drawText(num, { x: cx - nw / 2, y: cy - M.pinNumero * 0.35, size: M.pinNumero, font: bold, color: rgb(1, 1, 1) })
      }
      vx += w * scale + GAP_VISTAS
    }
    vy -= fila.alto + ALTO_ETIQUETA
  }
  const dibujoH = alto + 12

  // Lista a la derecha.
  const lineasLista = lineasAjustadas(recepcion, regular, listaW, sizeLista)
  let ly = y
  for (const l of lineasLista) {
    page.drawText(l, { x: listaX, y: ly - 7, size: sizeLista, font: regular, color: MONO.ink })
    ly -= lineH
  }
  y -= Math.max(dibujoH, ly === y ? 0 : y - ly)

  // Pins que aparecieron en diagnóstico (bloque aparte, solo texto).
  if (diag.length > 0) {
    y -= 4
    page.drawText(titulo("Detectados en diagnóstico"), { x: box.x, y: y - 7, size: opts.grande ? M.titulo : M.titulo - 1, font: bold, color: MONO.label })
    y -= 12
    for (const l of lineasAjustadas(diag, regular, box.w, sizeLista)) {
      page.drawText(l, { x: box.x, y: y - 7, size: sizeLista, font: regular, color: MONO.ink })
      y -= lineH
    }
  }
  return box.y - y + 2
}

/** Altura que ocupará el bloque: lo dibuja en una página descartable del mismo documento y la quita. */
export function medirEstadoFisico(
  doc: PDFDocument,
  e: EstadoFisicoPDF,
  w: number,
  fonts: { regular: PDFFont; bold: PDFFont },
  opts: OpcionesEstadoFisico = {},
): number {
  const probe = doc.addPage([595, 842])
  try {
    return dibujarEstadoFisico(probe, e, { x: 0, y: 800, w }, fonts, opts)
  } finally {
    doc.removePage(doc.getPageCount() - 1)
  }
}
