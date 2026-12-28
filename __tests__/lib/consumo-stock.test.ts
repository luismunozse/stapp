import { describe, it, expect } from "vitest"
import { detallePresupuestoSinCargar, detalleRepuestosSinDescontar, repuestosSinDescontar } from "@/lib/ordenes/consumo-stock"

describe("resultado de consumir_reservas_orden (431)", () => {
  it("sin itemsPendientes (RPC anterior a la 431 o todo descontado) no hay detalle", () => {
    expect(detalleRepuestosSinDescontar({ success: true, itemsConsumidos: 2 })).toBeNull()
    expect(detalleRepuestosSinDescontar({ success: true, itemsPendientes: [] })).toBeNull()
    expect(detalleRepuestosSinDescontar(null)).toBeNull()
    expect(repuestosSinDescontar("raro")).toEqual([])
  })

  it("describe el faltante de stock con lo usado y lo que hay", () => {
    expect(
      detalleRepuestosSinDescontar({
        success: true,
        itemsPendientes: [
          { nombre: "Pantalla", cantidad: 2, stock: 1, motivo: "STOCK_INSUFICIENTE" },
          { nombre: "Flex", cantidad: 1, motivo: "ERROR", detalle: "boom" },
        ],
      })
    ).toBe("Pantalla (se usaron 2, hay 1 en stock), Flex (x1)")
  })

  it("un repuesto sin nombre no deja el texto vacío", () => {
    expect(detalleRepuestosSinDescontar({ itemsPendientes: [{ nombre: null }] })).toBe("repuesto sin nombre")
  })
})

describe("repuestos del presupuesto que no se cargaron en la orden (463)", () => {
  it("los nombra con su cantidad", () => {
    expect(detallePresupuestoSinCargar({ presupuestoSinCargar: [{ nombre: "Batería", cantidad: 1 }, { nombre: "Flex", cantidad: 2 }] })).toBe(
      "Batería (x1), Flex (x2)"
    )
  })

  it("sin ninguno, o con la RPC anterior a la 463, no hay detalle", () => {
    expect(detallePresupuestoSinCargar({ success: true, presupuestoSinCargar: [] })).toBeNull()
    expect(detallePresupuestoSinCargar({ success: true })).toBeNull()
    expect(detallePresupuestoSinCargar(null)).toBeNull()
  })
})
