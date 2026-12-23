import { describe, it, expect } from "vitest"
import { RUBROS } from "@/lib/rubros"
import { ejemplosEquipo } from "@/lib/rubros/ejemplos-equipo"

describe("ejemplosEquipo", () => {
  it("un taller mecánico no ve ejemplos de celulares, elija o no el tipo", () => {
    for (const tipo of [null, "", "AUTO", "CAMIONETA", "UTILITARIO", "TIPO_PROPIO"]) {
      const { marca, modelo } = ejemplosEquipo(tipo, "automotor")
      expect(`${marca} ${modelo}`).not.toMatch(/Apple|Samsung|iPhone|Dell/)
    }
    expect(ejemplosEquipo(null, "automotor").marca).toBe("Ej: Ford, Volkswagen")
  })

  it("el tipo elegido manda sobre el rubro", () => {
    expect(ejemplosEquipo("COMPUTADORA", "electronica").marca).toBe("Ej: Dell, HP")
  })

  it("sin tipo ni rubro conocidos usa un texto neutro", () => {
    expect(ejemplosEquipo(undefined, null)).toEqual({ marca: "Marca del equipo", modelo: "Modelo del equipo" })
    expect(ejemplosEquipo("EQUIPO", "generico").marca).toBe("Marca del equipo")
  })

  it("todo tipo de un rubro específico tiene ejemplo", () => {
    for (const r of RUBROS.filter((r) => r.id !== "generico")) {
      for (const t of r.tipos) expect(ejemplosEquipo(t.codigo, r.id).marca, t.codigo).not.toBe("Marca del equipo")
    }
  })
})
