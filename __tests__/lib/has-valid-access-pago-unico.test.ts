import { describe, it, expect, vi, beforeEach } from "vitest"
import { createChainMock, mockSupabaseFrom } from "../api/helpers"
import { hasValidAccess } from "@/lib/subscriptions"

/**
 * Un pago único vencido bloqueaba al taller en el momento. Ahora tiene 3 días
 * con el plan completo y, si no paga, sigue en el plan Free con sus datos.
 */
const DIA = 86400_000
const hace = (dias: number) => new Date(Date.now() - dias * DIA).toISOString()

function montar(over: Record<string, unknown>, filasTocadas: unknown[] = [{ id: "sub-1" }]) {
  const fila = {
    id: "sub-1",
    status: "ACTIVE",
    billing_period: "MONTHLY",
    payment_provider: "MERCADOPAGO",
    mercadopago_preapproval_id: null,
    trial_end: null,
    cancel_at_period_end: false,
    plans: { id: "plan-pro", nombre: "Profesional", tipo: "PREMIUM", slug: "profesional", features: [] },
    ...over,
  }
  const subs = createChainMock(filasTocadas)
  subs.single = vi.fn().mockResolvedValue({ data: fila, error: null })
  const history = createChainMock(null)
  const planes = createChainMock({ id: "plan-free" })
  planes.maybeSingle = vi.fn().mockResolvedValue({ data: { id: "plan-free" }, error: null })
  mockSupabaseFrom({
    subscriptions: subs,
    subscription_history: history,
    organizations: createChainMock({ slug: "taller" }),
    plans: planes,
  })
  return { subs, history }
}

describe("hasValidAccess: pago único vencido", () => {
  beforeEach(() => vi.clearAllMocks())

  it("durante los 3 días de margen entra y no se toca nada", async () => {
    const { subs } = montar({ current_period_end: hace(2) })
    expect((await hasValidAccess("org-1")).hasAccess).toBe(true)
    expect(subs.update).not.toHaveBeenCalled()
  })

  it("pasado el margen sigue entrando, en el plan Free", async () => {
    const vencida = hace(4)
    const { subs, history } = montar({ current_period_end: vencida })

    const r = await hasValidAccess("org-1")

    expect(r).toMatchObject({ hasAccess: true })
    expect(r.reason).toBeUndefined()
    expect(subs.update).toHaveBeenCalledTimes(1)
    expect(subs.update).toHaveBeenCalledWith(
      expect.objectContaining({
        plan_id: "plan-free",
        status: "ACTIVE",
        payment_provider: null,
        current_period_end: null,
        // La marca de baja: con esto el superadmin lo sigue viendo como taller que dejó de pagar.
        canceled_at: expect.any(String),
      })
    )
    expect(history.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        subscription_id: "sub-1",
        organization_id: "org-1",
        action: "DOWNGRADED",
        details: expect.objectContaining({ previous_plan_id: "plan-pro", new_plan_id: "plan-free", expired_at: vencida }),
      })
    )
  })

  it("no pisa a quien pagó o activó el débito entre la lectura y la escritura", async () => {
    const { subs } = montar({ current_period_end: hace(4) })
    await hasValidAccess("org-1")
    expect(subs.eq).toHaveBeenCalledWith("status", "ACTIVE")
    expect(subs.eq).toHaveBeenCalledWith("payment_provider", "MERCADOPAGO")
    expect(subs.is).toHaveBeenCalledWith("mercadopago_preapproval_id", null)
    const [columna, limite] = subs.lte.mock.calls[0]
    expect(columna).toBe("current_period_end")
    // La guarda es el vencimiento MÁS el margen, no "vencida a secas".
    expect(Date.now() - new Date(limite).getTime()).toBeGreaterThanOrEqual(3 * DIA)
  })

  it("si otro proceso ya la cambió, no anota una baja que no hizo", async () => {
    const { history } = montar({ current_period_end: hace(4) }, [])
    expect((await hasValidAccess("org-1")).hasAccess).toBe(true)
    expect(history.insert).not.toHaveBeenCalled()
  })

  it("el que ya estaba bloqueado (PAST_DUE) no cambia solo", async () => {
    const { subs } = montar({ status: "PAST_DUE", current_period_end: hace(60) })
    expect(await hasValidAccess("org-1")).toMatchObject({ hasAccess: false, reason: "past_due" })
    expect(subs.update).not.toHaveBeenCalled()
  })

  it("con débito automático, agotados los reintentos, sigue bloqueando", async () => {
    const { subs } = montar({ mercadopago_preapproval_id: "pre-1", current_period_end: hace(13) })
    expect(await hasValidAccess("org-1")).toMatchObject({ hasAccess: false, reason: "past_due" })
    expect(subs.update).toHaveBeenCalledWith(expect.objectContaining({ status: "PAST_DUE" }))
  })
})
