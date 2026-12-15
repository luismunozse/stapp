import { describe, it, expect } from "vitest"
import { productosQueCoinciden } from "@/lib/ventas/productos-que-coinciden"

describe("productosQueCoinciden", () => {
  const items = [{ descripcion: "Módulo A13 5G genérico" }, { descripcion: "MicroSD 32 GB Kingston" }, { descripcion: "Funda" }]

  it("sin distinguir mayúsculas ni tildes", () => {
    expect(productosQueCoinciden(items, "modulo")).toEqual(["Módulo A13 5G genérico"])
    expect(productosQueCoinciden(items, "MICROSD")).toEqual(["MicroSD 32 GB Kingston"])
  })

  it("una búsqueda de menos de dos letras no marca nada", () => {
    expect(productosQueCoinciden(items, "a")).toEqual([])
  })
})
