// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { createChainMock, mockSupabaseFrom } from "./helpers"

vi.mock("@/lib/webhook-log", () => ({
  beginWebhookEvent: vi.fn().mockResolvedValue({ id: "log-1" }),
  finishWebhookEvent: vi.fn().mockResolvedValue(undefined),
}))

import {
  DIAS_MAX_PAGO_SIN_REGISTRAR,
  POST,
  handlePaymentNotification,
} from "@/app/api/mercadopago/webhook/route"

/**
 * Auditoría 2026-12-09: 3.18 (pago viejo reprocesable por el IPN sin firma),
 * 3.19 (upsert fallido dejaba PAST_DUE a quien pagó) y bajos (mail de alerta
 * inyectable, desborde de fin de mes).
 */
const hace = (dias: number) => new Date(Date.now() - dias * 86400000).toISOString()

const pagoMP = (over: Record<string, unknown> = {}) => ({
  id: 555,
  status: "approved",
  transaction_amount: 19999,
  currency_id: "ARS",
  date_approved: hace(0),
  payer: { id: 1 },
  external_reference: JSON.stringify({
    organization_id: "org-1",
    billing_period: "MONTHLY",
    plan_id: "plan-pro",
    plan_slug: "profesional",
  }),
  ...over,
})

function mockPago(payment: Record<string, unknown>) {
  global.fetch = vi.fn(async () => new Response(JSON.stringify(payment), { status: 200 })) as never
}

function mockTablas(sub: unknown = null) {
  const subscriptions = createChainMock(sub, null)
  const pagos = createChainMock(null, null)
  // El insert del pago devuelve su id; el resto de las consultas, "no existe".
  pagos.insert.mockReturnValue(createChainMock({ id: "sp-nuevo" }, null))
  mockSupabaseFrom({
    organizations: createChainMock({ id: "org-1", activo: true, deleted_at: null }),
    subscription_payments: pagos,
    plans: createChainMock({ id: "plan-pro", slug: "profesional" }),
    subscriptions,
  })
  return { subscriptions, pagos }
}

describe("pago aprobado viejo que nunca se registró (auditoría 3.18)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it("una notificación no lo acredita: queda para reconciliar a mano", async () => {
    mockPago(pagoMP({ date_approved: hace(DIAS_MAX_PAGO_SIN_REGISTRAR + 1) }))
    const { subscriptions, pagos } = mockTablas()

    const r = await handlePaymentNotification("555")

    expect(r).toMatchObject({
      status: "SKIPPED",
      reason: "payment_too_old_manual_reconcile",
      organizationId: "org-1",
    })
    expect(pagos.insert).not.toHaveBeenCalled()
    expect(subscriptions.upsert).not.toHaveBeenCalled()
  })

  it("la reconciliación manual del superadmin sí lo acredita", async () => {
    mockPago(pagoMP({ date_approved: hace(90) }))
    const { subscriptions, pagos } = mockTablas()

    const r = await handlePaymentNotification("555", undefined, { permitirPagoAntiguo: true })

    expect(r.status).toBe("PROCESSED")
    expect(pagos.insert).toHaveBeenCalled()
    expect(subscriptions.upsert).toHaveBeenCalled()
  })

  it("un pago reciente se acredita como siempre", async () => {
    mockPago(pagoMP({ date_approved: hace(DIAS_MAX_PAGO_SIN_REGISTRAR - 1) }))
    const { subscriptions } = mockTablas()

    const r = await handlePaymentNotification("555")

    expect(r.status).toBe("PROCESSED")
    expect(subscriptions.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ status: "ACTIVE", plan_id: "plan-pro" }),
      expect.anything()
    )
  })
})

describe("falla la activación después de registrar el pago (auditoría 3.19)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it("deshace el registro del pago y relanza: MercadoPago reintenta y nadie queda PAST_DUE", async () => {
    mockPago(pagoMP())
    const { subscriptions, pagos } = mockTablas({
      id: "sub-1",
      status: "ACTIVE",
      current_period_end: hace(1),
      payment_provider: "MERCADOPAGO",
    })
    subscriptions.upsert.mockReturnValue(createChainMock(null, { message: "db caída" }))

    await expect(handlePaymentNotification("555")).rejects.toMatchObject({ message: "db caída" })

    // El pago registrado se borra: si quedara, el reintento saldría por
    // already_processed y la suscripción no se activaría nunca.
    expect(pagos.delete).toHaveBeenCalledTimes(1)
    expect(pagos.eq).toHaveBeenCalledWith("id", "sp-nuevo")
    // Quien pagó no pasa a PAST_DUE.
    expect(subscriptions.update).not.toHaveBeenCalled()
  })
})

describe("período de un pago hecho a fin de mes", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2027-01-31T15:00:00.000Z"))
    vi.spyOn(console, "log").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("31 de enero + 1 mes vence el 28 de febrero, no el 3 de marzo", async () => {
    mockPago(pagoMP({ date_approved: "2027-01-31T15:00:00.000Z" }))
    const { subscriptions } = mockTablas()

    await handlePaymentNotification("555")

    expect(subscriptions.upsert.mock.calls[0][0].current_period_end).toBe("2027-02-28T15:00:00.000Z")
  })
})

describe("mail de alerta por fallos repetidos", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv("ENVIALOSIMPLE_API_KEY", "key")
    vi.stubEnv("NODE_ENV", "test")
    vi.stubEnv("MERCADOPAGO_WEBHOOK_SECRET", "")
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it("el id que viene en el query de un IPN sin firma no entra crudo al asunto ni al HTML", async () => {
    const mails: Array<{ subject: string; html: string }> = []
    global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("envialosimple")) {
        mails.push(JSON.parse(init!.body as string))
        return new Response("{}", { status: 200 })
      }
      // La API de MercadoPago falla y devuelve HTML en el error.
      return new Response("<b>boom</b>", { status: 500 })
    }) as never
    // Ya hubo dos errores de este evento: este es el tercero y dispara la alerta.
    mockSupabaseFrom({ webhook_events: createChainMock(null, null, 2) })

    const idMalicioso = '1"><img src=x onerror=alert(1)>\r\nBcc: otro@x.com'
    const res = await POST(
      new NextRequest(
        `http://localhost/api/mercadopago/webhook?topic=payment&id=${encodeURIComponent(idMalicioso)}`,
        { method: "POST", body: JSON.stringify({ topic: "payment", resource: "x" }) }
      )
    )

    expect(res.status).toBe(500)
    expect(mails).toHaveLength(1)
    expect(mails[0].subject).not.toMatch(/[<>"\r\n]/)
    expect(mails[0].html).not.toContain("<img")
    expect(mails[0].html).not.toContain("<b>boom</b>")
    expect(mails[0].html).toContain("&lt;img")
  })
})
