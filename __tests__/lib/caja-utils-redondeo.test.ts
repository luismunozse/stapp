// @vitest-environment node
import { describe, it, expect } from "vitest"
import { computeTotales, type MovimientoUnificado } from "@/lib/caja-utils"

function mov(monto: number, opts: Partial<MovimientoUnificado> = {}): MovimientoUnificado {
  return {
    id: `m-${monto}`,
    fuente: "movimientos_caja",
    tipo: "INGRESO",
    monto,
    metodoPago: "EFECTIVO",
    fecha: "2026-11-11T12:00:00Z",
    referencia: "Movimiento",
    referenciaId: `r-${monto}`,
    observaciones: null,
    ...opts,
  }
}

describe("computeTotales: redondeo a centavos (arqueo)", () => {
  it("0.1 + 0.2 en efectivo suma 0.3 exacto, sin ruido de float", () => {
    const t = computeTotales([mov(0.1), mov(0.2)])
    expect(t.totalIngresosEfectivo).toBe(0.3)
    expect(t.totalIngresos).toBe(0.3)
    expect(t.totalDia).toBe(0.3)
    expect(t.porMetodo.EFECTIVO).toBe(0.3)
    expect(t.porTipo.INGRESO.total).toBe(0.3)
    // contado 0.3 → diferencia exacta 0 (caja cuadrada)
    expect(0.3 - t.totalIngresosEfectivo).toBe(0)
  })

  it("redondea egresos y costos financieros", () => {
    const t = computeTotales([
      mov(0.1, { esEgreso: true, tipo: "EGRESO" }),
      mov(0.2, { esEgreso: true, tipo: "EGRESO" }),
      mov(100, { metodoPago: "TARJETA_DEBITO", costoFinancieroMonto: 0.1 }),
      mov(200, { metodoPago: "TARJETA_DEBITO", costoFinancieroMonto: 0.2 }),
    ])
    expect(t.totalEgresosEfectivo).toBe(0.3)
    expect(t.totalEgresos).toBe(0.3)
    expect(t.totalCostosFinancieros).toBe(0.3)
    expect(t.totalDia).toBe(299.7)
    expect(t.ingresoReal).toBe(299.4)
  })
})

describe("computeTotales: cuenta corriente", () => {
  it("un depósito que paga una orden fiada cuenta una sola vez", () => {
    const t = computeTotales([
      mov(10000, { fuente: "cuenta_corriente", tipo: "DEPOSITO_CUENTA" }),
      mov(10000, { fuente: "cobros_orden", tipo: "COBRO_ORDEN", metodoPago: "CUENTA_CORRIENTE" }),
    ])
    expect(t.totalIngresos).toBe(10000)
    expect(t.totalDia).toBe(10000)
    expect(t.ingresoReal).toBe(10000)
    expect(t.totalIngresosEfectivo).toBe(10000)
    // El detalle lo sigue mostrando.
    expect(t.porMetodo).toEqual({ EFECTIVO: 10000, CUENTA_CORRIENTE: 10000 })
    expect(t.porTipo.COBRO_ORDEN).toMatchObject({ count: 1, total: 10000 })
  })

  it("anular un cobro hecho con cuenta corriente tampoco resta", () => {
    const t = computeTotales([
      mov(500),
      mov(300, { tipo: "ANULACION_VENTA", metodoPago: "CUENTA_CORRIENTE", esEgreso: true, esAnulacion: true }),
    ])
    expect(t.totalEgresos).toBe(0)
    expect(t.totalDia).toBe(500)
    expect(t.porMetodo.CUENTA_CORRIENTE).toBe(-300)
  })
})
