import { describe, it, expect } from "vitest"
import {
  venceLaGracia,
  periodoPagoVigente,
  DIAS_GRACIA_PREAPPROVAL,
  DIAS_GRACIA_CREEM,
  DIAS_GRACIA_PAGO_UNICO,
  esPagoUnico,
} from "@/lib/subscriptions/sweep-rules"

const AHORA = new Date("2026-08-22T12:00:00Z")
const hace = (dias: number) => new Date(AHORA.getTime() - dias * 86400000).toISOString()

describe("venceLaGracia — Creem (auditoría 3.23)", () => {
  it("recién vencida espera el aviso de cobro de Creem", () => {
    expect(
      venceLaGracia({ tienePreapproval: false, currentPeriodEnd: hace(1), ahora: AHORA, proveedor: "CREEM" })
    ).toBe(false)
  })

  it("pasada su gracia, vence", () => {
    expect(
      venceLaGracia({
        tienePreapproval: false,
        currentPeriodEnd: hace(DIAS_GRACIA_CREEM + 1),
        ahora: AHORA,
        proveedor: "CREEM",
      })
    ).toBe(true)
  })

  it("el pago manual sigue sin margen", () => {
    expect(
      venceLaGracia({ tienePreapproval: false, currentPeriodEnd: hace(1), ahora: AHORA, proveedor: "MANUAL" })
    ).toBe(true)
  })
})

describe("pago único de MercadoPago: 3 días de margen", () => {
  const vencidaHace = (dias: number) =>
    venceLaGracia({ tienePreapproval: false, currentPeriodEnd: hace(dias), ahora: AHORA, proveedor: "MERCADOPAGO" })

  it("dentro de los 3 días no vence", () => {
    expect(DIAS_GRACIA_PAGO_UNICO).toBe(3)
    expect(vencidaHace(0.1)).toBe(false)
    expect(vencidaHace(2.9)).toBe(false)
  })

  it("pasados los 3 días, sí", () => {
    expect(vencidaHace(3.1)).toBe(true)
  })

  it("es pago único solo MercadoPago sin adhesión al débito", () => {
    expect(esPagoUnico({ paymentProvider: "MERCADOPAGO", tienePreapproval: false })).toBe(true)
    expect(esPagoUnico({ paymentProvider: "MERCADOPAGO", tienePreapproval: true })).toBe(false)
    expect(esPagoUnico({ paymentProvider: "MANUAL", tienePreapproval: false })).toBe(false)
    expect(esPagoUnico({ paymentProvider: "CREEM", tienePreapproval: false })).toBe(false)
    expect(esPagoUnico({ paymentProvider: null, tienePreapproval: false })).toBe(false)
  })
})

describe("periodoPagoVigente (auditoría 3.21)", () => {
  const base = {
    cancelAtPeriodEnd: false,
    paymentProvider: "MERCADOPAGO",
    tienePreapproval: true,
    ahora: AHORA,
  }

  it("con débito automático en gracia el plan sigue dando sus features", () => {
    expect(periodoPagoVigente({ ...base, currentPeriodEnd: hace(5) })).toBe(true)
  })

  it("pasada la gracia, no", () => {
    expect(
      periodoPagoVigente({ ...base, currentPeriodEnd: hace(DIAS_GRACIA_PREAPPROVAL + 1) })
    ).toBe(false)
  })

  it("con pago único, los 3 días de margen conservan el plan completo", () => {
    expect(periodoPagoVigente({ ...base, tienePreapproval: false, currentPeriodEnd: hace(1) })).toBe(true)
    expect(periodoPagoVigente({ ...base, tienePreapproval: false, currentPeriodEnd: hace(4) })).toBe(false)
  })

  it("quien canceló un pago único tampoco tiene margen", () => {
    expect(
      periodoPagoVigente({ ...base, tienePreapproval: false, cancelAtPeriodEnd: true, currentPeriodEnd: hace(1) })
    ).toBe(false)
  })

  it("quien canceló no tiene gracia: no hay cobro en camino", () => {
    expect(periodoPagoVigente({ ...base, cancelAtPeriodEnd: true, currentPeriodEnd: hace(1) })).toBe(false)
  })

  it("el pago manual vencido tampoco", () => {
    expect(
      periodoPagoVigente({ ...base, paymentProvider: "MANUAL", currentPeriodEnd: hace(1) })
    ).toBe(false)
  })

  it("fecha futura o sin fecha: vigente", () => {
    expect(periodoPagoVigente({ ...base, tienePreapproval: false, currentPeriodEnd: hace(-3) })).toBe(true)
    expect(periodoPagoVigente({ ...base, currentPeriodEnd: null })).toBe(true)
  })
})
