import { describe, it, expect, vi, beforeEach } from "vitest"
import { createChainMock, mockSupabaseFrom } from "../api/helpers"
import { hasValidAccess } from "@/lib/subscriptions"

const PLAN_PRO = { id: "plan-pro", nombre: "Profesional", tipo: "PREMIUM", slug: "profesional", features: [] }

function sub(over: Record<string, unknown>) {
  return createChainMock({
    id: "sub-1",
    status: "ACTIVE",
    billing_period: "MONTHLY",
    payment_provider: "MERCADOPAGO",
    mercadopago_preapproval_id: "pre-1",
    trial_end: null,
    cancel_at_period_end: false,
    plans: PLAN_PRO,
    ...over,
  })
}

const futuro = () => new Date(Date.now() + 5 * 86400_000).toISOString()
const pasado = () => new Date(Date.now() - 86400_000).toISOString()
const pasadoSinGracia = () => new Date(Date.now() - 13 * 86400_000).toISOString()

describe("hasValidAccess — suscripcion cancelada por el taller", () => {
  beforeEach(() => vi.clearAllMocks())

  it("mantiene el acceso hasta el fin del periodo pago", async () => {
    const subs = sub({ current_period_end: futuro(), cancel_at_period_end: true })
    mockSupabaseFrom({ subscriptions: subs, organizations: createChainMock({ slug: "taller" }) })
    const r = await hasValidAccess("org-1")
    expect(r.hasAccess).toBe(true)
    expect(subs.update).not.toHaveBeenCalled()
  })

  const EN_FREE = {
    plan_id: "plan-free",
    status: "ACTIVE",
    payment_provider: null,
    billing_period: null,
    current_period_end: null,
    cancel_at_period_end: false,
    mercadopago_preapproval_id: null,
    mercadopago_preapproval_at: null,
  }
  const montar = (subs: ReturnType<typeof createChainMock>) =>
    mockSupabaseFrom({
      subscriptions: subs,
      organizations: createChainMock({ slug: "taller" }),
      plans: createChainMock({ id: "plan-free" }),
    })

  it("al vencer el periodo pasa al plan Free y sigue entrando", async () => {
    const subs = sub({ current_period_end: pasado(), cancel_at_period_end: true })
    montar(subs)
    const r = await hasValidAccess("org-1")
    expect(r.hasAccess).toBe(true)
    expect(subs.update).toHaveBeenCalledTimes(1)
    expect(subs.update).toHaveBeenCalledWith(expect.objectContaining(EN_FREE))
  })

  it("la baja a Free no pisa a quien pago entre la lectura y la escritura", async () => {
    const subs = sub({ current_period_end: pasado(), cancel_at_period_end: true })
    montar(subs)
    await hasValidAccess("org-1")
    expect(subs.eq).toHaveBeenCalledWith("status", "ACTIVE")
    expect(subs.eq).toHaveBeenCalledWith("cancel_at_period_end", true)
    expect(subs.lte).toHaveBeenCalledWith("current_period_end", expect.any(String))
  })

  it("si cancelo antes del primer cobro (sin periodo pago) pasa a Free", async () => {
    const subs = sub({ current_period_end: null, cancel_at_period_end: true, mercadopago_preapproval_id: null })
    montar(subs)
    const r = await hasValidAccess("org-1")
    expect(r.hasAccess).toBe(true)
    expect(subs.update).toHaveBeenCalledWith(expect.objectContaining(EN_FREE))
    expect(subs.is).toHaveBeenCalledWith("current_period_end", null)
  })

  it("una adhesion sin primer cobro que NO se cancelo no se toca", async () => {
    const subs = sub({ current_period_end: null })
    montar(subs)
    expect((await hasValidAccess("org-1")).hasAccess).toBe(true)
    expect(subs.update).not.toHaveBeenCalled()
  })

  it("la cancelacion inmediata del superadmin (CANCELED) sigue bloqueando", async () => {
    const subs = sub({ status: "CANCELED", current_period_end: pasado() })
    montar(subs)
    expect(await hasValidAccess("org-1")).toMatchObject({ hasAccess: false, reason: "canceled" })
    expect(subs.update).not.toHaveBeenCalled()
  })

  it("con debito automatico, dentro de la gracia de reintentos sigue con acceso", async () => {
    const subs = sub({ current_period_end: pasado() })
    mockSupabaseFrom({ subscriptions: subs, organizations: createChainMock({ slug: "taller" }) })
    const r = await hasValidAccess("org-1")
    expect(r.hasAccess).toBe(true)
    expect(subs.update).not.toHaveBeenCalled()
  })

  it("sin cancelacion y pasada la gracia, va a PAST_DUE", async () => {
    const subs = sub({ current_period_end: pasadoSinGracia() })
    mockSupabaseFrom({ subscriptions: subs, organizations: createChainMock({ slug: "taller" }) })
    const r = await hasValidAccess("org-1")
    expect(r).toMatchObject({ hasAccess: false, reason: "past_due" })
    expect(subs.update).toHaveBeenCalledWith(expect.objectContaining({ status: "PAST_DUE" }))
  })
})
