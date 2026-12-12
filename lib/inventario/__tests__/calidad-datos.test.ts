import { describe, expect, it } from "vitest"
import {
  agruparCategorias,
  claveCategoriaInventario,
  formatearPorcentaje,
  gananciaSobreCosto,
  gruposRepetidos,
  motivoCostoPorRevisar,
} from "../calidad-datos"

describe("motivoCostoPorRevisar", () => {
  it("marca el costo en cero o vacío", () => {
    expect(motivoCostoPorRevisar(0, 5000)).toBe("sin-costo")
    expect(motivoCostoPorRevisar(0, 0)).toBe("sin-costo")
  })

  it("marca el costo de relleno (venta más de 20 veces el costo)", () => {
    expect(motivoCostoPorRevisar(100, 72600)).toBe("sospechoso")
    expect(motivoCostoPorRevisar(100, 2001)).toBe("sospechoso")
  })

  it("acepta recargos reales", () => {
    expect(motivoCostoPorRevisar(1500, 5000)).toBeNull()
    expect(motivoCostoPorRevisar(100, 2000)).toBeNull()
  })

  it("no opina cuando el rol no ve costos", () => {
    expect(motivoCostoPorRevisar(null, 5000)).toBeNull()
  })
})

describe("gananciaSobreCosto", () => {
  it("calcula el recargo sobre el costo", () => {
    expect(gananciaSobreCosto(1500, 5000)).toBe(233)
    expect(gananciaSobreCosto(100, 100)).toBe(0)
    expect(gananciaSobreCosto(100, 80)).toBe(-20)
  })

  it("sin costo no hay porcentaje", () => {
    expect(gananciaSobreCosto(0, 5000)).toBeNull()
    expect(gananciaSobreCosto(null, 5000)).toBeNull()
  })

  it("formatea con separador de miles", () => {
    expect(formatearPorcentaje(72500)).toBe("72.500%")
  })
})

describe("claveCategoriaInventario", () => {
  it("junta singular, plural, mayúsculas, tildes y espacios", () => {
    const clave = claveCategoriaInventario("Pantallas")
    expect(claveCategoriaInventario("pantalla ")).toBe(clave)
    expect(claveCategoriaInventario("PANTALLA")).toBe(clave)
    expect(claveCategoriaInventario("Baterías")).toBe(claveCategoriaInventario("bateria"))
    expect(claveCategoriaInventario("Procesadores")).toBe(claveCategoriaInventario("Procesador"))
    expect(claveCategoriaInventario("Cables")).toBe(claveCategoriaInventario("Cable"))
    expect(claveCategoriaInventario("Flexes")).toBe(claveCategoriaInventario("Flex"))
    expect(claveCategoriaInventario("Placas  madre")).toBe(claveCategoriaInventario("Placa madre"))
  })

  it("no junta categorías distintas", () => {
    expect(claveCategoriaInventario("Pantallas")).not.toBe(claveCategoriaInventario("Parlantes"))
    expect(claveCategoriaInventario("Gas")).not.toBe(claveCategoriaInventario("Ga"))
  })
})

describe("agruparCategorias", () => {
  const grupos = agruparCategorias([
    { nombre: "Pantallas", cantidad: 186 },
    { nombre: "otros", cantidad: 86 },
    { nombre: "Accesorios", cantidad: 3 },
    { nombre: "Pantalla", cantidad: 1 },
    { nombre: "Otros", cantidad: 86 },
    { nombre: "  ", cantidad: 4 },
  ])

  it("agrupa y usa la escritura más usada como etiqueta", () => {
    expect(grupos.map((g) => g.etiqueta)).toEqual(["Accesorios", "Otros", "Pantallas"])
    const pantallas = grupos.find((g) => g.etiqueta === "Pantallas")!
    expect(pantallas.total).toBe(187)
    expect(pantallas.variantes.map((v) => v.nombre)).toEqual(["Pantallas", "Pantalla"])
  })

  it("ante un empate prefiere la escritura con mayúscula", () => {
    const otros = grupos.find((g) => g.clave === claveCategoriaInventario("otros"))!
    expect(otros.etiqueta).toBe("Otros")
  })

  it("devuelve solo los repetidos para unificar", () => {
    expect(gruposRepetidos(grupos).map((g) => g.etiqueta)).toEqual(["Otros", "Pantallas"])
  })
})
