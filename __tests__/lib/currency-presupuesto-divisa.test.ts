import { describe, it, expect } from "vitest"
import type { ConfigMoneda } from "@/lib/currency/config-moneda"
import {
  camposDivisa,
  cotizacionDePresupuesto,
  monedaDelPresupuestoOrigen,
  precioLocalDeLinea,
  puedeRecotizar,
  resolverLineasPresupuesto,
  totalPresupuesto,
  type FilaGuardada,
  type LineaPedidaPresupuesto,
} from "@/lib/currency/presupuesto-divisa"

const config = (extra: object = {}) =>
  ({ habilitada: true, monedaExtranjera: "USD", monedaLocal: "ARS", redondeoConversion: 0, fuente: "BLUE", ...extra }) as unknown as ConfigMoneda
const COT = { tipoCambio: 1700, fuente: "BLUE", en: null }
const inventario = new Map([
  ["usd", { nombre: "Pantalla", moneda: "USD" as const, precioCompra: 6 }],
  ["eur", { nombre: "Módulo", moneda: "EUR" as const, precioCompra: 6 }],
  ["loc", { nombre: "Cable", moneda: null, precioCompra: 500 }],
])
const servicios = new Map([["srv", { nombre: "Soporte", moneda: "USD" as const }]])

const resolver = (
  lineas: LineaPedidaPresupuesto[],
  guardadas?: Array<FilaGuardada | undefined>,
  extra: Partial<Parameters<typeof resolverLineasPresupuesto>[0]> = {}
) => resolverLineasPresupuesto({ lineas, guardadas, inventario, servicios, config: config(), cotizacion: COT, ...extra })

const linea = (extra: Partial<LineaPedidaPresupuesto> = {}): LineaPedidaPresupuesto => ({ descripcion: "L", ...extra })
const filaUsd: FilaGuardada = {
  inventario_id: "usd", servicio_id: null, precio_unitario: "17000.00", costo_unitario: "10200.00",
  moneda_origen: "USD", precio_origen: "10.00", tipo_cambio: "1700.000000",
}

describe("resolverLineasPresupuesto: líneas nuevas", () => {
  it("producto en divisa: convierte precio y costo con la misma cotización", () => {
    expect(resolver([linea({ inventarioId: "usd", precioOrigen: 10 })])).toEqual({
      ok: true,
      lineas: [{ moneda: "USD", precioOrigen: 10, precioLocal: 17000, costoLocal: 10200 }],
    })
  })
  it("servicio y línea manual en divisa: sin costo propio", () => {
    const r = resolver([linea({ servicioId: "srv", precioOrigen: 20 }), linea({ moneda: "USD", precioOrigen: 5 })])
    expect(r).toMatchObject({ ok: true, lineas: [{ precioLocal: 34000, costoLocal: undefined }, { precioLocal: 8500, costoLocal: undefined }] })
  })
  it("redondea con la unidad de la organización", () => {
    const r = resolver([linea({ moneda: "USD", precioOrigen: 1.01 })], undefined, { config: config({ redondeoConversion: 100 }) })
    expect(r).toMatchObject({ lineas: [{ precioLocal: 1700 }] })
  })
  it("manda la moneda del catálogo: un producto local no entra en divisa aunque el pedido lo diga", () => {
    expect(resolver([linea({ inventarioId: "loc", moneda: "USD", precioOrigen: 10 })])).toEqual({ ok: true, lineas: [null] })
  })
  it("producto en divisa sin precio de origen: se rechaza, no se adivina", () => {
    expect(resolver([linea({ inventarioId: "usd" })])).toMatchObject({ ok: false, status: 409, code: "PRECIO_ORIGEN" })
  })
  it.each([
    ["DESHABILITADA", { config: config({ habilitada: false }) }, "usd"],
    ["OTRA_DIVISA", {}, "eur"],
    ["SIN_COTIZACION", { cotizacion: null }, "usd"],
  ] as const)("%s", (motivo, extra, id) => {
    expect(resolver([linea({ inventarioId: id, precioOrigen: 10 })], undefined, extra)).toMatchObject({
      ok: false, status: 409, code: "ITEM_EN_DIVISA", motivo,
    })
  })
  it("sin cotización, un presupuesto con solo líneas locales pasa", () => {
    expect(resolver([linea({ inventarioId: "loc" }), linea()], undefined, { cotizacion: null })).toEqual({ ok: true, lineas: [null, null] })
  })
  it("un importe convertido que queda en 0 se rechaza con 400", () => {
    const r = resolver([linea({ moneda: "USD", precioOrigen: 0.01 })], undefined, { config: config({ redondeoConversion: 1000 }) })
    expect(r).toMatchObject({ ok: false, status: 400 })
  })
})

describe("resolverLineasPresupuesto: líneas guardadas", () => {
  it("sin cambio de precio conserva el importe local y el costo guardados", () => {
    const fila = { ...filaUsd, precio_unitario: "16990.00" }
    expect(resolver([linea({ inventarioId: "usd" })], [fila])).toMatchObject({
      lineas: [{ precioOrigen: 10, precioLocal: 16990, costoLocal: 10200 }],
    })
  })
  it("y también con la función apagada, con otra divisa o sin cotización", () => {
    for (const extra of [{ config: config({ habilitada: false }) }, { config: config({ monedaExtranjera: "EUR" }) }, { cotizacion: null }]) {
      expect(resolver([linea({ inventarioId: "usd", precioOrigen: 10 })], [filaUsd], extra).ok).toBe(true)
    }
  })
  it("con otro precio de origen recalcula", () => {
    expect(resolver([linea({ inventarioId: "usd", precioOrigen: 12 })], [filaUsd])).toMatchObject({ lineas: [{ precioLocal: 20400, costoLocal: 10200 }] })
  })
  it("cambiar el precio de origen con la función apagada se rechaza", () => {
    expect(resolver([linea({ inventarioId: "usd", precioOrigen: 12 })], [filaUsd], { config: config({ habilitada: false }) })).toMatchObject({
      ok: false, motivo: "DESHABILITADA",
    })
  })
  it("una línea local sigue local aunque su producto hoy tenga precio en divisa", () => {
    const fila = { inventario_id: "usd", precio_unitario: 9000, moneda_origen: null }
    expect(resolver([linea({ inventarioId: "usd" })], [fila])).toEqual({ ok: true, lineas: [null] })
  })
  it("moneda null explícita pasa a local una línea manual, no una de catálogo", () => {
    const manual = { ...filaUsd, inventario_id: null }
    expect(resolver([linea({ moneda: null })], [manual])).toEqual({ ok: true, lineas: [null] })
    expect(resolver([linea({ moneda: null, inventarioId: "usd" })], [filaUsd])).toMatchObject({ lineas: [{ moneda: "USD" }] })
  })
  it("cambiar el producto toma la moneda del nuevo", () => {
    expect(resolver([linea({ inventarioId: "loc" })], [filaUsd])).toEqual({ ok: true, lineas: [null] })
  })
  it("no mezcla dos divisas", () => {
    const r = resolver([linea({ inventarioId: "usd" }), linea({ inventarioId: "eur", precioOrigen: 5 })], [filaUsd, undefined], {
      config: config({ monedaExtranjera: "EUR" }),
    })
    expect(r).toMatchObject({ ok: false, status: 409, code: "DIVISAS_MEZCLADAS" })
  })
})

describe("documento y formulario", () => {
  it("totalPresupuesto: línea, descuento global e IVA", () => {
    // Mismo caso que verify/455_probes.sql.
    expect(
      totalPresupuesto(
        [
          { cantidad: 2, precioUnitario: 18000, descuentoTipo: "porcentaje", descuentoValor: 10 },
          { cantidad: 1, precioUnitario: 9000, descuentoTipo: "fijo", descuentoValor: 500 },
          { cantidad: 1, precioUnitario: 1000 },
        ],
        { descuentoGlobalTipo: "porcentaje", descuentoGlobalValor: 10, ivaPorcentaje: 21 }
      )
    ).toBe(45629.1)
  })
  it("precioLocalDeLinea", () => {
    expect(precioLocalDeLinea({ precioUnitario: 50 }, 1700, 0)).toBe(50)
    expect(precioLocalDeLinea({ precioUnitario: 0, moneda: "USD", precioOrigen: 10 }, 1700, 0)).toBe(17000)
    expect(precioLocalDeLinea({ precioUnitario: 0, moneda: "USD", precioOrigen: 10 }, null, 0)).toBe(0)
    const guardada = { precioOrigen: 10, precioUnitario: 16990 }
    expect(precioLocalDeLinea({ precioUnitario: 0, moneda: "USD", precioOrigen: 10, guardada }, 1700, 0)).toBe(16990)
    expect(precioLocalDeLinea({ precioUnitario: 0, moneda: "USD", precioOrigen: 11, guardada }, 1700, 0)).toBe(18700)
  })
  it("camposDivisa no agrega nada a una línea local", () => {
    expect(camposDivisa({ servicio_id: "s", moneda_origen: null })).toEqual({})
    expect(camposDivisa(filaUsd)).toEqual({ monedaOrigen: "USD", precioOrigen: 10, tipoCambio: 1700, servicioId: null })
  })
  it("puedeRecotizar: solo BORRADOR o ENVIADA, vigente y con líneas en divisa", () => {
    const items = [{ monedaOrigen: "USD" as const, tipoCambio: 1700 }]
    expect(puedeRecotizar({ estado: "BORRADOR", items })).toBe(true)
    expect(puedeRecotizar({ estado: "ENVIADA", items })).toBe(true)
    expect(puedeRecotizar({ estado: "ACEPTADA", items })).toBe(false)
    expect(puedeRecotizar({ estado: "RECHAZADA", items })).toBe(false)
    expect(puedeRecotizar({ estado: "ENVIADA", items, convertidaAOrdenId: "o" })).toBe(false)
    expect(puedeRecotizar({ estado: "ENVIADA", items, ventaId: "v" })).toBe(false)
    expect(puedeRecotizar({ estado: "BORRADOR", items: [{}] })).toBe(false)
    expect(cotizacionDePresupuesto({ items })).toEqual({ moneda: "USD", tipoCambio: 1700 })
  })
  it("monedaDelPresupuestoOrigen: solo el presupuesto que se convirtió en esta orden", () => {
    const p = { estado: "ENVIADA", convertida_a_orden_id: "o", items_cotizacion: [{ moneda_origen: "USD" }] }
    expect(monedaDelPresupuestoOrigen("o", [p])).toBe("USD")
    expect(monedaDelPresupuestoOrigen("otra", [p])).toBeNull()
    expect(monedaDelPresupuestoOrigen("o", [{ ...p, estado: "RECHAZADA" }])).toBeNull()
    expect(monedaDelPresupuestoOrigen("o", [{ ...p, items_cotizacion: [{ moneda_origen: null }] }])).toBeNull()
  })
})
