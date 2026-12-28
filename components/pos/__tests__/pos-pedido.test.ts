import { describe, it, expect } from "vitest"
import { lineasPedidoACarrito, type LineaPedido } from "../pos-pedido"
import { buildVentaPayload } from "../pos-payload"
import { computeVentaTotals } from "../pos-types"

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

describe("descuentos de la línea", () => {
  const conUSD = { config: { habilitada: true, monedaExtranjera: "USD", monedaLocal: "ARS" }, tipoCambio: { disponible: true, valor: 1500 }, tc: 1500, unidad: 0 } as any

  it("pasan al carrito y el total es el del pedido", () => {
    const { items } = lineasPedidoACarrito(
      [
        linea({ cantidad: 1, precioUnitario: 1000, descuento: { tipo: "PORCENTAJE", valor: 15 } }),
        linea({ cantidad: 1, precioUnitario: 1000, descuento: { tipo: "MONTO", valor: 200 } }),
        linea({ cantidad: 1, precioUnitario: 1000, descuento: null }),
      ],
      sinDivisa,
      0,
    )
    expect(items[0]).toMatchObject({ tipoDescuento: "PORCENTAJE", porcentajeDescuento: 15, descuento: 0 })
    expect(items[1]).toMatchObject({ tipoDescuento: "MONTO", descuento: 200, porcentajeDescuento: 0 })
    expect(items[2].tipoDescuento).toBeUndefined()
    // 850 + 800 + 1000, menos un cupón de $150
    expect(computeVentaTotals(items, { tipo: "MONTO", valor: 150 }).total).toBe(2500)
  })

  it("si la línea se recalcula en divisa, conserva el porcentaje y no avisa por él", () => {
    const { items, avisos } = lineasPedidoACarrito(
      [linea({ precioUnitario: 15000, moneda: "USD", precioListaDivisa: 10, descuento: { tipo: "PORCENTAJE", valor: 10 } })],
      conUSD,
      0,
    )
    expect(items[0]).toMatchObject({ moneda: "USD", precioUnitario: 15000, tipoDescuento: "PORCENTAJE", porcentajeDescuento: 10 })
    expect(avisos).toEqual([])
  })

  it("si la línea se recalcula en divisa, el monto fijo no se traslada y se avisa", () => {
    const { items, avisos } = lineasPedidoACarrito(
      [linea({ precioUnitario: 15000, moneda: "USD", precioListaDivisa: 10, descuento: { tipo: "MONTO", valor: 500 } })],
      conUSD,
      0,
    )
    expect(items[0].descuento ?? 0).toBe(0)
    expect(avisos).toEqual([expect.stringMatching(/Funda roja: el pedido tenía un descuento de monto fijo/)])
  })
})

describe("tasa de IVA de la línea", () => {
  it("la línea del pedido lleva la tasa del producto, o null si no la trae", () => {
    const { items } = lineasPedidoACarrito([linea({ ivaTasa: 10.5 }), linea({ inventarioId: "inv2" }), linea({ ivaTasa: 0 })], sinDivisa, 0)
    expect(items.map((i) => i.ivaTasa)).toEqual([10.5, null, 0])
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
