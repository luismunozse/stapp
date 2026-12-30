import { describe, it, expect } from "vitest"
import { avisoPagoUnico, cuando } from "@/lib/subscriptions/pago-unico"

const AHORA = new Date("2027-01-10T15:00:00Z")
const en = (dias: number) => new Date(AHORA.getTime() + dias * 86400000).toISOString()

const sub = (over: Record<string, unknown> = {}) => ({
  status: "ACTIVE" as const,
  planTipo: "PREMIUM" as const,
  paymentProvider: "MERCADOPAGO" as const,
  autoDebito: false,
  cancelAtPeriodEnd: false,
  currentPeriodEnd: en(3),
  ...over,
})

describe("avisoPagoUnico", () => {
  it("avisa desde 5 días antes", () => {
    expect(avisoPagoUnico(sub({ currentPeriodEnd: en(5.1) }), AHORA)).toBeNull()
    expect(avisoPagoUnico(sub({ currentPeriodEnd: en(4.9) }), AHORA)).toMatchObject({ tipo: "por_vencer", ultimoDia: false })
  })

  it("el último día se marca aparte", () => {
    expect(avisoPagoUnico(sub({ currentPeriodEnd: en(0.9) }), AHORA)).toMatchObject({ tipo: "por_vencer", ultimoDia: true })
  })

  it("vencido, dice hasta cuándo dura el margen", () => {
    expect(avisoPagoUnico(sub({ currentPeriodEnd: en(-1) }), AHORA)).toEqual({
      tipo: "vencido",
      vence: en(-1),
      margenHasta: en(2),
      ultimoDia: true,
    })
  })

  it("pasado el margen no avisa: ya está en Free", () => {
    expect(avisoPagoUnico(sub({ currentPeriodEnd: en(-3.1) }), AHORA)).toBeNull()
  })

  it.each([
    ["débito automático", { autoDebito: true }],
    ["cargado a mano", { paymentProvider: "MANUAL" }],
    ["Creem", { paymentProvider: "CREEM" }],
    ["cancelado", { cancelAtPeriodEnd: true }],
    ["en prueba", { status: "TRIALING" }],
    ["bloqueado", { status: "PAST_DUE" }],
    ["plan Free", { planTipo: "FREE" }],
    ["sin fecha", { currentPeriodEnd: null }],
  ])("%s: no avisa", (_nombre, over) => {
    expect(avisoPagoUnico(sub(over) as never, AHORA)).toBeNull()
  })

  it("sin suscripción no avisa", () => {
    expect(avisoPagoUnico(null, AHORA)).toBeNull()
  })
})

describe("cuando", () => {
  const TZ = "America/Argentina/Buenos_Aires"

  it("usa el día del taller, no el de UTC", () => {
    // 01:00 UTC del 11 todavía es el 10 a las 22 en Argentina.
    expect(cuando("2027-01-11T01:00:00Z", AHORA, TZ)).toBe("hoy")
    expect(cuando("2027-01-11T15:00:00Z", AHORA, TZ)).toBe("mañana")
    expect(cuando("2027-01-14T15:00:00Z", AHORA, TZ)).toBe("el 14 de enero")
  })

  it("también para fechas que ya pasaron", () => {
    expect(cuando("2027-01-09T15:00:00Z", AHORA, TZ)).toBe("ayer")
    expect(cuando("2027-01-08T15:00:00Z", AHORA, TZ)).toBe("el 8 de enero")
  })
})
