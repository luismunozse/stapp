import { describe, it, expect } from "vitest"
import { calcularDetalleCobro, costoUnitarioItemCotizacion } from "@/lib/ordenes/detalle-cobro"
import { sumaLineasOrden } from "@/lib/servicios/suma-lineas-orden"

const cot = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  numero_cotizacion: "COT-0059",
  estado: "ENVIADA",
  total: "35000.00",
  deleted_at: null,
  reemplazada_por: null,
  items_cotizacion: [
    { id: "i1", descripcion: "PIN DE CARGA A15", cantidad: 1, precio_unitario: "35000", subtotal: "35000", costo_unitario: "7000" },
  ],
  ...over,
})

describe("calcularDetalleCobro", () => {
  it("orden 82: pin de la cotización (35000, costo 7000) + FRP que suma (25000)", () => {
    const d = calcularDetalleCobro({
      cotizaciones: [cot()],
      servicios: [{ id: "s1", nombre: "FRP SAMSUNG A15", cantidad: 1, precioUnitario: 25000, incluidoEnPresupuesto: false }],
    })
    expect(d.total).toBe(60000)
    expect(d.costo).toBe(7000)
    expect(d.ganancia).toBe(53000)
    expect(d.margen).toBe(88.3)
    expect(d.grupos.map((g) => g.titulo)).toEqual(["Presupuesto COT-0059", "Servicios"])
  })

  it("el total coincide con sumaLineasOrden (el número que se cobra)", () => {
    const input = {
      cotizaciones: [cot()],
      servicios: [{ id: "s1", nombre: "FRP", cantidad: 1, precioUnitario: 25000, incluidoEnPresupuesto: false }],
      repuestos: [
        { id: "r1", nombre: "Pin", cantidad: 1, precioUnitario: 7000, precioVentaUnitario: 35000, incluidoEnPresupuesto: true },
        { id: "r2", nombre: "Tornillo", cantidad: 2, precioUnitario: 100, precioVentaUnitario: 500, incluidoEnPresupuesto: false },
      ],
    }
    expect(calcularDetalleCobro(input).total).toBe(sumaLineasOrden(input).total)
  })

  it("repuesto incluido + cotización sin costos: el costo sale del repuesto (sin duplicar precio)", () => {
    const d = calcularDetalleCobro({
      cotizaciones: [cot({ items_cotizacion: [{ id: "i1", descripcion: "Mod g8", cantidad: 1, subtotal: "90000", costo_unitario: null }] , total: "90000" })],
      repuestos: [{ id: "r1", nombre: "Mod g8", cantidad: 1, precioUnitario: 40000, precioVentaUnitario: 90000, incluidoEnPresupuesto: true }],
    })
    expect(d.total).toBe(90000)
    expect(d.costo).toBe(40000)
    expect(d.ganancia).toBe(50000)
  })

  it("repuesto incluido + cotización CON costos: no se cuenta el costo dos veces", () => {
    const d = calcularDetalleCobro({
      cotizaciones: [cot()],
      repuestos: [{ id: "r1", nombre: "Pin", cantidad: 1, precioUnitario: 7000, precioVentaUnitario: 35000, incluidoEnPresupuesto: true }],
    })
    expect(d.total).toBe(35000)
    expect(d.costo).toBe(7000)
  })

  it("descuento global de la cotización: el total de la cotización manda", () => {
    const d = calcularDetalleCobro({ cotizaciones: [cot({ total: "31500" })] })
    expect(d.total).toBe(31500)
    expect(d.grupos[0].filas.at(-1)).toMatchObject({ concepto: "Descuento del presupuesto", precio: -3500 })
  })

  it("sin cotización vigente la marca no tiene efecto", () => {
    const d = calcularDetalleCobro({
      cotizaciones: [cot({ estado: "RECHAZADA" })],
      servicios: [{ id: "s1", nombre: "FRP", cantidad: 1, precioUnitario: 25000, incluidoEnPresupuesto: true }],
    })
    expect(d.total).toBe(25000)
    expect(d.grupos.map((g) => g.titulo)).toEqual(["Servicios"])
  })

  // Auditoría 2026-12-09 (SQL, 422:37): mismo criterio que costo_repuestos_orden (428).
  describe("costo de un ítem sin costo cargado, con artículo en divisa", () => {
    const item = (over: Record<string, unknown>) => ({
      id: "i1",
      descripcion: "Pantalla",
      cantidad: 2,
      precio_unitario: "30000",
      subtotal: "60000",
      costo_unitario: null,
      ...over,
    })

    it("artículo en moneda local: vale el precio de compra del inventario", () => {
      expect(costoUnitarioItemCotizacion(item({ inventario: { precio_compra: "8000", moneda: null } }))).toBe(8000)
      // Respuestas viejas sin el campo moneda se siguen leyendo como moneda local.
      expect(costoUnitarioItemCotizacion(item({ inventario: { precio_compra: "8000" } }))).toBe(8000)
    })

    it("artículo en USD sin cotización guardada en la línea: costo desconocido, no USD 10 como $10", () => {
      const it_ = item({ inventario: { precio_compra: "10", moneda: "USD" } })
      expect(costoUnitarioItemCotizacion(it_)).toBeNull()

      const d = calcularDetalleCobro({ cotizaciones: [cot({ total: "60000", items_cotizacion: [it_] })] })
      expect(d.costo).toBe(0)
      expect(d.grupos[0].filas[0].costo).toBeNull()
    })

    it("artículo en USD con la cotización de la línea: se multiplica", () => {
      const it_ = item({ inventario: { precio_compra: "10", moneda: "USD" }, moneda_origen: "USD", tipo_cambio: "1200" })
      expect(costoUnitarioItemCotizacion(it_)).toBe(12000)

      const d = calcularDetalleCobro({ cotizaciones: [cot({ total: "60000", items_cotizacion: [it_] })] })
      expect(d.costo).toBe(24000)
      expect(d.ganancia).toBe(36000)
    })

    it("la cotización de la línea en otra moneda, o inválida, no sirve", () => {
      const inv = { precio_compra: "10", moneda: "USD" }
      expect(costoUnitarioItemCotizacion(item({ inventario: inv, moneda_origen: "EUR", tipo_cambio: "1300" }))).toBeNull()
      expect(costoUnitarioItemCotizacion(item({ inventario: inv, moneda_origen: "USD", tipo_cambio: "0" }))).toBeNull()
      expect(costoUnitarioItemCotizacion(item({ inventario: inv, moneda_origen: "USD", tipo_cambio: null }))).toBeNull()
    })

    it("el costo cargado en la cotización manda aunque el artículo esté en divisa", () => {
      expect(
        costoUnitarioItemCotizacion(item({ costo_unitario: "7000", inventario: { precio_compra: "10", moneda: "USD" } }))
      ).toBe(7000)
    })

    it("una cotización cuyo único costo es desconocido no 'trae costos': el repuesto incluido sí cuenta", () => {
      const d = calcularDetalleCobro({
        cotizaciones: [cot({ total: "60000", items_cotizacion: [item({ inventario: { precio_compra: "10", moneda: "USD" } })] })],
        repuestos: [{ id: "r1", nombre: "Pantalla", cantidad: 2, precioUnitario: 12000, precioVentaUnitario: 30000, incluidoEnPresupuesto: true }],
      })
      expect(d.total).toBe(60000)
      expect(d.costo).toBe(24000)
    })
  })

  it("orden sin nada: todo en cero y margen null", () => {
    expect(calcularDetalleCobro({})).toEqual({ grupos: [], total: 0, costo: 0, ganancia: 0, margen: null })
  })
})
