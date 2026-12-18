import { describe, it, expect } from "vitest"
import { bloqueoSinPrecio, lineasPedidoACarrito, type LineaPedido } from "../pos-pedido"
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

describe("aviso cuando no alcanza en la sucursal", () => {
  it("dice cuánto hay y dónde está el resto, y carga la línea igual", () => {
    const { items, avisos } = lineasPedidoACarrito(
      [linea({ stockDisponible: 0, stockEnOtrosDepositos: [{ deposito: "Depósito Sucursal 2", disponible: 2 }] })],
      sinDivisa,
      0,
    )
    expect(items).toHaveLength(1)
    expect(avisos).toEqual([
      "Funda roja: el pedido es de 2 y en esta sucursal hay 0. Hay stock en Depósito Sucursal 2 (2): transferilo o cobrá desde esa sucursal.",
    ])
  })

  it("sin stock en ningún lado, solo dice cuánto hay", () => {
    const { avisos } = lineasPedidoACarrito([linea({ stockDisponible: 1 })], sinDivisa, 0)
    expect(avisos).toEqual(["Funda roja: el pedido es de 2 y en esta sucursal hay 1."])
  })

  it("las líneas libres no avisan", () => {
    const { avisos } = lineasPedidoACarrito([linea({ inventarioId: null, stockDisponible: 0 })], sinDivisa, 0)
    expect(avisos).toEqual([])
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

describe("productos publicados sin precio", () => {
  it("la línea entra al carrito en 0 y avisa que hay que cargar el precio", () => {
    const { items, avisos } = lineasPedidoACarrito([linea({ nombre: "Módulo iPhone 16", precioUnitario: 0, cantidad: 1 })], sinDivisa, 0)
    expect(items).toHaveLength(1)
    expect(items[0].precioUnitario).toBe(0)
    expect(avisos).toEqual([
      "Módulo iPhone 16: está publicado sin precio. Tocá el producto en el carrito y cargale el precio antes de cobrar.",
    ])
  })

  it("no deja cobrar mientras alguna línea siga sin precio", () => {
    expect(bloqueoSinPrecio([{ nombre: "Funda", precioUnitario: 750 }])).toBeUndefined()
    expect(bloqueoSinPrecio([{ nombre: "Funda", precioUnitario: 750 }, { nombre: "Módulo", precioUnitario: 0 }])).toBe(
      "Falta el precio de Módulo. Tocá el producto en el carrito y cargalo.",
    )
  })
})
