import { describe, expect, it } from "vitest"
import { motivoAjustePrecios, quedanBajoCosto } from "../ajuste-precios"

describe("motivoAjustePrecios", () => {
  it("describe el ajuste para el historial", () => {
    expect(motivoAjustePrecios("precioVenta", 10, 100)).toBe("Ajuste masivo de venta +10%, redondeado a 100")
    expect(motivoAjustePrecios("precioCompra", -5.5, 0)).toBe("Ajuste masivo de costo -5,5%")
    expect(motivoAjustePrecios("precioVenta", 15, 1000)).toBe("Ajuste masivo de venta +15%, redondeado a 1.000")
  })
})

describe("quedanBajoCosto", () => {
  const items = [
    { id: "a", precioVenta: 1000, precioCompra: 900 },
    { id: "b", precioVenta: 1000, precioCompra: 0 },
    { id: "c", precioVenta: 1000, precioCompra: null },
    { id: "d", precioVenta: 1000, precioCompra: 500 },
  ]

  it("cuenta las ventas que bajan del costo", () => {
    const nuevos = new Map([["a", 800], ["b", 1], ["c", 1], ["d", 600]])
    expect(quedanBajoCosto(items, "precioVenta", nuevos)).toBe(1)
  })

  it("cuenta los costos que superan la venta", () => {
    const nuevos = new Map([["a", 1100], ["d", 990]])
    expect(quedanBajoCosto(items, "precioCompra", nuevos)).toBe(1)
  })
})
