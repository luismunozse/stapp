import { describe, it, expect } from "vitest"
import {
  calcularTotalesVenta,
  condicionDeCobro,
  conciliarPagos,
  descuentoGlobalDeVenta,
  lineaConRecargo,
  metodoPagoCabecera,
  repartirProporcional,
} from "@/lib/ventas/totales"

const SIN_FISCAL = { regimen: "EXENTO" as const, tasa: 0, redondeoEfectivo: 0 }

describe("calcularTotalesVenta — recargo del método", () => {
  it("el recargo cae sobre el precio ya descontado (descuento en monto)", () => {
    // $10.000 con $1.000 de descuento y tarjeta +10%: lo que el cajero le dice
    // al cliente es $9.900. Antes el servidor calculaba $10.000.
    const t = calcularTotalesVenta(
      [{ cantidad: 1, precioUnitario: 10000, tipoDescuento: "MONTO", descuento: 1000 }],
      null,
      SIN_FISCAL,
      false,
      1.1
    )
    expect(t.subtotal).toBe(11000)
    expect(t.descuentoTotal).toBe(1100)
    expect(t.total).toBe(9900)
  })

  it("escala también el descuento global en monto", () => {
    const t = calcularTotalesVenta(
      [{ cantidad: 2, precioUnitario: 500 }],
      { tipo: "MONTO", valor: 100 },
      SIN_FISCAL,
      false,
      1.1
    )
    expect(t.total).toBe(990) // (1000 − 100) × 1,10
  })

  it("redondea el precio unitario a centavos antes de multiplicar por la cantidad", () => {
    // 33,33 × 1,03 = 34,3299 → 34,33 por unidad, que es lo que se guarda en items_venta
    const t = calcularTotalesVenta([{ cantidad: 10, precioUnitario: 33.33 }], null, SIN_FISCAL, false, 1.03)
    expect(t.total).toBe(343.3)
  })

  it("con factor 1 da lo mismo que sin recargo", () => {
    const lineas = [
      { cantidad: 3, precioUnitario: 1234.5, tipoDescuento: "PORCENTAJE" as const, porcentajeDescuento: 10 },
      { cantidad: 1, precioUnitario: 99.99, tipoDescuento: "MONTO" as const, descuento: 9.99 },
    ]
    const fiscal = { regimen: "ADITIVO" as const, tasa: 21, redondeoEfectivo: 0 }
    expect(calcularTotalesVenta(lineas, { tipo: "PORCENTAJE", valor: 5 }, fiscal, false, 1)).toEqual(
      calcularTotalesVenta(lineas, { tipo: "PORCENTAJE", valor: 5 }, fiscal)
    )
  })

  it("el redondeo de efectivo es lo último: después del recargo y del IVA", () => {
    const t = calcularTotalesVenta(
      [{ cantidad: 1, precioUnitario: 1003 }],
      null,
      { regimen: "EXENTO", tasa: 0, redondeoEfectivo: 10 },
      true,
      1
    )
    expect(t.redondeo).toBe(-3)
    expect(t.total).toBe(1000)
  })
})

describe("lineaConRecargo — lo que se guarda en items_venta", () => {
  it("el descuento en monto se escala igual que el precio", () => {
    expect(
      lineaConRecargo({ cantidad: 1, precioUnitario: 10000, tipoDescuento: "MONTO", descuento: 1000 }, 1.1)
    ).toEqual({ precioUnitario: 11000, descuento: 1100 })
  })

  it("el descuento no supera el bruto de la línea", () => {
    expect(
      lineaConRecargo({ cantidad: 1, precioUnitario: 100, tipoDescuento: "MONTO", descuento: 500 }, 1)
    ).toEqual({ precioUnitario: 100, descuento: 100 })
  })

  it("con descuento porcentual el monto queda en 0 (lo define el porcentaje)", () => {
    expect(
      lineaConRecargo({ cantidad: 1, precioUnitario: 100, tipoDescuento: "PORCENTAJE", porcentajeDescuento: 10, descuento: 7 }, 1.1)
    ).toEqual({ precioUnitario: 110, descuento: 0 })
  })
})

describe("condicionDeCobro", () => {
  const recargos = { TARJETA_CREDITO: 10, EFECTIVO: 0 }

  it("ignora las líneas sin monto (las que el cajero todavía no completó)", () => {
    const c = condicionDeCobro(
      [
        { metodo: "EFECTIVO", monto: 500 },
        { metodo: "TARJETA_CREDITO", monto: 0 },
      ],
      "EFECTIVO",
      false,
      recargos
    )
    expect(c.metodo).toBe("EFECTIVO")
    expect(c.efectivo).toBe(true)
    expect(c.factor).toBe(1)
  })

  it("el pago más grande fija el recargo; mezcla con tarjeta no redondea", () => {
    const c = condicionDeCobro(
      [
        { metodo: "EFECTIVO", monto: 300 },
        { metodo: "TARJETA_CREDITO", monto: 700 },
      ],
      "EFECTIVO",
      false,
      recargos
    )
    expect(c.metodo).toBe("TARJETA_CREDITO")
    expect(c.porcentaje).toBe(10)
    expect(c.factor).toBeCloseTo(1.1)
    expect(c.efectivo).toBe(false)
  })

  it("una venta fiada no redondea: no se cobra nada en efectivo", () => {
    const c = condicionDeCobro([], "EFECTIVO", true, recargos)
    expect(c.efectivo).toBe(false)
    expect(c.factor).toBe(1)
  })

  it("sin array de pagos ni pago parcial es el pago total con metodoPago", () => {
    expect(condicionDeCobro(undefined, "EFECTIVO", false, recargos).efectivo).toBe(true)
    const tarjeta = condicionDeCobro(undefined, "TARJETA_CREDITO", false, recargos)
    expect(tarjeta.efectivo).toBe(false)
    expect(tarjeta.factor).toBeCloseTo(1.1)
  })

  it("metodoPagoCabecera toma el primer pago cobrado", () => {
    expect(metodoPagoCabecera([{ metodo: "TARJETA_CREDITO", monto: 0 }, { metodo: "TRANSFERENCIA", monto: 10 }])).toBe(
      "TRANSFERENCIA"
    )
    expect(metodoPagoCabecera([])).toBe("EFECTIVO")
  })

  it("una venta fiada queda como cuenta corriente, a precio de lista", () => {
    expect(metodoPagoCabecera([{ metodo: "EFECTIVO", monto: 0 }], true)).toBe("CUENTA_CORRIENTE")
    // aunque la cuenta corriente tenga recargo configurado, no se cobra nada ahora
    expect(condicionDeCobro([], "CUENTA_CORRIENTE", true, { CUENTA_CORRIENTE: 10 })).toMatchObject({
      factor: 1,
      efectivo: false,
    })
  })
})

describe("conciliarPagos", () => {
  it("dos pagos que suman el total en centavos no dejan saldo (2,86 + 11,45 = 14,31)", () => {
    // 2.86 + 11.45 da 14.309999… en binario
    const r = conciliarPagos(
      [
        { metodo: "TRANSFERENCIA", monto: 2.86 },
        { metodo: "EFECTIVO", monto: 11.45 },
      ],
      14.31,
      true
    )
    expect(r.error).toBeUndefined()
    expect(r.saldoPendiente).toBe(0)
  })

  it("con un centavo de diferencia ajusta el pago más grande para sumar exacto", () => {
    const r = conciliarPagos(
      [
        { metodo: "EFECTIVO", monto: 40 },
        { metodo: "TRANSFERENCIA", monto: 59.99 },
      ],
      100,
      false
    )
    expect(r.error).toBeUndefined()
    expect(r.saldoPendiente).toBe(0)
    expect(r.pagos.map((p) => p.monto)).toEqual([40, 60])
  })

  it("no toca el pago con saldo a favor de la cuenta corriente", () => {
    const r = conciliarPagos(
      [
        { metodo: "CUENTA_CORRIENTE", monto: 80 },
        { metodo: "EFECTIVO", monto: 20.01 },
      ],
      100,
      false
    )
    expect(r.pagos.map((p) => p.monto)).toEqual([80, 20])
  })

  it("sin pago parcial, una diferencia mayor a un centavo es un error", () => {
    const r = conciliarPagos([{ metodo: "EFECTIVO", monto: 99.98 }], 100, false)
    expect(r.error).toMatch(/no coincide/)
  })

  it("con pago parcial deja el saldo pendiente y no acepta pagos de más", () => {
    expect(conciliarPagos([{ metodo: "EFECTIVO", monto: 40 }], 100, true)).toMatchObject({ saldoPendiente: 60 })
    expect(conciliarPagos([{ metodo: "EFECTIVO", monto: 100.02 }], 100, true).error).toMatch(/exceder/)
    // Un pago parcial que cubre el total al centavo es un pago total.
    expect(conciliarPagos([{ metodo: "EFECTIVO", monto: 99.99 }], 100, true)).toMatchObject({ saldoPendiente: 0 })
  })

  it("sin pagos: la fiada deja todo pendiente; el camino viejo es pago total", () => {
    expect(conciliarPagos([], 250, true).saldoPendiente).toBe(250)
    expect(conciliarPagos([], 250, false).saldoPendiente).toBe(0)
  })
})

describe("descuentoGlobalDeVenta", () => {
  it("el global en monto es el total de descuentos menos los de línea", () => {
    expect(
      descuentoGlobalDeVenta({
        descuento: 130,
        tipoDescuento: "MONTO",
        items: [{ cantidad: 1, precioUnitario: 1000, tipoDescuento: "MONTO", descuento: 100 }],
      })
    ).toEqual({ tipo: "MONTO", valor: 30 })
  })

  it("sin global devuelve null aunque haya descuentos por línea", () => {
    expect(
      descuentoGlobalDeVenta({
        descuento: 100,
        tipoDescuento: "MONTO",
        items: [{ cantidad: 1, precioUnitario: 1000, tipoDescuento: "PORCENTAJE", porcentajeDescuento: 10 }],
      })
    ).toBeNull()
  })

  it("el porcentual se toma del porcentaje guardado", () => {
    expect(
      descuentoGlobalDeVenta({ descuento: 50, tipoDescuento: "PORCENTAJE", porcentajeDescuento: 5, items: [] })
    ).toEqual({ tipo: "PORCENTAJE", valor: 5 })
  })
})

describe("calcularTotalesVenta — IVA por tasa", () => {
  const INC = { regimen: "INCLUIDO" as const, tasa: 21, redondeoEfectivo: 0 }
  const ADI = { regimen: "ADITIVO" as const, tasa: 21, redondeoEfectivo: 0 }
  const mezcla = (a: number, b: number) => [
    { cantidad: 1, precioUnitario: a, ivaTasa: 21 },
    { cantidad: 1, precioUnitario: b, ivaTasa: 10.5 },
  ]

  it("regresión una tasa: un solo grupo que coincide con neto/iva/total", () => {
    const inc = calcularTotalesVenta([{ cantidad: 3, precioUnitario: 333.33 }], null, INC)
    expect(inc.porTasa).toEqual([{ tasa: 21, base: 999.99, neto: inc.neto, iva: inc.iva }])
    expect(inc.neto).toBe(826.44)
    expect(inc.iva).toBe(173.55)
    expect(inc.total).toBe(999.99)
    const adi = calcularTotalesVenta([{ cantidad: 3, precioUnitario: 333.33 }], { tipo: "PORCENTAJE", valor: 7 }, ADI)
    expect(adi.porTasa).toHaveLength(1)
    expect(adi.porTasa[0].iva).toBe(adi.iva)
    expect(adi.total).toBe(round(adi.neto + adi.iva))
    const ex = calcularTotalesVenta([{ cantidad: 1, precioUnitario: 100 }], null, SIN_FISCAL)
    expect(ex.porTasa).toEqual([{ tasa: 0, base: 100, neto: 100, iva: 0 }])
  })

  it("INCLUIDO mezcla", () => {
    const t = calcularTotalesVenta(mezcla(1210, 1105), null, INC)
    expect(t.porTasa).toEqual([
      { tasa: 21, base: 1210, neto: 1000, iva: 210 },
      { tasa: 10.5, base: 1105, neto: 1000, iva: 105 },
    ])
    expect(t.neto).toBe(2000)
    expect(t.iva).toBe(315)
    expect(t.total).toBe(2315)
  })

  it("ADITIVO mezcla", () => {
    const t = calcularTotalesVenta(mezcla(1000, 1000), null, ADI)
    expect(t.iva).toBe(315)
    expect(t.total).toBe(2315)
    expect(t.porTasa.map((g) => g.iva)).toEqual([210, 105])
  })

  it("descuento global prorrateado", () => {
    const t = calcularTotalesVenta(mezcla(1210, 1105), { tipo: "MONTO", valor: 231.5 }, INC)
    expect(t.porTasa.map((g) => g.base)).toEqual([1089, 994.5])
    expect(t.base).toBe(2083.5)
  })

  it("línea al 100% de descuento no genera grupo", () => {
    const t = calcularTotalesVenta(
      [
        { cantidad: 1, precioUnitario: 1210, ivaTasa: 21 },
        { cantidad: 1, precioUnitario: 500, ivaTasa: 10.5, tipoDescuento: "PORCENTAJE", porcentajeDescuento: 100 },
      ],
      null,
      INC
    )
    expect(t.porTasa.map((g) => g.tasa)).toEqual([21])
    const cero = calcularTotalesVenta(
      [{ cantidad: 1, precioUnitario: 500, ivaTasa: 10.5, tipoDescuento: "PORCENTAJE", porcentajeDescuento: 100 }],
      null,
      INC
    )
    expect(cero.porTasa).toEqual([{ tasa: 21, base: 0, neto: 0, iva: 0 }])
  })

  it("redondeo de efectivo después del IVA", () => {
    const t = calcularTotalesVenta(mezcla(1000, 1000), null, { ...ADI, redondeoEfectivo: 10 }, true)
    expect(t.total).toBe(2320)
    expect(t.redondeo).toBe(5)
    expect(t.porTasa.map((g) => g.iva)).toEqual([210, 105])
  })

  it("Σ de bases siempre = base (centavos repartidos)", () => {
    const t = calcularTotalesVenta(
      [
        { cantidad: 1, precioUnitario: 33.33, ivaTasa: 21 },
        { cantidad: 1, precioUnitario: 33.33, ivaTasa: 10.5 },
        { cantidad: 1, precioUnitario: 33.34, ivaTasa: 0 },
      ],
      { tipo: "MONTO", valor: 0.01 },
      INC
    )
    expect(round(t.porTasa.reduce((a, g) => a + g.base, 0))).toBe(t.base)
  })
})

describe("repartirProporcional", () => {
  it("suma el total y el resto va al peso mayor (empate: el primero)", () => {
    expect(repartirProporcional(100, [1, 1, 1])).toEqual([34, 33, 33])
    expect(repartirProporcional(100, [1, 2])).toEqual([33, 67])
    expect(repartirProporcional(0, [5, 5])).toEqual([0, 0])
    expect(repartirProporcional(10, [0, 0])).toEqual([0, 0])
  })
})

const round = (n: number) => Math.round(n * 100) / 100
