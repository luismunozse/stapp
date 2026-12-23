import { describe, it, expect } from "vitest"
import { resolveTipoDispositivo } from "@/lib/csv-validator"
import { generateCSVTemplate } from "@/lib/csv-parser"
import { RUBROS } from "@/lib/rubros"

const tiposDe = (id: string) => RUBROS.find((r) => r.id === id)!.tipos.map(({ codigo, nombre }) => ({ codigo, nombre }))

describe("tipo de la planilla → tipo del negocio", () => {
  const autos = tiposDe("automotor")
  it.each([
    ["AUTO", "AUTO"], ["autos", "AUTO"], ["Camionetas", "CAMIONETA"], ["camioneta / suv", "CAMIONETA"],
    ["  utilitario ", "UTILITARIO"], ["Celular", "TODOS"], ["notebook", "TODOS"], ["", "TODOS"], ["cualquier cosa", "TODOS"],
  ])("automotor: %j → %s", (raw, esperado) => {
    expect(resolveTipoDispositivo(raw, autos)).toBe(esperado)
  })

  it("todos los tipos de todos los rubros se reconocen por código y por nombre", () => {
    for (const r of RUBROS) {
      const tipos = tiposDe(r.id)
      for (const t of tipos) {
        expect(resolveTipoDispositivo(t.codigo.toLowerCase(), tipos), t.codigo).toBe(t.codigo)
        expect(resolveTipoDispositivo(t.nombre.toUpperCase(), tipos), t.nombre).toBe(t.codigo)
      }
    }
  })

  it("electrónica conserva los nombres sueltos", () => {
    const tipos = tiposDe("electronica")
    expect(resolveTipoDispositivo("iPhone", tipos)).toBe("CELULAR")
    expect(resolveTipoDispositivo("celulares", tipos)).toBe("CELULAR")
    expect(resolveTipoDispositivo("Laptop", tipos)).toBe("COMPUTADORA")
  })

  it("sin la lista del negocio se comporta como antes", () => {
    expect(resolveTipoDispositivo("celular")).toBe("CELULAR")
    expect(resolveTipoDispositivo("auto")).toBe("TODOS")
    expect(resolveTipoDispositivo(null)).toBe("TODOS")
  })
})

describe("plantilla de ejemplo", () => {
  it("electrónica queda igual", () => {
    expect(generateCSVTemplate("INVENTARIO", { rubro: "electronica" })).toContain("Pantalla iPhone 12")
  })
  it.each(RUBROS.filter((r) => r.id !== "electronica").map((r) => r.id))("%s no trae ejemplos de celulares", (rubro) => {
    for (const entidad of ["INVENTARIO", "SERVICIOS"] as const) {
      expect(generateCSVTemplate(entidad, { rubro })).not.toMatch(/iphone|celular|pantalla/i)
    }
  })
  it("usa el tipo y la categoría del negocio", () => {
    expect(generateCSVTemplate("INVENTARIO", { rubro: "automotor", tipo: "AUTO", categoria: "Filtros" })).toMatch(/Filtros,AUTO,/)
  })
})
