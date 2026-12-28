// @vitest-environment node
/**
 * El presupuesto formal hecho desde una orden solo mostraba el problema que
 * contó el cliente: el diagnóstico que el técnico había cargado en la orden no
 * viajaba al enlace, al PDF ni al correo (consulta del 2026-12-28).
 */
import { describe, it, expect } from "vitest"
import { generateCotizacionPDF, type CotizacionPDFData } from "@/lib/pdf"
import { buildCotizacionPdfExtras } from "@/lib/cotizacion-pdf"
import { extractPdfText, extractPdfTextPositions } from "./pdf-text-helper"
import { buildCotizacionOrdenFixture, buildCotizacionPresupuestoFixture } from "./cotizacion-fixture"

const DIAG = "Display roto, se debe instalar pantalla y programar"
const conOrden = (diagnostico: string | null, resto: Record<string, unknown> = {}) => ({
  tipo: "ORDEN", ordenes_servicio: { id: "o1", numero_orden: 57, diagnostico }, ...resto,
})

describe("buildCotizacionPdfExtras: diagnóstico de la orden", () => {
  it("lleva el diagnóstico cargado en la orden, sin espacios de más", async () => {
    expect((await buildCotizacionPdfExtras(conOrden(`  ${DIAG}\n`))).diagnosticoOrden).toBe(DIAG)
  })

  it.each([
    ["la orden no lo tiene", conOrden(null)],
    ["está en blanco", conOrden("   ")],
    ["no hay orden", { tipo: "ORDEN", ordenes_servicio: null }],
  ])("queda vacío cuando %s", async (_caso, cotizacion) => {
    expect((await buildCotizacionPdfExtras(cotizacion)).diagnosticoOrden).toBeNull()
  })

  it("no repite: si el presupuesto ya trae su propio diagnóstico, manda ese", async () => {
    const dictamen = await buildCotizacionPdfExtras(conOrden(DIAG, { diagnostico_tecnico: "Placa sulfatada" }))
    expect(dictamen).toMatchObject({ diagnosticoTecnico: "Placa sulfatada", diagnosticoOrden: null })

    const suelto = await buildCotizacionPdfExtras(conOrden(DIAG, {
      tipo: "PRESUPUESTO", equipo_snapshot: { dispositivo: "A52", condiciones: { diagnostico: "Batería agotada" } },
    }))
    expect(suelto.condiciones?.diagnostico).toBe("Batería agotada")
    expect(suelto.diagnosticoOrden).toBeNull()
  })

  it("un presupuesto sin revisar no muestra diagnóstico", async () => {
    const extras = await buildCotizacionPdfExtras(conOrden(DIAG, {
      tipo: "PRESUPUESTO", equipo_snapshot: { dispositivo: "A52", sinRevisar: true },
    }))
    expect(extras.diagnosticoOrden).toBeNull()
  })
})

describe("generateCotizacionPDF: diagnóstico de la orden", () => {
  it("lo imprime antes de los precios", async () => {
    const pos = await extractPdfTextPositions(await generateCotizacionPDF({ ...buildCotizacionOrdenFixture(), diagnosticoOrden: DIAG }))
    const y = (t: string) => pos.find((p) => p.text.includes(t))!.y
    expect(y("DIAGNÓSTICO")).toBeGreaterThan(y(DIAG))
    expect(y(DIAG)).toBeGreaterThan(y("DETALLE DE ITEMS"))
  })

  it("sin diagnóstico no deja un título vacío", async () => {
    const text = await extractPdfText(await generateCotizacionPDF({ ...buildCotizacionOrdenFixture(), diagnosticoOrden: null }))
    expect(text).not.toContain("DIAGNÓSTICO")
  })

  it("con dictamen lo pone una sola vez, dentro del dictamen", async () => {
    const text = await extractPdfText(await generateCotizacionPDF({
      ...buildCotizacionOrdenFixture(), veredicto: "REPARABLE", diagnosticoOrden: DIAG,
    }))
    expect(text.split(DIAG)).toHaveLength(2)
    expect(text).toContain("DICTAMEN TÉCNICO")
  })

  it("respeta los renglones que escribió el técnico", async () => {
    const pos = await extractPdfTextPositions(await generateCotizacionPDF({
      ...buildCotizacionOrdenFixture(), diagnosticoOrden: "Pantalla rota\nBatería al 60%",
    }))
    const uno = pos.find((p) => p.text === "Pantalla rota")!
    const dos = pos.find((p) => p.text === "Batería al 60%")!
    expect(dos.y).toBeLessThan(uno.y)
  })

  // El pie se dibuja en y=45 para abajo: ningún otro texto puede caer ahí ni fuera de la hoja.
  it.each([0, 1, 6, 12, 18, 24, 30, 36, 45, 60, 90])("con %i renglones de diagnóstico nada pisa el pie ni se sale de la hoja", async (renglones) => {
    const lineas = Array.from({ length: renglones }, (_, i) => `Renglón ${i + 1} del diagnóstico.`)
    const { firmaAprobacion, firmaMime, fechaAprobacion } = buildCotizacionPresupuestoFixture()
    const data: CotizacionPDFData = {
      ...buildCotizacionOrdenFixture(), diagnosticoOrden: lineas.join("\n") || null,
      descuentoGlobalTipo: "porcentaje", descuentoGlobalValor: 10,
      notas: "Nota del taller. ".repeat(20), terminos: "Condición del servicio. ".repeat(40),
      firmaAprobacion, firmaMime, fechaAprobacion,
    }
    const pos = await extractPdfTextPositions(await generateCotizacionPDF(data))
    const pie = /^(Documento aprobado por el cliente|Servicio Técnico Demo|Página \d+ de \d+)$/
    const pisan = pos.filter((p) => p.y < 50 && !pie.test(p.text)).map((p) => `${p.text} (y=${p.y})`)
    expect(pisan).toEqual([])
    for (const l of lineas) expect(pos.some((p) => p.text === l)).toBe(true)
    for (const t of ["TOTAL", "OBSERVACIONES", "TÉRMINOS Y CONDICIONES", "Aprobado: "]) expect(pos.some((p) => p.text.startsWith(t))).toBe(true)
  })
})
