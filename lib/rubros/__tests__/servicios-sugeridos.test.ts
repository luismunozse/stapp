import { describe, it, expect } from "vitest"
import { RUBRO_IDS } from "../index"
import { serviciosSugeridos, RUBROS_CON_SUGERIDOS } from "../servicios-sugeridos"
import { normalizarTexto } from "@/lib/servicios/filtrar-servicios"

describe("serviciosSugeridos", () => {
  it("hay sugeridos para cada rubro registrado", () => {
    expect([...RUBROS_CON_SUGERIDOS].sort()).toEqual([...RUBRO_IDS].sort())
  })

  it("un rubro desconocido o vacío usa los genéricos", () => {
    expect(serviciosSugeridos("no-existe")).toEqual(serviciosSugeridos("generico"))
    expect(serviciosSugeridos(null)).toEqual(serviciosSugeridos("generico"))
  })

  it.each(RUBRO_IDS)("%s: nombres únicos y que entran en el límite de la API", (rubro) => {
    const lista = serviciosSugeridos(rubro)
    const nombres = lista.map((x) => normalizarTexto(x.nombre))
    expect(new Set(nombres).size).toBe(nombres.length)
    for (const x of lista) {
      expect(x.nombre.length).toBeLessThanOrEqual(120)
      expect(x.categoria.length).toBeLessThanOrEqual(80)
      if (x.duracionEstimadaMin !== null) expect(x.duracionEstimadaMin).toBeGreaterThan(0)
    }
  })
})
