// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { parseResponse } from "./helpers"
import { montarSuscripcion } from "../helpers/suscripcion-memoria"

/**
 * Auditoría 2026-12-23: pasarse de MercadoPago a Creem (o al revés) dejaba los
 * dos débitos activos, y activar Creem pisaba un vencimiento más lejano ya pago.
 */
const mp = vi.hoisted(() => ({ cancelPreApproval: vi.fn(), getPreApproval: vi.fn() }))
const creem = vi.hoisted(() => ({ cancelCreemSubscription: vi.fn(), verifyCreemSignature: vi.fn(() => true) }))
const log = vi.hoisted(() => ({ beginWebhookEvent: vi.fn(), finishWebhookEvent: vi.fn() }))
vi.mock("@/lib/mercadopago", () => mp)
vi.mock("@/lib/creem", () => creem)
vi.mock("@/lib/webhook-log", () => log)

import { POST as webhookCreem } from "@/app/api/creem/webhook/route"
import {
  handleAuthorizedPaymentNotification,
  handlePaymentNotification,
  handlePreApprovalNotification,
} from "@/app/api/mercadopago/webhook/route"

const DIA = 86_400_000
const enDias = (n: number) => new Date(Date.now() + n * DIA).toISOString()

const eventoCreem = async (eventType: string, fin: string, over: Record<string, unknown> = {}) =>
  (
    await parseResponse(
      await webhookCreem(
        new NextRequest("http://localhost/api/creem/webhook", {
          method: "POST",
          headers: { "creem-signature": "ok" },
          body: JSON.stringify({
            id: "evt1",
            eventType,
            object: {
              id: "sub_creem",
              metadata: { organization_id: "o1", plan_slug: "profesional", billing_period: "MONTHLY" },
              product: { id: "p1", price: 1400, currency: "USD" },
              current_period_end_date: fin,
              ...over,
            },
          }),
        })
      )
    )
  )

const REF = JSON.stringify({ organization_id: "o1", plan_id: "plan1", billing_period: "MONTHLY" })

/** La API de MercadoPago: un pago aprobado y las adhesiones autorizadas. */
function mockApiMP(pago: Record<string, unknown> = {}) {
  global.fetch = vi.fn(async (url: string) => {
    const ruta = String(url).replace("https://api.mercadopago.com", "")
    if (ruta.startsWith("/preapproval/")) {
      return new Response(JSON.stringify({ id: ruta.split("/")[2], status: "authorized", external_reference: REF }))
    }
    if (ruta.startsWith("/authorized_payments/")) {
      return new Response(JSON.stringify({ status: "processed", payment: { id: 999 }, preapproval_id: "pre-1" }))
    }
    return new Response(
      JSON.stringify({ id: 999, status: "approved", transaction_amount: 100, date_approved: new Date().toISOString(), ...pago })
    )
  }) as never
}

beforeEach(() => {
  vi.clearAllMocks()
  mp.cancelPreApproval.mockResolvedValue({ status: "cancelled" })
  mp.getPreApproval.mockResolvedValue({ status: "authorized" })
  creem.cancelCreemSubscription.mockResolvedValue(undefined)
  log.beginWebhookEvent.mockResolvedValue({ id: "we1" })
  for (const nivel of ["log", "warn", "error"] as const) vi.spyOn(console, nivel).mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe("de MercadoPago a Creem", () => {
  const conMP = (over: Record<string, unknown> = {}) => ({
    status: "ACTIVE",
    payment_provider: "MERCADOPAGO",
    mercadopago_preapproval_id: "pre-1",
    mercadopago_preapproval_at: enDias(-60),
    creem_subscription_id: null,
    current_period_start: enDias(-10),
    current_period_end: enDias(5),
    ...over,
  })

  it.each(["subscription.paid", "subscription.active"])("%s: da de baja la adhesión de MercadoPago y la deja de guardar", async (tipo) => {
    const mem = montarSuscripcion(conMP())

    const { status } = await eventoCreem(tipo, enDias(30))

    expect(status).toBe(200)
    expect(mp.cancelPreApproval).toHaveBeenCalledTimes(1)
    expect(mp.cancelPreApproval).toHaveBeenCalledWith("pre-1")
    expect(mem.sub()).toMatchObject({ payment_provider: "CREEM", mercadopago_preapproval_id: null })
  })

  it("la baja se pide con el pago ya registrado", async () => {
    const mem = montarSuscripcion(conMP())
    mp.cancelPreApproval.mockImplementation(async () => {
      expect(mem.pagos()).toHaveLength(1)
      return { status: "cancelled" }
    })

    await eventoCreem("subscription.paid", enDias(30))

    expect(mp.cancelPreApproval).toHaveBeenCalled()
  })

  it("si MercadoPago falla el pago queda, el evento se acepta y va a revisión manual", async () => {
    mp.cancelPreApproval.mockRejectedValue(new Error("timeout"))
    const mem = montarSuscripcion(conMP())

    const { status, body } = await eventoCreem("subscription.paid", enDias(30))

    expect(status).toBe(200)
    expect(body.result).toMatchObject({ status: "PROCESSED", requiresManualReview: true })
    expect(mem.pagos()).toHaveLength(1)
    expect(mem.sub()).toMatchObject({ status: "ACTIVE", payment_provider: "CREEM", mercadopago_preapproval_id: "pre-1" })
    expect(log.finishWebhookEvent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: "PROCESSED", requiresManualReview: true })
    )
  })

  it("el aviso siguiente reintenta la baja que había fallado, sin registrar el pago otra vez", async () => {
    mp.cancelPreApproval.mockRejectedValueOnce(new Error("timeout"))
    const mem = montarSuscripcion(conMP())
    const fin = enDias(30)

    await eventoCreem("subscription.paid", fin)
    const { body } = await eventoCreem("subscription.paid", fin)

    expect(body.result).toMatchObject({ status: "SKIPPED", reason: "already_processed" })
    expect(mem.pagos()).toHaveLength(1)
    expect(mem.sub().mercadopago_preapproval_id).toBeNull()
  })

  it("sin adhesión de MercadoPago no llama a nadie ni pide revisión", async () => {
    montarSuscripcion(conMP({ mercadopago_preapproval_id: null }))

    const { body } = await eventoCreem("subscription.paid", enDias(30))

    expect(body.result.status).toBe("PROCESSED")
    expect(body.result).not.toHaveProperty("requiresManualReview")
    expect(mp.cancelPreApproval).not.toHaveBeenCalled()
  })

  it("si la adhesión vieja vuelve a debitar, el pago cuenta pero sigue en Creem y se reintenta la baja", async () => {
    mockApiMP()
    const mem = montarSuscripcion(conMP({ payment_provider: "CREEM", creem_subscription_id: "sub_creem" }))

    const r = await handleAuthorizedPaymentNotification("ap-1")

    expect(r.status).toBe("PROCESSED")
    expect(mem.pagos()).toHaveLength(1)
    expect(mem.sub()).toMatchObject({
      payment_provider: "CREEM",
      creem_subscription_id: "sub_creem",
      mercadopago_preapproval_id: null,
    })
    expect(creem.cancelCreemSubscription).not.toHaveBeenCalled()
  })

  it("un aviso repetido de la adhesión vieja no la vuelve a poner como proveedor", async () => {
    mockApiMP()
    const mem = montarSuscripcion(conMP({ payment_provider: "CREEM", creem_subscription_id: "sub_creem" }))

    const r = await handlePreApprovalNotification("pre-1")

    expect(r).toMatchObject({ status: "SKIPPED", reason: "preapproval_reemplazada_por_creem" })
    expect(mem.sub().payment_provider).toBe("CREEM")
    expect(creem.cancelCreemSubscription).not.toHaveBeenCalled()
  })

  it("un pago suelto aprobado antes de activar Creem se acredita sin cancelar Creem", async () => {
    mockApiMP({ external_reference: REF, date_approved: enDias(-3) })
    const mem = montarSuscripcion(
      conMP({
        payment_provider: "CREEM",
        creem_subscription_id: "sub_creem",
        mercadopago_preapproval_id: null,
        current_period_start: enDias(-1),
      })
    )

    const r = await handlePaymentNotification("999")

    expect(r.status).toBe("PROCESSED")
    expect(mem.sub().payment_provider).toBe("CREEM")
    expect(creem.cancelCreemSubscription).not.toHaveBeenCalled()
  })
})

describe("de Creem a MercadoPago", () => {
  const conCreem = (over: Record<string, unknown> = {}) => ({
    status: "ACTIVE",
    payment_provider: "CREEM",
    mercadopago_preapproval_id: null,
    mercadopago_preapproval_at: null,
    creem_subscription_id: "sub_creem",
    current_period_start: enDias(-10),
    current_period_end: enDias(20),
    ...over,
  })

  it("al autorizar la adhesión da de baja Creem", async () => {
    mockApiMP()
    const mem = montarSuscripcion(conCreem())

    const r = await handlePreApprovalNotification("pre-1")

    expect(r.status).toBe("PROCESSED")
    expect(creem.cancelCreemSubscription).toHaveBeenCalledWith("sub_creem", "immediate")
    expect(mem.sub()).toMatchObject({
      payment_provider: "MERCADOPAGO",
      mercadopago_preapproval_id: "pre-1",
      creem_subscription_id: null,
    })
  })

  it("al pagar por link también", async () => {
    mockApiMP({ external_reference: REF })
    const mem = montarSuscripcion(conCreem())

    await handlePaymentNotification("999")

    expect(creem.cancelCreemSubscription).toHaveBeenCalledWith("sub_creem", "immediate")
    expect(mem.sub()).toMatchObject({ payment_provider: "MERCADOPAGO", creem_subscription_id: null })
  })

  it("si Creem falla el pago queda registrado y pide revisión manual", async () => {
    mockApiMP({ external_reference: REF })
    creem.cancelCreemSubscription.mockRejectedValue(new Error("Creem cancel error (500)"))
    const mem = montarSuscripcion(conCreem())

    const r = await handlePaymentNotification("999")

    expect(r).toMatchObject({ status: "PROCESSED", requiresManualReview: true })
    expect(mem.pagos()).toHaveLength(1)
    expect(mem.sub()).toMatchObject({ status: "ACTIVE", creem_subscription_id: "sub_creem" })
  })

  it("si Creem igual renueva, el cobro cuenta, sigue en MercadoPago y se reintenta la baja", async () => {
    const mem = montarSuscripcion(
      conCreem({ payment_provider: "MERCADOPAGO", mercadopago_preapproval_id: "pre-1" })
    )

    const { body } = await eventoCreem("subscription.paid", enDias(30))

    expect(body.result.status).toBe("PROCESSED")
    expect(mem.pagos()).toHaveLength(1)
    expect(mp.cancelPreApproval).not.toHaveBeenCalled()
    expect(mem.sub()).toMatchObject({
      payment_provider: "MERCADOPAGO",
      mercadopago_preapproval_id: "pre-1",
      creem_subscription_id: null,
    })
  })

  it("un débito de una adhesión que no se conoce no cancela Creem: pide revisión", async () => {
    mockApiMP()
    const mem = montarSuscripcion(conCreem())

    const r = await handleAuthorizedPaymentNotification("ap-1")

    expect(r).toMatchObject({ status: "PROCESSED", requiresManualReview: true })
    expect(mem.sub().payment_provider).toBe("CREEM")
    expect(creem.cancelCreemSubscription).not.toHaveBeenCalled()
  })
})

describe("vencimiento al activar Creem", () => {
  const activa = (over: Record<string, unknown> = {}) => ({
    status: "ACTIVE",
    payment_provider: "MERCADOPAGO",
    mercadopago_preapproval_id: null,
    creem_subscription_id: null,
    billing_period: "YEARLY",
    plan_id: "plan-viejo",
    ...over,
  })

  it("conserva un anual ya pago por MercadoPago", async () => {
    const fin = enDias(300)
    const mem = montarSuscripcion(activa({ current_period_end: fin }))

    await eventoCreem("subscription.paid", enDias(30))

    expect(mem.sub().current_period_end).toBe(fin)
    // Cambia de plan y de período igual: conservar la fecha no impide bajar.
    expect(mem.sub()).toMatchObject({ plan_id: "plan1", billing_period: "MONTHLY" })
    // El pago guarda el período que de verdad cobró Creem.
    expect(new Date(mem.pagos()[0].period_end).getTime()).toBeLessThan(new Date(enDias(31)).getTime())
  })

  it("la renovación normal usa la fecha de Creem, sin sumar tiempo", async () => {
    const fin = enDias(30)
    const mem = montarSuscripcion(
      activa({ payment_provider: "CREEM", creem_subscription_id: "sub_creem", current_period_end: enDias(1) })
    )

    await eventoCreem("subscription.paid", fin)

    expect(mem.sub().current_period_end).toBe(fin)
  })

  it("el vencimiento del plan Free (sin proveedor de pago) no se hereda", async () => {
    const fin = enDias(30)
    const mem = montarSuscripcion(activa({ payment_provider: null, current_period_end: enDias(36500) }))

    await eventoCreem("subscription.paid", fin)

    expect(mem.sub().current_period_end).toBe(fin)
  })

  it("si Creem no puede cobrar la renovación, el anual que se conservó sigue vigente", async () => {
    const fin = enDias(300)
    const mem = montarSuscripcion(
      activa({ payment_provider: "CREEM", creem_subscription_id: "sub_creem", current_period_end: fin })
    )

    const { body } = await eventoCreem("subscription.expired", enDias(-1))

    expect(body.result).toMatchObject({ status: "SKIPPED", reason: "periodo_pago_por_otro_medio" })
    expect(mem.sub()).toMatchObject({ status: "ACTIVE", current_period_end: fin })
  })

  it("sin otro pago que lo cubra, el cobro fallido de Creem la deja en PAST_DUE", async () => {
    const mem = montarSuscripcion(
      activa({ payment_provider: "CREEM", creem_subscription_id: "sub_creem", current_period_end: enDias(0.2) })
    )

    await eventoCreem("subscription.expired", enDias(0))

    expect(mem.sub().status).toBe("PAST_DUE")
  })

  it("devolver el mes de Creem no recorta el anual que se conservó", async () => {
    const fin = enDias(300)
    const mem = montarSuscripcion(activa({ current_period_end: fin }))
    await eventoCreem("subscription.paid", enDias(30))

    await eventoCreem("refund.created", enDias(30), {
      id: "ref1",
      refund_amount: 1400,
      transaction: { id: "t1", amount_paid: 1400, subscription: "sub_creem", period_end: mem.pagos()[0].period_end },
      subscription: { id: "sub_creem" },
    })

    expect(mem.pagos()[0].status).toBe("REFUNDED")
    expect(mem.sub()).toMatchObject({ status: "ACTIVE", current_period_end: fin })
  })

  it("devolver el anual de MercadoPago deja solo lo pago por Creem", async () => {
    const fin = enDias(300)
    const finCreem = enDias(30)
    const mem = montarSuscripcion(activa({ current_period_end: fin }), [
      {
        id: "pago-anual",
        organization_id: "o1",
        payment_provider: "MERCADOPAGO",
        provider_payment_id: "999",
        status: "SUCCEEDED",
        period_start: enDias(-65),
        period_end: fin,
      },
    ])
    await eventoCreem("subscription.paid", finCreem)
    expect(mem.sub().current_period_end).toBe(fin)

    mockApiMP({ status: "refunded" })
    await handlePaymentNotification("999")

    expect(mem.sub()).toMatchObject({ status: "ACTIVE", payment_provider: "CREEM", current_period_end: finCreem })
  })
})
