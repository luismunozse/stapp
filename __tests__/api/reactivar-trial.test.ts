import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createChainMock, mockAuthError, mockAuthSuccess, mockSupabaseFrom, parseResponse } from "./helpers"

import { POST } from "@/app/api/reactivar-trial/route"

/**
 * Auditoría 2026-12-09, hallazgo 3.22: el mail promete "7 días más", pero si el
 * usuario ya había entrado al panel con el trial vencido, hasValidAccess lo
 * había pasado al plan Free (ACTIVE) y el enlace respondía "tu cuenta ya está
 * activa" sin extender nada.
 */
const AHORA = new Date("2027-02-10T12:00:00.000Z")
const hace = (dias: number) => new Date(AHORA.getTime() - dias * 86400000).toISOString()

function mockTablas(sub: unknown, opts: { usadas?: number; filasActualizadas?: unknown[] } = {}) {
  const subscriptions = createChainMock(sub, null)
  // El UPDATE devuelve las filas que tocó; la lectura inicial, la suscripción.
  subscriptions.update.mockReturnValue(createChainMock(opts.filasActualizadas ?? [{ id: "sub-1" }], null))
  const extensiones = createChainMock({ id: "ext-1" }, null, opts.usadas ?? 0)
  const plans = createChainMock({ id: "plan-pro" }, null)
  mockSupabaseFrom({ subscriptions, trial_extensions: extensiones, plans })
  return { subscriptions, extensiones, plans }
}

describe("POST /api/reactivar-trial", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(AHORA)
    mockAuthSuccess()
  })
  afterEach(() => vi.useRealTimers())

  it("sin sesión responde 401", async () => {
    mockAuthError()
    expect((await POST()).status).toBe(401)
  })

  it("trial vencido que sigue TRIALING: extiende 7 días sin tocar el plan", async () => {
    const { subscriptions, extensiones } = mockTablas({
      id: "sub-1",
      status: "TRIALING",
      trial_end: hace(2),
      payment_provider: null,
      plans: { tipo: "PREMIUM" },
    })

    const { status, body } = await parseResponse(await POST())

    expect(status).toBe(200)
    expect(body).toMatchObject({ success: true, daysExtended: 7 })
    const escrito = subscriptions.update.mock.calls[0][0]
    expect(escrito).toMatchObject({ status: "TRIALING", trial_end: hace(-7) })
    expect(escrito).not.toHaveProperty("plan_id")
    expect(extensiones.insert).toHaveBeenCalledWith(
      expect.objectContaining({ organization_id: "org-1", dias_extendidos: 7 })
    )
  })

  it("ya entró al panel y quedó en Free: le devuelve la prueba con el plan Profesional (3.22)", async () => {
    const { subscriptions, plans } = mockTablas({
      id: "sub-1",
      status: "ACTIVE",
      trial_end: hace(2),
      payment_provider: null,
      plans: { tipo: "FREE" },
    })

    const { status, body } = await parseResponse(await POST())

    expect(status).toBe(200)
    expect(body).toMatchObject({ success: true, daysExtended: 7 })
    expect(body.alreadyActive).toBeUndefined()
    expect(plans.eq).toHaveBeenCalledWith("slug", "profesional")
    expect(subscriptions.update).toHaveBeenCalledWith({
      status: "TRIALING",
      trial_end: hace(-7),
      plan_id: "plan-pro",
    })
  })

  it("una suscripción paga no se convierte en trial", async () => {
    const { subscriptions, extensiones } = mockTablas({
      id: "sub-1",
      status: "ACTIVE",
      trial_end: hace(40),
      payment_provider: "MERCADOPAGO",
      plans: { tipo: "PREMIUM" },
    })

    const { body } = await parseResponse(await POST())

    expect(body).toMatchObject({ success: true, alreadyActive: true })
    expect(subscriptions.update).not.toHaveBeenCalled()
    expect(extensiones.insert).not.toHaveBeenCalled()
  })

  it("un plan Free que nunca tuvo prueba no recibe una", async () => {
    const { subscriptions } = mockTablas({
      id: "sub-1",
      status: "ACTIVE",
      trial_end: null,
      payment_provider: null,
      plans: { tipo: "FREE" },
    })

    const { body } = await parseResponse(await POST())

    expect(body).toMatchObject({ alreadyActive: true })
    expect(subscriptions.update).not.toHaveBeenCalled()
  })

  it("el enlace sirve una sola vez, también para el que quedó en Free", async () => {
    const { subscriptions, extensiones } = mockTablas(
      { id: "sub-1", status: "ACTIVE", trial_end: hace(20), payment_provider: null, plans: { tipo: "FREE" } },
      { usadas: 1 }
    )

    const { body } = await parseResponse(await POST())

    expect(body).toMatchObject({ success: false, maxReached: true })
    expect(subscriptions.update).not.toHaveBeenCalled()
    expect(extensiones.insert).not.toHaveBeenCalled()
  })

  it("si entre la lectura y la escritura entró un pago, no pisa nada ni gasta el intento", async () => {
    const { extensiones } = mockTablas(
      { id: "sub-1", status: "ACTIVE", trial_end: hace(2), payment_provider: null, plans: { tipo: "FREE" } },
      { filasActualizadas: [] }
    )

    const { body } = await parseResponse(await POST())

    expect(body).toMatchObject({ success: true, alreadyActive: true })
    expect(extensiones.delete).toHaveBeenCalled()
  })
})
