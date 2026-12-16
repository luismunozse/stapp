import { describe, it, expect } from "vitest"
import { lineasPedidoACarrito, type LineaPedido } from "../pos-pedido"
import { buildVentaPayload } from "../pos-payload"

const linea = (over: Partial<LineaPedido> = {}): LineaPedido => ({
  inventarioId: "inv1",
  codigo: "FUN1",
  nombre: "Funda roja",
  cantidad: 2,
  precioUnitario: 750,
  stockDisponible: 4,
  trackeaSeries: false,
  diasGarantiaDefault: null,
  moneda: null,
  precioListaDivisa: null,
  ...over,
})

const sinDivisa = { config: null, tipoCambio: null, tc: null, unidad: 0 } as any

describe("lineasPedidoACarrito", () => {
  it("arma el carrito al precio del pedido, con la garantía de la org si el producto no tiene", () => {
    const { items, avisos } = lineasPedidoACarrito([linea(), linea({ inventarioId: null, codigo: "", nombre: "Envío", cantidad: 1, precioUnitario: 500 })], sinDivisa, 90)
    expect(avisos).toEqual([])
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({ inventarioId: "inv1", nombre: "Funda roja", cantidad: 2, precioUnitario: 750, stockDisponible: 4, diasGarantia: 90, serieIds: [] })
    expect(items[1]).toMatchObject({ inventarioId: null, nombre: "Envío", precioUnitario: 500, diasGarantia: 0 })
    expect(items[0].lineId).not.toBe(items[1].lineId)
  })

  it("una línea en divisa sin moneda habilitada queda afuera con aviso", () => {
    const { items, avisos } = lineasPedidoACarrito([linea({ moneda: "USD", precioListaDivisa: 10 })], sinDivisa, 0)
    expect(items).toHaveLength(0)
    expect(avisos[0]).toMatch(/USD/)
  })
})

describe("buildVentaPayload con pedido", () => {
  const base = {
    items: lineasPedidoACarrito([linea()], sinDivisa, 0).items,
    cliente: { id: "cl1", nombre: "Ana", telefono: "" },
    pagosLines: [{ id: "p1", metodo: "EFECTIVO", monto: 1500 }] as any,
    pagoParcial: false,
    observaciones: "",
    idempotencyKey: "k1",
  }

  it("manda cotizacionId cuando hay pedido y no lo manda si no", () => {
    expect(buildVentaPayload({ ...base, cotizacionId: "cot-1" }).cotizacionId).toBe("cot-1")
    expect("cotizacionId" in buildVentaPayload(base)).toBe(false)
  })
})
