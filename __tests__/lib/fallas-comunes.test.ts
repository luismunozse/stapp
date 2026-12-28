import { describe, it, expect } from "vitest"
import { contarFallas, MAX_FALLAS } from "@/lib/reportes/fallas-comunes"

const orden = (tipo_dispositivo: string, problema_reportado: string, diagnostico: string | null = null) => ({
  tipo_dispositivo, problema_reportado, diagnostico,
})
const nombres = (...args: Parameters<typeof contarFallas>) => contarFallas(...args).map((f) => f.falla)

describe("contarFallas", () => {
  it("electrónica sigue agrupando con sus patrones", () => {
    expect(
      contarFallas([orden("CELULAR", "pantalla estrellada"), orden("CELULAR", "Pantalla rota"), orden("CELULAR", "no prende")], [])
    ).toEqual([{ falla: "Pantalla rota", cantidad: 2 }, { falla: "No enciende", cantidad: 1 }])
  })

  it("un auto se lee con las fallas de un auto", () => {
    expect(nombres([orden("AUTO", "RUIDO EN FRENOS\nservicio de mantenimiento")], [])).toEqual([
      "Frenos hacen ruido", "Service de mantenimiento",
    ])
    // Con los patrones de electrónica esto era "Mojado / Humedad" y "No carga".
    expect(nombres([orden("AUTO", "Pierde líquido refrigerante")], [])).toEqual(["Pierde refrigerante"])
    expect(nombres([orden("AUTO", "no carga la bateria")], [])).toEqual(["No carga la batería"])
  })

  it("reconoce pérdidas, tildes, mayúsculas y plurales", () => {
    expect(nombres([orden("AUTO", "PERDIDAS DE ACEITE")], [])).toEqual(["Pierde aceite"])
  })

  it("'No enciende' se reconoce en cualquier rubro", () => {
    expect(nombres([orden("AUTO", "NO ENCIENDE")], [])).toEqual(["No enciende"])
  })

  it("no confunde lo negado: 'arranca bien, no frena' no es 'No arranca'", () => {
    expect(nombres([orden("AUTO", "arranca bien, no frena")], [])).toEqual([])
  })

  it("no junta palabras de frases distintas", () => {
    expect(nombres([orden("AUTO", "Pierde potencia. Cambiar aceite")], [])).toEqual([])
  })

  it("usa las fallas que cargó el negocio, con sus alternativas y aclaraciones", () => {
    const tipos = [{ codigo: "MOLDE", config: { problemasComunes: ["Cadena floja o gastada", "No corta (parejo)", "Motor / cuchilla trabada"] } }]
    expect(nombres([orden("MOLDE", "cadena gastada")], tipos)).toEqual(["Cadena floja o gastada"])
    expect(nombres([orden("MOLDE", "no corta")], tipos)).toEqual(["No corta (parejo)"])
  })

  it("una falla cuenta una vez por orden y se muestran las más repetidas", () => {
    expect(contarFallas([orden("AUTO", "No arranca. No arranca", "no arranca")], [])).toEqual([{ falla: "No arranca", cantidad: 1 }])
    const muchas = Array.from({ length: 30 }, (_, i) => `Falla${i}x`)
    const tipos = [{ codigo: "X", config: { problemasComunes: muchas } }]
    expect(contarFallas(muchas.map((m) => orden("X", m)), tipos)).toHaveLength(MAX_FALLAS)
  })

  it("tolera órdenes sin texto ni tipo", () => {
    expect(contarFallas([{ problema_reportado: null, diagnostico: null, tipo_dispositivo: null }], [])).toEqual([])
  })
})
