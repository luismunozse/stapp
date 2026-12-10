import { describe, it, expect } from "vitest"
import {
  venceLaGracia,
  periodoPagoVigente,
  DIAS_GRACIA_PREAPPROVAL,
  DIAS_GRACIA_CREEM,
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

  it("MercadoPago sin adhesión sigue sin gracia", () => {
    expect(
      venceLaGracia({ tienePreapproval: false, currentPeriodEnd: hace(1), ahora: AHORA, proveedor: "MERCADOPAGO" })
    ).toBe(true)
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

  it("sin débito automático no hay gracia: vencido es vencido", () => {
    expect(periodoPagoVigente({ ...base, tienePreapproval: false, currentPeriodEnd: hace(1) })).toBe(false)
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
