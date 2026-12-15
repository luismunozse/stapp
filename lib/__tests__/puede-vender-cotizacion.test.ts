import { describe, it, expect } from "vitest"
import { puedeVenderCotizacion } from "@/lib/cotizaciones/puede-vender"

describe("puedeVenderCotizacion", () => {
  const pedido = { estado: "ENVIADA", tipo: "VENTA", origen: "CATALOGO_PUBLICO", ventaId: null }

  it("un pedido del catálogo enviado se puede vender directo", () => {
    expect(puedeVenderCotizacion(pedido, true)).toBe(true)
  })

  it("una cotización enviada que no viene del catálogo necesita aprobarse antes", () => {
    expect(puedeVenderCotizacion({ ...pedido, origen: null }, true)).toBe(false)
  })

  it("una aceptada se puede vender venga de donde venga", () => {
    expect(puedeVenderCotizacion({ ...pedido, estado: "ACEPTADA", origen: null }, true)).toBe(true)
  })

  it("no si ya tiene venta, es presupuesto, está rechazada o el rol no cobra", () => {
    expect(puedeVenderCotizacion({ ...pedido, ventaId: "v1" }, true)).toBe(false)
    expect(puedeVenderCotizacion({ ...pedido, tipo: "PRESUPUESTO" }, true)).toBe(false)
    expect(puedeVenderCotizacion({ ...pedido, estado: "RECHAZADA" }, true)).toBe(false)
    expect(puedeVenderCotizacion(pedido, false)).toBe(false)
  })
})
