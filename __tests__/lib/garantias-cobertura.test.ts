import { describe, it, expect } from "vitest"
import { avisosCobertura, normalizarExclusiones, textoCobertura } from "@/lib/garantias/cobertura"

describe("normalizarExclusiones", () => {
  it("acepta vacío y null", () => {
    expect(normalizarExclusiones(null)).toEqual({ ok: true, valor: [] })
    expect(normalizarExclusiones(undefined)).toEqual({ ok: true, valor: [] })
    expect(normalizarExclusiones([])).toEqual({ ok: true, valor: [] })
  })

  it("deduplica y ordena por catálogo", () => {
    expect(normalizarExclusiones(["HUMEDAD", "GOLPE", "HUMEDAD"])).toEqual({ ok: true, valor: ["GOLPE", "HUMEDAD"] })
  })

  it("rechaza un código desconocido", () => {
    expect(normalizarExclusiones(["AGUA"])).toEqual({ ok: false, error: "Hay una exclusión de garantía que no existe" })
    expect(normalizarExclusiones("GOLPE").ok).toBe(false)
  })
})

describe("avisosCobertura", () => {
  it("mal uso y falla nueva avisan con cualquier alcance", () => {
    for (const alcance of [null, "REPUESTO", "MANO_OBRA", "AMBOS"] as const) {
      expect(avisosCobertura({ causa: "MAL_USO", alcance })).toEqual([
        { texto: "La causa indicada es mal uso", tono: "advertencia" },
      ])
      expect(avisosCobertura({ causa: "FALLA_NUEVA", alcance })).toEqual([
        { texto: "Es una falla nueva, distinta de la reparada", tono: "advertencia" },
      ])
    }
  })

  it("falla del repuesto con solo mano de obra", () => {
    expect(avisosCobertura({ causa: "FALLA_REPUESTO", alcance: "MANO_OBRA" })).toEqual([
      { texto: "La garantía cubre solo mano de obra", tono: "advertencia" },
    ])
    expect(avisosCobertura({ causa: "FALLA_REPUESTO", alcance: "AMBOS" })).toEqual([])
  })

  it("misma falla con solo repuesto es informativo", () => {
    expect(avisosCobertura({ causa: "MISMA_FALLA", alcance: "REPUESTO" })).toEqual([
      { texto: "La garantía cubre solo el repuesto", tono: "info" },
    ])
    expect(avisosCobertura({ causa: "MISMA_FALLA", alcance: "AMBOS" })).toEqual([])
  })

  it("sin causa (reclamo viejo) no avisa", () => {
    expect(avisosCobertura({ causa: null, alcance: "MANO_OBRA" })).toEqual([])
  })
})

describe("textoCobertura", () => {
  it("sin datos es null", () => {
    expect(textoCobertura({ alcance: null, exclusiones: [] })).toBeNull()
  })

  it("arma las dos líneas", () => {
    expect(textoCobertura({ alcance: "AMBOS", exclusiones: ["GOLPE", "HUMEDAD"] })).toBe(
      "Cubre: Repuesto y mano de obra.\nNo cubre: Golpes o caídas, Humedad o líquidos."
    )
  })

  it("ignora códigos desconocidos y acepta solo exclusiones", () => {
    expect(textoCobertura({ alcance: null, exclusiones: ["XX", "HUMEDAD"] })).toBe("No cubre: Humedad o líquidos.")
  })
})
