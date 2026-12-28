import { describe, it, expect } from "vitest"
import { RUBROS } from "@/lib/rubros"
import { ejemplosTextos } from "@/lib/rubros/ejemplos-textos"

const CELULARES = /iPhone|Samsung|pantalla|celular|chip/i

describe("ejemplosTextos", () => {
  it("solo electrónica ve ejemplos de celulares", () => {
    for (const r of RUBROS.filter((r) => r.id !== "electronica")) {
      expect(JSON.stringify(ejemplosTextos(r.id)), r.id).not.toMatch(CELULARES)
    }
    expect(ejemplosTextos("electronica").producto).toBe("Ej: Batería iPhone 12")
  })

  it("todo rubro específico tiene los suyos; el resto, textos neutros", () => {
    const neutro = ejemplosTextos(null)
    for (const r of RUBROS.filter((r) => r.id !== "generico")) expect(ejemplosTextos(r.id), r.id).not.toEqual(neutro)
    expect(ejemplosTextos("generico")).toEqual(neutro)
  })
})
