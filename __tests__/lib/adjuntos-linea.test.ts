import { describe, it, expect } from "vitest"
import { adjuntosDeLinea } from "@/lib/cotizaciones/adjuntos-linea"

describe("adjuntosDeLinea", () => {
  it("acepta un array (TEXT[] o JSONB ya parseado)", () => {
    expect(adjuntosDeLinea(["https://a.test/1.jpg"])).toEqual(["https://a.test/1.jpg"])
  })
  it("acepta JSON en texto", () => {
    expect(adjuntosDeLinea('["https://a.test/1.jpg"]')).toEqual(["https://a.test/1.jpg"])
  })
  it("descarta lo que no es una URL http(s)", () => {
    expect(adjuntosDeLinea(["javascript:alert(1)", 3, null, "http://a.test/x.png"])).toEqual(["http://a.test/x.png"])
  })
  it("vacío ante null, basura o JSON roto", () => {
    expect(adjuntosDeLinea(null)).toEqual([])
    expect(adjuntosDeLinea({})).toEqual([])
    expect(adjuntosDeLinea("[roto")).toEqual([])
  })
})
