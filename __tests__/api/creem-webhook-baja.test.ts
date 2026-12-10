// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { createChainMock, mockSupabaseFrom, parseResponse } from "./helpers"

vi.mock("@/lib/creem", () => ({ verifyCreemSignature: vi.fn(() => true) }))
vi.mock("@/lib/webhook-log", () => ({
  beginWebhookEvent: vi.fn().mockResolvedValue(null),
  finishWebhookEvent: vi.fn().mockResolvedValue(undefined),
}))

import { POST } from "@/app/api/creem/webhook/route"

/**
 * Auditoría 2026-12-09, hallazgo 3.23 (Creem, antes de pasarlo a modo real).
 */
const evento = (eventType: string, object: Record<string, unknown>) =>
  new NextRequest("http://localhost/api/creem/webhook", {
    method: "POST",
    headers: { "creem-signature": "ok" },
    body: JSON.stringify({ id: "evt1", eventType, object }),
  })

const SUB_CREEM = { id: "sub_actual", metadata: { organization_id: "o1" } }

const guardada = (over: Record<string, unknown> = {}) => ({
  id: "s1",
  status: "ACTIVE",
  payment_provider: "CREEM",
  creem_subscription_id: "sub_actual",
  current_period_end: new Date(Date.now() + 20 * 86400000).toISOString(),
  canceled_at: null,
  ...over,
})

function mockSub(data: unknown) {
  const subscriptions = createChainMock(data, null)
  mockSupabaseFrom({ subscriptions })
  return subscriptions
}

describe("webhook de Creem — baja y vencimiento (auditoría 3.23)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, "log").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it("subscription.canceled con período pago por delante: sigue ACTIVE hasta el fin", async () => {
    const subscriptions = mockSub(guardada())

    const { status, body } = await parseResponse(await POST(evento("subscription.canceled", SUB_CREEM)))

    expect(status).toBe(200)
    expect(body.result).toMatchObject({
      status: "PROCESSED",
      reason: "subscription_cancel_at_period_end",
    })
    const escrito = subscriptions.update.mock.calls[0][0]
    expect(escrito.cancel_at_period_end).toBe(true)
    expect(escrito).not.toHaveProperty("status")
  })

  it("subscription.canceled con el período ya vencido: CANCELED", async () => {
    const subscriptions = mockSub(
      guardada({ current_period_end: new Date(Date.now() - 86400000).toISOString() })
    )

    const { body } = await parseResponse(await POST(evento("subscription.canceled", SUB_CREEM)))

    expect(body.result).toMatchObject({ status: "PROCESSED", reason: "subscription_canceled" })
    expect(subscriptions.update).toHaveBeenCalledWith(expect.objectContaining({ status: "CANCELED" }))
  })

  it.each(["subscription.canceled", "subscription.expired"])(
    "%s de OTRA suscripción de Creem (una anterior) no toca la vigente",
    async (tipo) => {
      const subscriptions = mockSub(guardada())

      const { body } = await parseResponse(
        await POST(evento(tipo, { ...SUB_CREEM, id: "sub_vieja" }))
      )

      expect(body.result).toMatchObject({ status: "SKIPPED", reason: "creem_subscription_no_vigente" })
      expect(subscriptions.update).not.toHaveBeenCalled()
    }
  )

  it("la baja de Creem no toca una suscripción que hoy se cobra por MercadoPago", async () => {
    const subscriptions = mockSub(guardada({ payment_provider: "MERCADOPAGO" }))

    const { body } = await parseResponse(await POST(evento("subscription.canceled", SUB_CREEM)))

    expect(body.result).toMatchObject({ status: "SKIPPED", reason: "subscription_not_creem" })
    expect(subscriptions.update).not.toHaveBeenCalled()
  })

  it("subscription.expired de la vigente: PAST_DUE", async () => {
    const subscriptions = mockSub(guardada())

    const { body } = await parseResponse(await POST(evento("subscription.expired", SUB_CREEM)))

    expect(body.result).toMatchObject({ status: "PROCESSED", reason: "subscription_past_due" })
    expect(subscriptions.update).toHaveBeenCalledWith({ status: "PAST_DUE" })
  })
})

describe("webhook de Creem — en producción solo pasa lo que declara modo real", () => {
  const produccion = () => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("VERCEL_ENV", "production")
  }
  const pagoCon = (mode: string | undefined) =>
    evento("subscription.paid", {
      id: "sub1",
      ...(mode ? { mode } : {}),
      metadata: { organization_id: "o1", plan_slug: "profesional", billing_period: "MONTHLY" },
      product: { id: "p1", price: 1400, currency: "USD" },
      current_period_end_date: "2027-01-19T22:13:48.529Z",
    })

  function mockTablas() {
    const subscriptions = createChainMock({ id: "s1" }, null)
    mockSupabaseFrom({
      organizations: createChainMock({ id: "o1", deleted_at: null, activo: true }, null),
      subscriptions,
      subscription_payments: createChainMock(null, null),
      plans: createChainMock({ id: "plan1", slug: "profesional" }, null),
    })
    return subscriptions
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, "warn").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it.each([undefined, "staging", "TEST"])(
    "un evento con modo %s (ni real ni sandbox conocido) no activa nada",
    async (mode) => {
      produccion()
      const subscriptions = mockTablas()

      const { status, body } = await parseResponse(await POST(pagoCon(mode)))

      expect(status).toBe(200)
      expect(body.result).toEqual({ status: "SKIPPED", reason: "creem_unknown_mode_event" })
      expect(subscriptions.upsert).not.toHaveBeenCalled()
    }
  )

  it("el modo sandbox también se ignora", async () => {
    produccion()
    const subscriptions = mockTablas()

    const { body } = await parseResponse(await POST(pagoCon("sandbox")))

    expect(body.result).toEqual({ status: "SKIPPED", reason: "creem_test_mode_event" })
    expect(subscriptions.upsert).not.toHaveBeenCalled()
  })

  it.each(["prod", "live"])("un evento con modo %s se procesa", async (mode) => {
    produccion()
    const subscriptions = mockTablas()

    const { status } = await parseResponse(await POST(pagoCon(mode)))

    expect(status).toBe(200)
    expect(subscriptions.upsert).toHaveBeenCalled()
  })
})
