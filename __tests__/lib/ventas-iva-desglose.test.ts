import { describe, it, expect } from "vitest"
import { desgloseIvaDeVenta, tasaDeLinea } from "@/lib/ventas/iva-desglose"

const venta = (o: Record<string, unknown> = {}) => ({
  iva_regimen: "INCLUIDO",
  iva_tasa: 21,
  iva_neto: 0,
  iva_monto: 0,
  descuento: 0,
  tipo_descuento: null,
  porcentaje_descuento: null,
  ...o,
})
const item = (precio: number, tasa: number | null, o: Record<string, unknown> = {}) => ({
  cantidad: 1,
  precio_unitario: precio,
  descuento: 0,
  tipo_descuento: null,
  porcentaje_descuento: null,
  iva_tasa: tasa,
  ...o,
})

describe("tasaDeLinea", () => {
  it("línea > venta > 21", () => {
    expect(tasaDeLinea({ iva_tasa: 10.5 }, { iva_tasa: 21 })).toBe(10.5)
    expect(tasaDeLinea({ iva_tasa: 0 }, { iva_tasa: 21 })).toBe(0)
    expect(tasaDeLinea({ iva_tasa: null }, { iva_tasa: "27" })).toBe(27)
    expect(tasaDeLinea({}, {})).toBe(21)
  })
})

describe("desgloseIvaDeVenta", () => {
  it("venta vieja (líneas sin tasa): un grupo igual a lo guardado", () => {
    const r = desgloseIvaDeVenta(venta({ iva_neto: 100, iva_monto: 21 }), [item(121, null)])
    expect(r).toEqual([{ tasa: 21, base: 121, neto: 100, iva: 21 }])
  })

  it("mezcla INCLUIDO: dos grupos que suman lo guardado", () => {
    const r = desgloseIvaDeVenta(venta({ iva_neto: 195.02, iva_monto: 30.98 }), [
      item(121, 21),
      item(105, 10.5),
    ])!
    expect(r.map((g) => g.tasa)).toEqual([21, 10.5])
    expect(r.reduce((a, g) => a + g.neto, 0)).toBeCloseTo(195.02, 2)
    expect(r.reduce((a, g) => a + g.iva, 0)).toBeCloseTo(30.98, 2)
  })

  it("un centavo de diferencia con lo guardado cae en el grupo de mayor base", () => {
    const r = desgloseIvaDeVenta(venta({ iva_neto: 195.03, iva_monto: 30.97 }), [
      item(121, 21),
      item(105, 10.5),
    ])!
    expect(r[0]).toEqual({ tasa: 21, base: 121, neto: 100.01, iva: 20.99 })
    expect(r[1]).toEqual({ tasa: 10.5, base: 105, neto: 95.02, iva: 9.98 })
  })

  it("el descuento global en porcentaje se reparte entre las tasas", () => {
    const r = desgloseIvaDeVenta(
      venta({ iva_neto: 175.52, iva_monto: 27.88, descuento: 22.6, tipo_descuento: "PORCENTAJE", porcentaje_descuento: 10 }),
      [item(121, 21), item(105, 10.5)]
    )!
    expect(r.map((g) => g.base)).toEqual([108.9, 94.5])
    expect(r.reduce((a, g) => a + g.neto, 0)).toBeCloseTo(175.52, 2)
    expect(r.reduce((a, g) => a + g.iva, 0)).toBeCloseTo(27.88, 2)
  })

  it("EXENTO o sin IVA: null", () => {
    expect(desgloseIvaDeVenta(venta({ iva_regimen: "EXENTO", iva_monto: 21 }), [item(121, 21)])).toBeNull()
    expect(desgloseIvaDeVenta(venta({ iva_monto: 0 }), [item(121, 21)])).toBeNull()
  })
})
