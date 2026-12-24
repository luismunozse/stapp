// @vitest-environment node
/**
 * Orden de ingreso en dos hojas A4 (lib/pdf-orden-dos-hojas.ts, papel "A4X2").
 *
 * La pidió un taller porque sus clientes no podían leer los términos: lo que se fija acá es el
 * tamaño de letra, que los términos salgan siempre enteros y que el código de acceso no salga
 * nunca en la hoja que se lleva el cliente.
 */
import { describe, it, expect } from "vitest"
import { PDFDocument, PDFName } from "pdf-lib"
import { generateOrdenPDF } from "@/lib/pdf"
import { TERMINOS_MAX, TERMINOS_MIN, TEXTO_MIN } from "@/lib/pdf-orden-dos-hojas"
import { extractPdfTextPositions } from "./pdf-text-helper"
import { expectNoClippingNoOverlap } from "./pdf-geometry-helper"
import { buildMaxContentOrdenFixture, buildOrdenFixture } from "./orden-fixture"

const FIXED = new Date("2026-03-10T15:00:00.000Z")
const FIRMA = "FIRMA DEL CLIENTE"
const LOREM =
  "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua ut enim ad minim veniam quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat."

/** `n` términos con una palabra propia al final, para comprobar que no falta ninguno. */
const terminos = (n: number, cuerpo = LOREM) => Array.from({ length: n }, (_, i) => `${i + 1}. ${cuerpo} cabo${i + 1}x`).join("\n")

const DANOS = {
  diagrama: "celular@1",
  sinDanos: false,
  danos: Array.from({ length: 30 }, (_, i) => ({
    numero: i + 1,
    vista: i % 2 ? "frente" : "dorso",
    x: 0.1 + (i % 5) * 0.2,
    y: 0.1 + (i % 7) * 0.12,
    tipo: "golpe",
    nota: `marca número ${i + 1} en la carcasa`,
    momento: "recepcion",
  })),
}

async function render(overrides: Record<string, unknown> = {}) {
  const buffer = await generateOrdenPDF({
    ...buildOrdenFixture(),
    fechaIngreso: FIXED,
    fechaPrometida: new Date("2026-03-13T15:00:00.000Z"),
    paperSize: "A4X2",
    ...overrides,
  } as any)
  const doc = await PDFDocument.load(buffer)
  const runs = await extractPdfTextPositions(buffer)
  const hojas = doc.getPages().map((_, i) => runs.filter((r) => r.page === i))
  const texto = (i: number) => hojas[i].map((r) => r.text).join(" ").replace(/\s+/g, " ")
  /** Índice de las hojas del taller: las que dicen que no se entregan. */
  const taller = hojas.map((_, i) => i).filter((i) => texto(i).includes("COPIA PARA EL TALLER"))
  const cliente = hojas.map((_, i) => i).filter((i) => !taller.includes(i))
  return { doc, runs, hojas, texto, cliente, taller, medidas: doc.getPages().map((p) => [p.getWidth(), p.getHeight()]) }
}

describe("orden A4 de una hoja: aviso de términos cortados", () => {
  const AVISO = "Hay más términos"

  it("avisa solo cuando no entraron todos, y manda al QR si la orden tiene seguimiento", async () => {
    const cortados = await render({ paperSize: "A4", recepcionTerminos: terminos(6) })
    expect(cortados.hojas).toHaveLength(1)
    expect(cortados.texto(0)).toContain(`${AVISO}: leelos completos escaneando el código QR o pedilos en el local.`)

    const sinQr = await render({ paperSize: "A4", recepcionTerminos: terminos(6), publicToken: null })
    expect(sinQr.texto(0)).toContain(`${AVISO}: pedilos completos en el local.`)

    expect((await render({ paperSize: "A4", recepcionTerminos: terminos(2) })).texto(0)).not.toContain(AVISO)
  })

  it("el PDF que se comparte no cambia", async () => {
    const r = await render({ paperSize: "A4", soloCliente: true, recepcionTerminos: terminos(6) })
    expect(r.texto(0)).not.toContain(AVISO)
  })

  it("con todo al tope, el aviso no empuja el talón fuera de la hoja", async () => {
    const r = await render({ ...buildMaxContentOrdenFixture(), paperSize: "A4" })
    expect(r.texto(0)).toContain(AVISO)
    for (const run of r.runs) expect(run.y, run.text).toBeGreaterThanOrEqual(12)
  })
})

/** Letra con la que salió el renglón que contiene `s`. */
const letra = (runs: Array<{ text: string; size: number }>, s: string) => runs.find((r) => r.text.includes(s))?.size

describe("orden A4 en 2 hojas", () => {
  it("una orden común sale en dos A4: primero el cliente, después el taller", async () => {
    const r = await render()
    expect(r.medidas).toEqual([[595, 842], [595, 842]])
    expect(r.cliente).toEqual([0])
    expect(r.taller).toEqual([1])
    expect(r.texto(0)).toContain("COPIA PARA EL CLIENTE")
    expectNoClippingNoOverlap(r.runs, [595, 842])
  })

  it("los términos salen en letra 11 y ningún texto baja del mínimo", async () => {
    const r = await render({ recepcionTerminos: terminos(3) })
    expect(TERMINOS_MAX).toBe(11)
    expect(TERMINOS_MIN).toBe(9)
    expect(r.hojas).toHaveLength(2)
    expect(letra(r.hojas[0], "cabo1x")).toBe(11)
    for (const run of r.runs) expect(run.size, run.text).toBeGreaterThanOrEqual(TEXTO_MIN)
  })

  it("si los términos no entran en 11, bajan la letra sin pasar de 9 antes de sumar una hoja", async () => {
    const r = await render({ recepcionTerminos: terminos(7) })
    expect(r.hojas).toHaveLength(2)
    const size = letra(r.hojas[0], "cabo7x")!
    expect(size).toBeLessThan(11)
    expect(size).toBeGreaterThanOrEqual(9)
    expectNoClippingNoOverlap(r.runs, [595, 842])
  })

  it("si ni en 9 entran, siguen en otra hoja en letra 11, enteros y con la firma al final", async () => {
    const r = await render({ recepcionTerminos: terminos(16) })
    expect(r.cliente).toEqual([0, 1])
    expect(r.taller).toEqual([2])
    const cliente = `${r.texto(0)} ${r.texto(1)}`
    for (let i = 1; i <= 16; i++) expect(cliente).toContain(`cabo${i}x`)
    expect(letra(r.hojas[1], "cabo16x")).toBe(11)
    expect(r.texto(0)).toContain("siguen en la hoja siguiente")
    expect(r.texto(0)).not.toContain(FIRMA)
    const firma = r.hojas[1].find((x) => x.text === FIRMA)!
    const ultimo = r.hojas[1].find((x) => x.text.includes("cabo16x"))!
    expect(firma.y).toBeLessThan(ultimo.y)
    expectNoClippingNoOverlap(r.runs, [595, 842])
  })

  it("sin términos propios usa los de siempre", async () => {
    const r = await render({ recepcionTerminos: null })
    expect(r.texto(0)).toContain("El plazo de retiro es de 30 días.")
    expect(r.texto(0)).toContain(FIRMA)
  })

  it("el código de acceso sale solo en la hoja del taller, sea PIN o patrón", async () => {
    const pin = await render({ codigoAccesoDispositivo: "4821-Zq" })
    expect(pin.texto(0)).not.toContain("4821-Zq")
    expect(pin.texto(0).toLowerCase()).not.toContain("código de acceso")
    expect(pin.texto(1)).toContain("4821-Zq")

    const patron = await render()
    expect(patron.texto(0)).not.toContain("1-2-5-8-9")
    expect(patron.texto(1)).toContain("1-2-5-8-9")
  })

  it("pide imprimir a una sola cara: con doble faz el código quedaría en el dorso de la hoja del cliente", async () => {
    const r = await render()
    const prefs = r.doc.catalog.getViewerPreferences()
    expect(prefs?.getDuplex()).toBe("Simplex")
    expect(r.doc.catalog.has(PDFName.of("ViewerPreferences"))).toBe(true)
  })

  it("la hoja del cliente trae los datos, los montos y el retiro", async () => {
    const t = (await render()).texto(0)
    for (const dato of ["Servicio Técnico Demo", "#1042", "CEL-1042", "10/03/2026", "Juan Pérez", "28.456.789", "Apple iPhone 13", "358400123456789", "Batería: 78%", "Cargador, funda, chip claro", "45.000", "10.000", "35.000", "13/03/2026"]) {
      expect(t, dato).toContain(dato)
    }
  })

  it("la hoja del taller trae lo que necesita el técnico y lugar para anotar", async () => {
    const t = (await render()).texto(1)
    for (const dato of ["#1042", "Juan Pérez", "+54 9 11 2345-6789", "Apple iPhone 13", "L. Ferreyra", "M. Gómez", "13/03/2026", "Cámara trasera funciona", "se reinicia solo", "únicamente por WhatsApp", "NOTAS DEL TALLER"]) {
      expect(t, dato).toContain(dato)
    }
  })

  it("respeta el teléfono oculto al técnico", async () => {
    const r = await render({ cliente: { ...buildOrdenFixture().cliente, telefono: "—" }, telefonoContacto: "" })
    expect(r.runs.map((x) => x.text).join(" ")).not.toContain("2345-6789")
  })

  it("una falla larguísima sale entera y sigue en otra hoja sin pisar nada", async () => {
    const falla = `${Array.from({ length: 40 }, () => LOREM).join(" ")} cabofalla`
    const r = await render({ problemaReportado: falla })
    expect(r.cliente.map(r.texto).join(" ")).toContain("cabofalla")
    expect(r.taller.map(r.texto).join(" ")).toContain("cabofalla")
    expectNoClippingNoOverlap(r.runs, [595, 842])
  })

  it("treinta daños y términos largos: nada se pisa ni se sale", async () => {
    const r = await render({ estadoFisico: DANOS, recepcionTerminos: terminos(8) })
    const cliente = r.cliente.map(r.texto).join(" ")
    expect(cliente).toContain("30. Golpe")
    for (let i = 1; i <= 8; i++) expect(cliente).toContain(`cabo${i}x`)
    // los números sobre el dibujo pueden quedar encima unos de otros: son las marcas del taller
    expectNoClippingNoOverlap(r.runs.filter((x) => !/^\d{1,2}$/.test(x.text)), [595, 842])
  })

  it("parte una palabra más ancha que la hoja y no se cae con nombres absurdos", async () => {
    const url = `https://ejemplo.com/${"x".repeat(400)}`
    const largo = "Nombre Larguísimo ".repeat(30)
    const r = await render({
      problemaReportado: url,
      recepcionTerminos: `1. Ver ${url}`,
      nombreEmpresa: largo,
      cliente: { ...buildOrdenFixture().cliente, nombre: largo },
      presupuesto: 123456789012,
      sena: 23456789012,
    })
    expectNoClippingNoOverlap(r.runs, [595, 842])
  })

  it("una orden mínima, sin montos ni seguimiento, también sale en dos hojas con la firma", async () => {
    const r = await render({
      presupuesto: null, sena: null, fechaPrometida: null, accesorios: null, observaciones: null, checklistItems: null,
      checklistNotas: null, codigoAccesoDispositivo: null, metadataCampos: null, trabajos: null, sucursal: null,
      publicToken: null, tecnicoNombre: null, recibidoPorNombre: null, codigoOrden: null, imei: null,
    })
    expect(r.hojas).toHaveLength(2)
    expect(r.texto(0)).toContain(FIRMA)
    expect(r.texto(0)).not.toContain("Escaneá")
    expectNoClippingNoOverlap(r.runs, [595, 842])
  })

  it("el PDF que se comparte no depende del papel, y la entrega solo cambia los términos por un renglón", async () => {
    const plano = async (o: Record<string, unknown>) => {
      const r = await render(o)
      return { medidas: r.medidas, runs: r.runs.map((x) => [x.text, x.x, x.y, x.size, x.page]) }
    }
    const garantia = { dias: 90, fechaVencimiento: new Date("2026-06-08T15:00:00.000Z"), notas: null }
    const cobros = [{ fecha: FIXED, metodo: "EFECTIVO", referencia: null, monto: 10000 }]
    const timeline = [{ estado: "RECIBIDO", fecha: FIXED }]
    const datos = { garantia, cobros, timeline }
    for (const o of [{ soloCliente: true }, { soloCliente: true, estado: "ENTREGADO", fechaEntrega: FIXED }]) {
      expect(await plano({ ...datos, ...o })).toEqual(await plano({ ...datos, ...o, paperSize: "A4" }))
    }

    const entregada = { ...datos, estado: "ENTREGADO", fechaEntrega: FIXED }
    const textos = async (paperSize: string) => (await render({ ...entregada, paperSize })).runs.map((x) => x.text)
    const [dosHojas, unaHoja] = [await textos("A4X2"), await textos("A4")]
    expect(dosHojas.filter((x) => !unaHoja.includes(x))).toEqual(["Términos y condiciones completos: escaneá el código QR."])
    expect(unaHoja.filter((x) => !dosHojas.includes(x))).toHaveLength(4)
  })
})
