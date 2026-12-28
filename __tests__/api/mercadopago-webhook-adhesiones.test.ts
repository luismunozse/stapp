import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createChainMock, mockSupabaseFrom } from "./helpers"

import {
  handleAuthorizedPaymentNotification,
  handlePreApprovalNotification,
} from "@/app/api/mercadopago/webhook/route"

/**
 * Auditoría 2026-12-09, hallazgo 2.12 y bajos de suscripciones.
 *
 * 2.12: al adherir de nuevo (otro plan, otra tarjeta) la adhesión anterior
 * seguía viva en MercadoPago. Debitaban las dos y "Cancelar" solo cortaba la
 * última.
 */
const REF = JSON.stringify({
  organization_id: "org-1",
  billing_period: "MONTHLY",
  plan_id: "plan-pro",
  plan_slug: "profesional",
})

const ORG_ACTIVA = () => createChainMock({ id: "org-1", activo: true, deleted_at: null }, null)

const subGuardada = (over: Record<string, unknown> = {}) => ({
  id: "sub-1",
  status: "ACTIVE",
  payment_provider: "MERCADOPAGO",
  mercadopago_preapproval_id: "pre-vieja",
  mercadopago_preapproval_at: "2026-11-01T00:00:00.000Z",
  current_period_end: null,
  canceled_at: null,
  ...over,
})

type Llamada = { url: string; method: string; body?: string }

/** fetch a la API de MercadoPago, por método + URL. Devuelve el registro de llamadas. */
function mockMP(rutas: Record<string, { status?: number; json?: unknown } | (() => never)>) {
  const llamadas: Llamada[] = []
  global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    llamadas.push({ url, method, body: init?.body as string | undefined })
    const ruta = rutas[`${method} ${url.replace("https://api.mercadopago.com", "")}`]
    if (!ruta) return new Response("not mocked", { status: 599 })
    if (typeof ruta === "function") return ruta()
    return new Response(JSON.stringify(ruta.json ?? {}), { status: ruta.status ?? 200 })
  }) as never
  return llamadas
}

describe("adhesiones al débito automático (auditoría 2.12)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it("al autorizar una adhesión nueva da de baja la anterior en MercadoPago", async () => {
    const llamadas = mockMP({
      "GET /preapproval/pre-nueva": { json: { id: "pre-nueva", status: "authorized", external_reference: REF } },
      "PUT /preapproval/pre-vieja": { json: { id: "pre-vieja", status: "cancelled" } },
    })
    const subs = createChainMock(subGuardada(), null)
    mockSupabaseFrom({ subscriptions: subs, organizations: ORG_ACTIVA() })

    const r = await handlePreApprovalNotification("pre-nueva")

    expect(r).toMatchObject({ status: "PROCESSED" })
    const baja = llamadas.find((l) => l.method === "PUT")
    expect(baja?.url).toBe("https://api.mercadopago.com/preapproval/pre-vieja")
    expect(JSON.parse(baja!.body!)).toEqual({ status: "cancelled" })
    expect(subs.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "ACTIVE", mercadopago_preapproval_id: "pre-nueva" })
    )
  })

  it("si MercadoPago está caído al dar de baja la anterior, no guarda la nueva y pide reintento", async () => {
    mockMP({
      "GET /preapproval/pre-nueva": { json: { id: "pre-nueva", status: "authorized", external_reference: REF } },
      "PUT /preapproval/pre-vieja": { status: 503 },
    })
    const subs = createChainMock(subGuardada(), null)
    mockSupabaseFrom({ subscriptions: subs, organizations: ORG_ACTIVA() })

    // Si guardara la nueva, el id de la vieja se pierde y ya nadie la cancela.
    await expect(handlePreApprovalNotification("pre-nueva")).rejects.toThrow(/adhesion anterior/)
    expect(subs.update).not.toHaveBeenCalled()
  })

  it("si MercadoPago rechaza la baja (4xx) activa igual y lo deja marcado para revisar", async () => {
    mockMP({
      "GET /preapproval/pre-nueva": { json: { id: "pre-nueva", status: "authorized", external_reference: REF } },
      "PUT /preapproval/pre-vieja": { status: 400 },
      "GET /preapproval/pre-vieja": { json: { id: "pre-vieja", status: "authorized" } },
    })
    const subs = createChainMock(subGuardada(), null)
    mockSupabaseFrom({ subscriptions: subs, organizations: ORG_ACTIVA() })

    const r = await handlePreApprovalNotification("pre-nueva")

    expect(r).toMatchObject({ status: "PROCESSED", reason: "adhesion_anterior_sin_cancelar" })
    expect(subs.update).toHaveBeenCalledWith(
      expect.objectContaining({ mercadopago_preapproval_id: "pre-nueva" })
    )
  })

  it("un 4xx porque la anterior ya estaba cancelada no es un problema", async () => {
    mockMP({
      "GET /preapproval/pre-nueva": { json: { id: "pre-nueva", status: "authorized", external_reference: REF } },
      "PUT /preapproval/pre-vieja": { status: 400 },
      "GET /preapproval/pre-vieja": { json: { id: "pre-vieja", status: "cancelled" } },
    })
    const subs = createChainMock(subGuardada(), null)
    mockSupabaseFrom({ subscriptions: subs, organizations: ORG_ACTIVA() })

    const r = await handlePreApprovalNotification("pre-nueva")

    expect(r.status).toBe("PROCESSED")
    expect(r.reason).toBeUndefined()
  })

  it("un aviso repetido de la misma adhesión no cancela nada", async () => {
    const llamadas = mockMP({
      "GET /preapproval/pre-vieja": { json: { id: "pre-vieja", status: "authorized", external_reference: REF } },
    })
    mockSupabaseFrom({ subscriptions: createChainMock(subGuardada(), null), organizations: ORG_ACTIVA() })

    await handlePreApprovalNotification("pre-vieja")

    expect(llamadas.filter((l) => l.method === "PUT")).toEqual([])
  })

  it("un cobro de una adhesión ya reemplazada la da de baja para que no vuelva a debitar", async () => {
    const llamadas = mockMP({
      "GET /authorized_payments/ap-1": {
        json: { id: "ap-1", status: "processed", payment: { id: 999 }, preapproval_id: "pre-vieja" },
      },
      // Creada ANTES de que se autorizara la vigente.
      "GET /preapproval/pre-vieja": {
        json: { id: "pre-vieja", status: "authorized", date_created: "2026-09-01T00:00:00.000Z", external_reference: REF },
      },
      "PUT /preapproval/pre-vieja": { json: { status: "cancelled" } },
      "GET /v1/payments/999": {
        json: { id: 999, status: "approved", transaction_amount: 100, date_approved: new Date().toISOString() },
      },
    })
    mockSupabaseFrom({
      subscriptions: createChainMock(
        subGuardada({ mercadopago_preapproval_id: "pre-nueva", mercadopago_preapproval_at: "2026-11-01T00:00:00.000Z" }),
        null
      ),
      organizations: ORG_ACTIVA(),
      subscription_payments: createChainMock(null, null),
      plans: createChainMock({ id: "plan-pro", slug: "profesional" }, null),
    })

    const r = await handleAuthorizedPaymentNotification("ap-1")

    // La plata entró: el pago se acredita igual.
    expect(r.status).toBe("PROCESSED")
    expect(llamadas.some((l) => l.method === "PUT" && l.url.endsWith("/preapproval/pre-vieja"))).toBe(true)
  })

  it("un cobro de la adhesión vigente, o de una más nueva que la guardada, no cancela nada", async () => {
    const llamadas = mockMP({
      "GET /authorized_payments/ap-1": {
        json: { id: "ap-1", status: "processed", payment: { id: 999 }, preapproval_id: "pre-otra" },
      },
      // Creada DESPUÉS de la guardada: puede ser una alta cuyo aviso se perdió.
      "GET /preapproval/pre-otra": {
        json: { id: "pre-otra", status: "authorized", date_created: "2026-12-01T00:00:00.000Z", external_reference: REF },
      },
      "GET /v1/payments/999": {
        json: { id: 999, status: "approved", transaction_amount: 100, date_approved: new Date().toISOString() },
      },
    })
    mockSupabaseFrom({
      subscriptions: createChainMock(subGuardada(), null),
      organizations: ORG_ACTIVA(),
      subscription_payments: createChainMock(null, null),
      plans: createChainMock({ id: "plan-pro", slug: "profesional" }, null),
    })

    await handleAuthorizedPaymentNotification("ap-1")

    expect(llamadas.filter((l) => l.method === "PUT")).toEqual([])
  })
})

describe("bajas y pausas de adhesiones", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  const enUnMes = () => new Date(Date.now() + 30 * 86400000).toISOString()

  it("la baja de una adhesión que nunca se autorizó no cancela el plan de quien paga por link", async () => {
    // El taller abrió el checkout de adhesión y lo abandonó: MercadoPago la
    // vence sola y avisa "cancelled". La suscripción no tiene adhesión guardada.
    mockMP({
      "GET /preapproval/pre-abandonada": {
        json: { id: "pre-abandonada", status: "cancelled", external_reference: REF },
      },
    })
    const subs = createChainMock(
      subGuardada({ mercadopago_preapproval_id: null, current_period_end: enUnMes() }),
      null
    )
    mockSupabaseFrom({ subscriptions: subs, organizations: ORG_ACTIVA() })

    const r = await handlePreApprovalNotification("pre-abandonada")

    expect(r).toMatchObject({ status: "SKIPPED", reason: "preapproval_no_vigente" })
    expect(subs.update).not.toHaveBeenCalled()
  })

  it("la baja de la adhesión vigente deja de guardarla (no más 'con débito automático')", async () => {
    mockMP({
      "GET /preapproval/pre-vieja": { json: { id: "pre-vieja", status: "cancelled", external_reference: REF } },
    })
    const subs = createChainMock(subGuardada({ current_period_end: enUnMes() }), null)
    mockSupabaseFrom({ subscriptions: subs, organizations: ORG_ACTIVA() })

    const r = await handlePreApprovalNotification("pre-vieja")

    expect(r.status).toBe("PROCESSED")
    expect(subs.update).toHaveBeenCalledWith(
      expect.objectContaining({
        cancel_at_period_end: true,
        mercadopago_preapproval_id: null,
        mercadopago_preapproval_at: null,
      })
    )
    // Sigue ACTIVE hasta el fin de lo pagado.
    expect(subs.update.mock.calls[0][0]).not.toHaveProperty("status")
  })

  describe("baja de la adhesión vigente sin período pago por delante", () => {
    const baja = () =>
      mockMP({
        "GET /preapproval/pre-vieja": { json: { id: "pre-vieja", status: "cancelled", external_reference: REF } },
      })

    it.each([
      ["vencida, en gracia", { current_period_end: new Date(Date.now() - 86400000).toISOString() }],
      ["sin primer cobro", { current_period_end: null }],
      ["con el pago pendiente", { status: "PAST_DUE", current_period_end: new Date(Date.now() - 86400000).toISOString() }],
    ])("%s: pasa al plan Free, no queda bloqueada", async (_caso, over) => {
      baja()
      const subs = createChainMock(subGuardada(over), null)
      mockSupabaseFrom({ subscriptions: subs, organizations: ORG_ACTIVA(), plans: createChainMock({ id: "plan-free" }) })

      const r = await handlePreApprovalNotification("pre-vieja")

      expect(r.status).toBe("PROCESSED")
      expect(subs.update).toHaveBeenCalledTimes(1)
      expect(subs.update).toHaveBeenCalledWith(
        expect.objectContaining({
          plan_id: "plan-free",
          status: "ACTIVE",
          payment_provider: null,
          current_period_end: null,
          cancel_at_period_end: false,
          mercadopago_preapproval_id: null,
          canceled_at: expect.any(String),
        })
      )
      expect(subs.neq).toHaveBeenCalledWith("status", "CANCELED")
    })

    it("no desbloquea a quien el superadmin canceló de inmediato", async () => {
      baja()
      const subs = createChainMock(subGuardada({ status: "CANCELED" }), null)
      mockSupabaseFrom({ subscriptions: subs, organizations: ORG_ACTIVA(), plans: createChainMock({ id: "plan-free" }) })

      await handlePreApprovalNotification("pre-vieja")

      expect(subs.update).toHaveBeenCalledTimes(1)
      expect(subs.update).toHaveBeenCalledWith({
        mercadopago_preapproval_id: null,
        mercadopago_preapproval_at: null,
      })
    })

    it("si justo entró un pago no lo pisa: falla, para que MercadoPago reintente", async () => {
      baja()
      const subs = createChainMock(subGuardada(), null)
      const escritura = createChainMock([])
      subs.update.mockReturnValue(escritura)
      mockSupabaseFrom({ subscriptions: subs, organizations: ORG_ACTIVA(), plans: createChainMock({ id: "plan-free" }) })

      await expect(handlePreApprovalNotification("pre-vieja")).rejects.toThrow(/cambió/)
      expect(escritura.or).toHaveBeenCalledWith(
        expect.stringMatching(/^status\.neq\.ACTIVE,current_period_end\.is\.null,current_period_end\.lte\./)
      )
      expect(escritura.eq).toHaveBeenCalledWith("mercadopago_preapproval_id", "pre-vieja")
    })

    it("sin plan Free activo falla, para que MercadoPago reintente", async () => {
      baja()
      const subs = createChainMock(subGuardada(), null)
      mockSupabaseFrom({ subscriptions: subs, organizations: ORG_ACTIVA(), plans: createChainMock(null) })

      await expect(handlePreApprovalNotification("pre-vieja")).rejects.toThrow(/Free/)
      expect(subs.update).not.toHaveBeenCalled()
    })
  })

  it("pausar la adhesión con período pago por delante no corta el acceso", async () => {
    mockMP({
      "GET /preapproval/pre-vieja": { json: { id: "pre-vieja", status: "paused", external_reference: REF } },
    })
    const subs = createChainMock(subGuardada({ current_period_end: enUnMes() }), null)
    mockSupabaseFrom({ subscriptions: subs, organizations: ORG_ACTIVA() })

    const r = await handlePreApprovalNotification("pre-vieja")

    expect(r).toMatchObject({ status: "SKIPPED", reason: "preapproval_pausada_periodo_vigente" })
    expect(subs.update).not.toHaveBeenCalled()
  })

  it("la baja de la adhesión de una suscripción que el superadmin pasó a MANUAL no la marca cancelada", async () => {
    mockMP({
      "GET /preapproval/pre-vieja": { json: { id: "pre-vieja", status: "cancelled", external_reference: REF } },
    })
    const subs = createChainMock(
      subGuardada({ payment_provider: "MANUAL", current_period_end: enUnMes() }),
      null
    )
    mockSupabaseFrom({ subscriptions: subs, organizations: ORG_ACTIVA() })

    const r = await handlePreApprovalNotification("pre-vieja")

    expect(r).toMatchObject({ status: "SKIPPED", reason: "preapproval_de_otro_proveedor" })
    expect(subs.update).toHaveBeenCalledTimes(1)
    expect(subs.update).toHaveBeenCalledWith({
      mercadopago_preapproval_id: null,
      mercadopago_preapproval_at: null,
    })
  })

  it("si MercadoPago no responde al consultar la adhesión, falla para que reintente (antes se perdía)", async () => {
    mockMP({ "GET /preapproval/pre-1": { status: 500 } })
    mockSupabaseFrom({ subscriptions: createChainMock(null, null), organizations: ORG_ACTIVA() })

    await expect(handlePreApprovalNotification("pre-1")).rejects.toThrow(/MP API error/)
  })

  it("una adhesión que no existe (404) se descarta sin pedir reintento", async () => {
    mockMP({ "GET /preapproval/pre-1": { status: 404 } })
    mockSupabaseFrom({ subscriptions: createChainMock(null, null), organizations: ORG_ACTIVA() })

    await expect(handlePreApprovalNotification("pre-1")).resolves.toMatchObject({
      status: "SKIPPED",
      reason: "preapproval_not_found",
    })
  })

  it("si falla la escritura de la suscripción, falla el aviso (antes respondía PROCESSED)", async () => {
    mockMP({
      "GET /preapproval/pre-1": { json: { id: "pre-1", status: "authorized", external_reference: REF } },
    })
    const subs = createChainMock(null, null)
    subs.update.mockReturnValue(createChainMock(null, { message: "db caída" }))
    mockSupabaseFrom({ subscriptions: subs, organizations: ORG_ACTIVA() })

    await expect(handlePreApprovalNotification("pre-1")).rejects.toMatchObject({ message: "db caída" })
  })
})
