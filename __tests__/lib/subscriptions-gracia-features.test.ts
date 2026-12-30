import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createChainMock, mockSupabaseFrom } from "../api/helpers"
import { hasPlanFeature, hasValidAccess, isPremium } from "@/lib/subscriptions"

/**
 * Auditoría 2026-12-09, hallazgo 3.21: durante los 12 días de gracia del débito
 * automático hasValidAccess dejaba entrar, pero hasPlanFeature e isPremium
 * miraban solo la fecha y apagaban todo lo del plan.
 */
const AHORA = new Date("2027-03-20T12:00:00.000Z")
const hace = (dias: number) => new Date(AHORA.getTime() - dias * 86400000).toISOString()

const fila = (over: Record<string, unknown> = {}) => ({
  id: "sub-1",
  status: "ACTIVE",
  billing_period: "MONTHLY",
  payment_provider: "MERCADOPAGO",
  mercadopago_preapproval_id: "pre-1",
  current_period_end: hace(5),
  trial_end: null,
  cancel_at_period_end: false,
  plans: {
    id: "plan-pro",
    nombre: "Profesional",
    tipo: "PREMIUM",
    slug: "profesional",
    tier_order: 2,
    feature_flags: { whatsapp: true },
  },
  ...over,
})

function mockSub(data: unknown) {
  const subscriptions = createChainMock(data, null)
  mockSupabaseFrom({
    subscriptions,
    organization_feature_overrides: createChainMock(null, null),
    organizations: createChainMock({ slug: "taller" }, null),
    plans: createChainMock({ id: "plan-free" }, null),
  })
  return subscriptions
}

describe("gracia del débito automático en las features", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(AHORA)
  })
  afterEach(() => vi.useRealTimers())

  it("vencida hace 5 días con adhesión: entra y conserva las features del plan", async () => {
    mockSub(fila())

    expect((await hasValidAccess("org-1")).hasAccess).toBe(true)
    expect(await hasPlanFeature("org-1", "whatsapp")).toBe(true)
    expect(await isPremium("org-1")).toBe(true)
  })

  it("pasada la gracia se apagan", async () => {
    mockSub(fila({ current_period_end: hace(13) }))

    expect(await hasPlanFeature("org-1", "whatsapp")).toBe(false)
    expect(await isPremium("org-1")).toBe(false)
  })

  it("con pago único conserva el plan 3 días, no más", async () => {
    mockSub(fila({ mercadopago_preapproval_id: null, current_period_end: hace(2) }))
    expect(await hasPlanFeature("org-1", "whatsapp")).toBe(true)
    expect(await isPremium("org-1")).toBe(true)

    mockSub(fila({ mercadopago_preapproval_id: null }))

    expect(await hasPlanFeature("org-1", "whatsapp")).toBe(false)
    expect(await isPremium("org-1")).toBe(false)
  })

  it("si el taller canceló, al vencer no hay gracia", async () => {
    mockSub(fila({ cancel_at_period_end: true }))

    expect(await hasPlanFeature("org-1", "whatsapp")).toBe(false)
    expect(await isPremium("org-1")).toBe(false)
  })
})

describe("guardas de los cambios de estado al leer el acceso", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(AHORA)
  })
  afterEach(() => vi.useRealTimers())

  it("la baja a Free de un trial vencido solo aplica si sigue TRIALING", async () => {
    // Si el webhook de un pago entra entre la lectura y este UPDATE, la
    // suscripción ya está ACTIVE y paga: no puede terminar sobre el plan Free.
    const subscriptions = mockSub(
      fila({
        status: "TRIALING",
        payment_provider: null,
        mercadopago_preapproval_id: null,
        current_period_end: null,
        trial_end: hace(1),
      })
    )

    await hasValidAccess("org-1")

    expect(subscriptions.update).toHaveBeenCalledWith(
      expect.objectContaining({ plan_id: "plan-free", status: "ACTIVE" })
    )
    expect(subscriptions.eq).toHaveBeenCalledWith("status", "TRIALING")
    expect(subscriptions.lte).toHaveBeenCalledWith("trial_end", AHORA.toISOString())
  })

  it("PAST_DUE solo si la fecha sigue vencida al escribir", async () => {
    const subscriptions = mockSub(
      fila({ current_period_end: hace(13) })
    )

    const r = await hasValidAccess("org-1")

    expect(r).toMatchObject({ hasAccess: false, reason: "past_due" })
    expect(subscriptions.update).toHaveBeenCalledWith(expect.objectContaining({ status: "PAST_DUE" }))
    expect(subscriptions.lte).toHaveBeenCalledWith("current_period_end", AHORA.toISOString())
  })
})
