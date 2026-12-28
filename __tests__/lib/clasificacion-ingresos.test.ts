import { describe, it, expect } from "vitest"
import {
  claseDeRenglon,
  componerOrden,
  componerVenta,
  gananciaRepuestos,
  repartir,
} from "@/lib/reportes/clasificacion-ingresos"

const cot = (total: number, items: any[], extra = {}) => ({ id: "c1", estado: "ACEPTADA", total, items_cotizacion: items, ...extra })

describe("claseDeRenglon", () => {
  it.each([
    [{ clase: "SERVICIO", inventario_id: "i1" }, "SERVICIO"],
    [{ clase: "REPUESTO", descripcion: "Mano de obra" }, "REPUESTO"],
    [{ inventario_id: "i1" }, "REPUESTO"],
    [{ tipo_repuesto: "ALTERNATIVO" }, "REPUESTO"],
    [{ servicio_id: "s1", tipo_repuesto: "NO_APLICA" }, "SERVICIO"],
    [{ descripcion: "  MANO  DE OBRA " }, "SERVICIO"],
    [{ descripcion: "Mano de obra cambio de embrague" }, "SERVICIO"],
    [{ descripcion: "Mano de obra y repuestos" }, null],
    [{ descripcion: "Cambio de embrague" }, null],
  ])("%j → %s", (renglon, esperado) => expect(claseDeRenglon(renglon)).toBe(esperado))
})

describe("componerOrden", () => {
  it("servicios y repuestos sueltos, con el costo del repuesto", () => {
    const c = componerOrden({
      costo_final: 1500,
      servicios_orden: [{ cantidad: 1, precio_unitario: 1000 }],
      repuestos_orden: [{ id: "r1", cantidad: 2, precio_unitario: 150, precio_venta_unitario: 250 }],
    })
    expect(c).toMatchObject({ total: 1500, servicios: 1000, repuestos: 500, costoRepuestos: 300, sinCosto: [] })
    expect(gananciaRepuestos(c)).toBe(200)
  })

  it("un trabajo viejo, con solo el total, es mano de obra", () => {
    expect(componerOrden({ presupuesto: 8000 })).toMatchObject({ total: 8000, servicios: 8000, repuestos: 0 })
  })

  it("lo que supera a las líneas es mano de obra", () => {
    const c = componerOrden({ costo_final: 1000, repuestos_orden: [{ id: "r1", cantidad: 1, precio_unitario: 200, precio_venta_unitario: 400 }] })
    expect(c).toMatchObject({ repuestos: 400, servicios: 600, total: 1000 })
  })

  it("repuesto sin costo: cuenta como cobrado, no como ganancia, y se avisa", () => {
    const c = componerOrden({ costo_final: 300, repuestos_orden: [{ id: "r1", cantidad: 1, precio_unitario: 0, precio_venta_unitario: 300 }] })
    expect(c).toMatchObject({ repuestos: 300, sinCosto: ["r1"] })
    expect(gananciaRepuestos(c)).toBe(0)
  })

  it("presupuesto con descuento e IVA: cada renglón pesa su parte del total", () => {
    const c = componerOrden({
      presupuesto: 1210,
      cotizaciones: [cot(1210, [
        { id: "a", descripcion: "Mano de obra", cantidad: 1, subtotal: 600 },
        { id: "b", clase: "REPUESTO", descripcion: "Filtro", cantidad: 1, subtotal: 400, costo_unitario: 100 },
      ])],
    })
    expect(c.servicios).toBeCloseTo(726)
    expect(c.repuestos).toBeCloseTo(484)
    expect(gananciaRepuestos(c)).toBeCloseTo(384)
  })

  it("no mira presupuestos rechazados, borrados ni reemplazados", () => {
    const items = [{ id: "a", clase: "SERVICIO", cantidad: 1, subtotal: 900 }]
    const c = componerOrden({
      costo_final: 500,
      cotizaciones: [
        cot(900, items, { estado: "RECHAZADA" }),
        cot(900, items, { deleted_at: "2026-01-01" }),
        cot(900, items, { reemplazada_por: "c9" }),
      ],
      servicios_orden: [{ cantidad: 1, precio_unitario: 500, incluido_en_presupuesto: true }],
    })
    expect(c).toMatchObject({ servicios: 500, repuestos: 0, total: 500 })
  })

  it("el repuesto incluido en el presupuesto le presta su costo al renglón y no suma dos veces", () => {
    const c = componerOrden({
      costo_final: 1000,
      cotizaciones: [cot(1000, [
        { id: "a", descripcion: "Mano de obra", cantidad: 1, subtotal: 700 },
        { id: "b", descripcion: "Bomba de agua", cantidad: 1, subtotal: 300 },
      ])],
      repuestos_orden: [{ id: "r1", nombre: "bomba de agua", cantidad: 1, precio_unitario: 120, precio_venta_unitario: 300, incluido_en_presupuesto: true }],
    })
    expect(c).toMatchObject({ servicios: 700, repuestos: 300, costoRepuestos: 120, total: 1000 })
  })

  it("el repuesto incluido sin renglón propio se descuenta de la mano de obra", () => {
    const c = componerOrden({
      costo_final: 1000,
      cotizaciones: [cot(1000, [{ id: "a", descripcion: "Arreglo completo", cantidad: 1, subtotal: 1000 }])],
      repuestos_orden: [{ id: "r1", nombre: "Bomba", cantidad: 1, precio_unitario: 120, precio_venta_unitario: 300, incluido_en_presupuesto: true }],
      servicios_orden: [{ nombre: "Cambio", cantidad: 1, precio_unitario: 500, incluido_en_presupuesto: true }],
    })
    expect(c).toMatchObject({ repuestos: 300, servicios: 700, costoRepuestos: 120, total: 1000 })
  })

  it("descuento al cobrar: baja la venta, no el costo", () => {
    const c = componerOrden({
      costo_final: 1000,
      descuento_cobro: 100,
      servicios_orden: [{ cantidad: 1, precio_unitario: 500 }],
      repuestos_orden: [{ id: "r1", cantidad: 1, precio_unitario: 300, precio_venta_unitario: 500 }],
    })
    expect(c).toMatchObject({ total: 900, servicios: 450, repuestos: 450, costoRepuestos: 300 })
  })
})

describe("componerVenta", () => {
  it("en el mostrador, un renglón escrito a mano es un producto sin costo", () => {
    const c = componerVenta([
      { id: "1", inventario_id: "i1", cantidad: 2, subtotal: 200, costo_unitario_snapshot: 60 },
      { id: "2", descripcion: "Mano de obra", cantidad: 1, subtotal: 50 },
      { id: "3", descripcion: "Varios", cantidad: 1, subtotal: 30 },
      { id: "4", inventario_id: "i2", cantidad: 1, subtotal: 20, costo_unitario_snapshot: null },
    ])
    expect(c).toMatchObject({ repuestos: 250, servicios: 50, repuestosConCosto: 200, costoRepuestos: 120, sinCosto: ["3", "4"] })
  })
})

describe("repartir", () => {
  const comp = componerOrden({
    costo_final: 1000,
    servicios_orden: [{ cantidad: 1, precio_unitario: 600 }],
    repuestos_orden: [{ id: "r1", cantidad: 1, precio_unitario: 300, precio_venta_unitario: 400 }],
  })

  it("un pago parcial se reparte en proporción, el costo también", () => {
    const r = repartir(comp, 500, 0.5)
    expect(r).toMatchObject({ servicios: 300, repuestos: 200, costoRepuestos: 150 })
    expect(gananciaRepuestos(r)).toBe(50)
  })

  it("dos pagos dan lo mismo que uno", () => {
    const a = repartir(comp, 300, 0.3)
    const b = repartir(comp, 700, 0.7)
    expect(gananciaRepuestos(a) + gananciaRepuestos(b)).toBeCloseTo(100)
  })

  it("sin composición, todo es mano de obra", () => {
    expect(repartir(undefined, 500)).toMatchObject({ servicios: 500, repuestos: 0 })
  })
})
