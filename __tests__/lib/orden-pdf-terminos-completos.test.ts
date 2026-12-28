// @vitest-environment node
/**
 * Términos y condiciones fuera de la hoja de ingreso en dos hojas: el PDF que recibe el cliente
 * por WhatsApp (`soloCliente`) y la hoja de entrega impresa.
 *
 * El PDF para compartir se mira en el celular: los lleva siempre enteros y en letra grande, en
 * las páginas que hagan falta. La hoja de entrega impresa está llena, así que no los agranda:
 * con papel A4X2 manda al seguimiento y con A4 avisa cuando no entraron todos.
 */
import { describe, it, expect } from "vitest"
import { PDFDocument } from "pdf-lib"
import { generateOrdenPDF } from "@/lib/pdf"
import { extractPdfTextPositions } from "./pdf-text-helper"
import { expectNoClippingNoOverlap } from "./pdf-geometry-helper"
import { buildMaxContentOrdenFixture, buildOrdenFixture } from "./orden-fixture"

const FIXED = new Date("2026-03-10T15:00:00.000Z")
const ENTREGADA = { estado: "ENTREGADO", fechaEntrega: FIXED }
const LOREM =
  "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua ut enim ad minim veniam quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat."
const terminos = (n: number) => Array.from({ length: n }, (_, i) => `${i + 1}. ${LOREM} cabo${i + 1}x`).join("\n")

async function render(overrides: Record<string, unknown> = {}) {
  const buffer = await generateOrdenPDF({ ...buildOrdenFixture(), fechaIngreso: FIXED, ...overrides } as any)
  const doc = await PDFDocument.load(buffer)
  const runs = await extractPdfTextPositions(buffer)
  const cajas = doc.getPages().map((p) => p.getMediaBox())
  const hojas = cajas.map((_, i) => runs.filter((r) => r.page === i))
  const texto = hojas.map((h) => h.map((r) => r.text).join(" ").replace(/\s+/g, " "))
  return { runs, cajas, hojas, texto, todo: texto.join(" ") }
}
type Salida = Awaited<ReturnType<typeof render>>

/** Los `n` términos están, en letra 11 y dentro de lo que se ve de su página. */
function esperarEnteros(r: Salida, n: number) {
  for (let i = 1; i <= n; i++) {
    const run = r.runs.find((x) => x.text.includes(`cabo${i}x`))
    expect(run, `falta el término ${i}`).toBeDefined()
    expect(run!.size).toBe(11)
  }
  for (const run of r.runs) expect(run.y, run.text).toBeGreaterThanOrEqual(r.cajas[run.page].y + 8)
}

describe("PDF que se comparte con el cliente", () => {
  it("con pocos términos sigue en una página recortada, ahora en letra 11 y después de la firma", async () => {
    const r = await render({ soloCliente: true, recepcionTerminos: terminos(2) })
    expect(r.hojas).toHaveLength(1)
    esperarEnteros(r, 2)
    expect(r.cajas[0].y + r.cajas[0].height).toBe(842)
    const firma = r.runs.find((x) => x.text === "FIRMA DEL CLIENTE")!
    expect(r.runs.find((x) => x.text.includes("cabo1x"))!.y).toBeLessThan(firma.y)
    expectNoClippingNoOverlap(r.runs, [595, 842])
  })

  it("sin términos propios muestra los de siempre en letra 11", async () => {
    const r = await render({ soloCliente: true, recepcionTerminos: null })
    expect(r.hojas).toHaveLength(1)
    expect(r.runs.find((x) => x.text.includes("El plazo de retiro es de 30 días."))!.size).toBe(11)
  })

  it("si no entran, siguen en otra página, lo avisa al pie y no falta ninguno", async () => {
    const r = await render({ soloCliente: true, recepcionTerminos: terminos(30) })
    expect(r.hojas.length).toBeGreaterThan(1)
    esperarEnteros(r, 30)
    expect(r.texto[0]).toContain("Los términos siguen en la página siguiente.")
    expect(r.texto.at(-1)).not.toContain("siguen en la página siguiente")
    for (const t of r.texto.slice(1)) expect(t).toContain("Orden #1042")
    expectNoClippingNoOverlap(r.runs, [595, 842])
  })

  it("en una orden entregada van en su propia página y la hoja de entrega lo dice", async () => {
    const r = await render({ ...ENTREGADA, soloCliente: true, recepcionTerminos: terminos(16) })
    expect(r.hojas.length).toBeGreaterThan(1)
    esperarEnteros(r, 16)
    expect(r.texto[0]).not.toContain("cabo1x")
    expect(r.texto[0]).toContain("Los términos y condiciones completos están en la página siguiente.")
    expect(r.texto[1]).toContain("Orden #1042")
    expectNoClippingNoOverlap(r.runs.filter((x) => x.page > 0), [595, 842])
  })

  it("una palabra larguísima no se sale de la página", async () => {
    const r = await render({ soloCliente: true, recepcionTerminos: `Ver ${"https://ejemplo.com/".repeat(12)}` })
    expectNoClippingNoOverlap(r.runs, [595, 842])
  })

  it("con muchos daños marcados, la firma y los términos no quedan fuera de la página", async () => {
    const danos = Array.from({ length: 30 }, (_, i) => ({
      numero: i + 1, vista: i % 2 ? "frente" : "dorso", x: 0.1 + (i % 5) * 0.2, y: 0.1 + (i % 7) * 0.12,
      tipo: "golpe", nota: `marca número ${i + 1} en la carcasa, con una raya larga que cruza hasta el borde y el vidrio astillado en la esquina`, momento: "recepcion",
    }))
    const r = await render({ ...buildMaxContentOrdenFixture(), soloCliente: true, recepcionTerminos: terminos(4), estadoFisico: { diagrama: "celular@1", sinDanos: false, danos } })
    expect(r.todo).toContain("FIRMA DEL CLIENTE")
    expect(r.todo).toContain("marca número 30 en")
    esperarEnteros(r, 4)
  })

  it("no muestra el código de acceso en ninguna página", async () => {
    for (const estado of [{}, ENTREGADA]) {
      const r = await render({ ...estado, soloCliente: true, recepcionTerminos: terminos(16), codigoAccesoDispositivo: "4821-Zq" })
      expect(r.todo).not.toContain("4821-Zq")
    }
  })
})

describe("hoja de entrega impresa", () => {
  const COMPLETOS = "Términos y condiciones completos:"
  const HAY_MAS = "Hay más términos"

  it("con A4 en 2 hojas, un renglón legible manda al QR en lugar de la letra chica", async () => {
    const r = await render({ ...ENTREGADA, paperSize: "A4X2", recepcionTerminos: terminos(6) })
    expect(r.hojas).toHaveLength(1)
    expect(r.cajas[0]).toMatchObject({ y: 0, width: 595, height: 842 })
    expect(r.todo).not.toContain("cabo1x")
    expect(r.todo).not.toContain(HAY_MAS)
    const run = r.runs.find((x) => x.text.startsWith(COMPLETOS))!
    expect(run.text).toBe(`${COMPLETOS} escaneá el código QR.`)
    expect(run.size).toBeGreaterThanOrEqual(9)
  })

  it("con A4 en 2 hojas y sin seguimiento, no nombra un QR que no está", async () => {
    const r = await render({ ...ENTREGADA, paperSize: "A4X2", publicToken: null })
    expect(r.todo).toContain(`${COMPLETOS} pedilos en el local.`)
    expect(r.todo).not.toContain("código QR")
  })

  it("con A4 de una hoja avisa solo cuando los términos salen cortados", async () => {
    const cortados = await render({ ...ENTREGADA, paperSize: "A4", recepcionTerminos: terminos(6) })
    expect(cortados.hojas).toHaveLength(1)
    expect(cortados.todo).toContain(`${HAY_MAS}: leelos completos escaneando el código QR o pedilos en el local.`)
    expect(cortados.todo).not.toContain(COMPLETOS)

    const enteros = await render({ ...ENTREGADA, paperSize: "A4", recepcionTerminos: null })
    expect(enteros.todo).not.toContain(HAY_MAS)
    expect(enteros.todo).toContain("El plazo de retiro es de 30 días.")
  })

  it("con todo al tope, el renglón nuevo no se sale de la hoja", async () => {
    for (const paperSize of ["A4", "A4X2"]) {
      const r = await render({ ...buildMaxContentOrdenFixture(), ...ENTREGADA, paperSize, recepcionTerminos: terminos(6) })
      for (const run of r.runs) expect(run.y, run.text).toBeGreaterThanOrEqual(12)
    }
  })
})
