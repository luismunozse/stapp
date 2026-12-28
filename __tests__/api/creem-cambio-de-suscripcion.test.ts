// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { parseResponse } from "./helpers"
import { montarSuscripcion } from "../helpers/suscripcion-memoria"

/**
 * Contratar de nuevo en Creem (de mensual a anual, o después de un cobro
 * rechazado) crea una suscripción aparte: la anterior sigue viva y cobrando si
 * no se la da de baja.
 */
const creem = vi.hoisted(() => ({
  cancelCreemSubscription: vi.fn(),
  fechaDeAltaEnCreem: vi.fn(),
  verifyCreemSignature: vi.fn(() => true),
}))
const log = vi.hoisted(() => ({ beginWebhookEvent: vi.fn(), finishWebhookEvent: vi.fn() }))
vi.mock("@/lib/mercadopago", () => ({ cancelPreApproval: vi.fn(), getPreApproval: vi.fn() }))
vi.mock("@/lib/creem", () => creem)
vi.mock("@/lib/webhook-log", () => log)

import { POST } from "@/app/api/creem/webhook/route"

const DIA = 86_400_000
const enDias = (n: number) => new Date(Date.now() + n * DIA).toISOString()

/** Alta de cada suscripción en Creem: la mensual es la vieja, la anual la nueva. */
const ALTA: Record<string, string> = { sub_mensual: enDias(-40), sub_anual: enDias(-0.01) }

const mandar = async (eventType: string, object: Record<string, unknown>) =>
  (
    await parseResponse(
      await POST(
        new NextRequest("http://localhost/api/creem/webhook", {
          method: "POST",
          headers: { "creem-signature": "ok" },
          body: JSON.stringify({ id: "evt1", eventType, object }),
        })
      )
    )
  ).body.result

const aviso = (tipo: string, id: "sub_mensual" | "sub_anual", fin: string, over: Record<string, unknown> = {}) =>
  mandar(tipo, {
    id,
    created_at: ALTA[id],
    metadata: {
      organization_id: "o1",
      plan_slug: "profesional",
      billing_period: id === "sub_anual" ? "YEARLY" : "MONTHLY",
    },
    product: { id: "p1", price: id === "sub_anual" ? 10700 : 1400, currency: "USD" },
    current_period_end_date: fin,
    ...over,
  })


const guardada = (id: string | null, over: Record<string, unknown> = {}) => ({
  status: "ACTIVE",
  payment_provider: "CREEM",
  billing_period: id === "sub_mensual" ? "MONTHLY" : "YEARLY",
  mercadopago_preapproval_id: null,
  creem_subscription_id: id,
  current_period_start: enDias(-10),
  current_period_end: id === "sub_mensual" ? enDias(10) : enDias(365),
  cancel_at_period_end: false,
  canceled_at: null,
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  creem.cancelCreemSubscription.mockResolvedValue(undefined)
  creem.fechaDeAltaEnCreem.mockImplementation(async (id: string) => (ALTA[id] ? new Date(ALTA[id]) : null))
  log.beginWebhookEvent.mockResolvedValue({ id: "we1" })
  for (const nivel of ["log", "warn", "error"] as const) vi.spyOn(console, nivel).mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe("contratar otra suscripción de Creem", () => {
  it.each(["subscription.active", "subscription.paid"])("%s de la nueva da de baja la anterior en el momento", async (tipo) => {
    const mem = montarSuscripcion(guardada("sub_mensual"))

    const r = await aviso(tipo, "sub_anual", enDias(365))

    expect(r.status).toBe("PROCESSED")
    expect(creem.cancelCreemSubscription).toHaveBeenCalledTimes(1)
    expect(creem.cancelCreemSubscription).toHaveBeenCalledWith("sub_mensual", "immediate")
    expect(mem.sub()).toMatchObject({ creem_subscription_id: "sub_anual", billing_period: "YEARLY" })
  })

  it("checkout.completed también", async () => {
    const mem = montarSuscripcion(guardada("sub_mensual"))

    await mandar("checkout.completed", {
      id: "ch1",
      metadata: { organization_id: "o1", plan_slug: "profesional", billing_period: "YEARLY" },
      product: { id: "p1" },
      subscription: { id: "sub_anual", created_at: ALTA.sub_anual },
    })

    expect(creem.cancelCreemSubscription).toHaveBeenCalledWith("sub_mensual", "immediate")
    expect(mem.sub().creem_subscription_id).toBe("sub_anual")
  })

  it("con el cobro anterior rechazado (PAST_DUE) corta los reintentos de la vieja", async () => {
    const mem = montarSuscripcion(guardada("sub_mensual", { status: "PAST_DUE", current_period_end: enDias(-3) }))

    await aviso("subscription.paid", "sub_anual", enDias(365))

    expect(creem.cancelCreemSubscription).toHaveBeenCalledWith("sub_mensual", "immediate")
    expect(mem.sub()).toMatchObject({ status: "ACTIVE", creem_subscription_id: "sub_anual" })
  })

  it("la baja se pide con el pago nuevo ya registrado", async () => {
    const mem = montarSuscripcion(guardada("sub_mensual"))
    creem.cancelCreemSubscription.mockImplementation(async () => {
      expect(mem.pagos()).toHaveLength(1)
    })

    await aviso("subscription.paid", "sub_anual", enDias(365))

    expect(creem.cancelCreemSubscription).toHaveBeenCalled()
  })

  it("la renovación normal no cancela nada", async () => {
    const mem = montarSuscripcion(guardada("sub_mensual"))

    const r = await aviso("subscription.paid", "sub_mensual", enDias(30))

    expect(r.status).toBe("PROCESSED")
    expect(creem.cancelCreemSubscription).not.toHaveBeenCalled()
    expect(creem.fechaDeAltaEnCreem).not.toHaveBeenCalled()
    expect(mem.pagos()).toHaveLength(1)
  })
})

describe("si la baja falla", () => {
  it("el pago queda y el evento va a revisión manual con el id de la que sigue viva", async () => {
    creem.cancelCreemSubscription.mockRejectedValue(new Error("Creem cancel error (500)"))
    const mem = montarSuscripcion(guardada("sub_mensual"))

    const r = await aviso("subscription.paid", "sub_anual", enDias(365))

    expect(r).toMatchObject({ status: "PROCESSED", requiresManualReview: true })
    expect(r.reason).toContain("sub_mensual")
    expect(mem.pagos()).toHaveLength(1)
    expect(mem.sub()).toMatchObject({ status: "ACTIVE", creem_subscription_id: "sub_anual" })
  })
})

describe("avisos tardíos de la suscripción anterior", () => {
  it("si igual cobró, el pago cuenta, la nueva sigue vigente y se reintenta la baja", async () => {
    const fin = enDias(365)
    const mem = montarSuscripcion(guardada("sub_anual", { current_period_end: fin }))

    const r = await aviso("subscription.paid", "sub_mensual", enDias(30))

    expect(r.status).toBe("PROCESSED")
    expect(mem.pagos()).toHaveLength(1)
    expect(creem.cancelCreemSubscription).toHaveBeenCalledTimes(1)
    expect(creem.cancelCreemSubscription).toHaveBeenCalledWith("sub_mensual", "immediate")
    expect(mem.sub()).toMatchObject({
      creem_subscription_id: "sub_anual",
      billing_period: "YEARLY",
      current_period_end: fin,
    })
  })

  it("si cubre más tiempo que la vigente, ese tiempo se acredita", async () => {
    const fin = enDias(60)
    const mem = montarSuscripcion(guardada("sub_anual", { current_period_end: enDias(5) }))

    await aviso("subscription.paid", "sub_mensual", fin)

    expect(mem.sub()).toMatchObject({ creem_subscription_id: "sub_anual", current_period_end: fin })
  })

  it("no revive el débito de quien ya canceló la nueva", async () => {
    const mem = montarSuscripcion(guardada("sub_anual", { cancel_at_period_end: true, canceled_at: enDias(-1) }))

    await aviso("subscription.active", "sub_mensual", enDias(30))

    expect(mem.sub()).toMatchObject({ cancel_at_period_end: true, creem_subscription_id: "sub_anual" })
    expect(creem.cancelCreemSubscription).toHaveBeenCalledWith("sub_mensual", "immediate")
  })

  it("si la vigente está impaga y la otra es la que cobró, queda la que cobró", async () => {
    const mem = montarSuscripcion(guardada("sub_anual", { status: "PAST_DUE", current_period_end: enDias(-5) }))

    await aviso("subscription.paid", "sub_mensual", enDias(30))

    expect(mem.sub()).toMatchObject({ status: "ACTIVE", creem_subscription_id: "sub_mensual" })
    expect(creem.cancelCreemSubscription).toHaveBeenCalledWith("sub_anual", "immediate")
  })

  it("sin poder saber cuál es más nueva no cancela ninguna y el aviso siguiente lo resuelve", async () => {
    creem.fechaDeAltaEnCreem.mockRejectedValueOnce(new Error("timeout"))
    const fin = enDias(365)
    const mem = montarSuscripcion(guardada("sub_mensual"))

    const r = await aviso("subscription.paid", "sub_anual", fin)

    expect(r).toMatchObject({ status: "PROCESSED", requiresManualReview: true })
    expect(mem.pagos()).toHaveLength(1)
    expect(mem.sub()).toMatchObject({ creem_subscription_id: "sub_mensual", current_period_end: fin })
    expect(creem.cancelCreemSubscription).not.toHaveBeenCalled()

    await aviso("subscription.active", "sub_anual", fin)

    expect(creem.cancelCreemSubscription).toHaveBeenCalledWith("sub_mensual", "immediate")
    expect(mem.sub()).toMatchObject({ creem_subscription_id: "sub_anual", billing_period: "YEARLY" })
  })

  it("una guardada que Creem no conoce (sandbox) no compite con la nueva", async () => {
    const mem = montarSuscripcion(guardada("sub_de_prueba"))

    await aviso("subscription.paid", "sub_anual", enDias(365))

    expect(mem.sub().creem_subscription_id).toBe("sub_anual")
  })

  it("la baja de la anterior no marca para cancelar un plan que se pagó una sola vez", async () => {
    const mem = montarSuscripcion(guardada(null))

    const r = await aviso("subscription.canceled", "sub_mensual", enDias(10))

    expect(r).toMatchObject({ status: "SKIPPED", reason: "creem_subscription_no_vigente" })
    expect(mem.sub().cancel_at_period_end).toBe(false)
  })
})
