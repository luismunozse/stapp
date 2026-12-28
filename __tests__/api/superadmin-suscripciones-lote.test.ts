/** La acción en lote dice cuáles fallaron: el número solo no alcanza para reintentar. */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"

const mp = vi.hoisted(() => ({ cancelPreApproval: vi.fn(), getPreApproval: vi.fn() }))
vi.mock("@/lib/superadmin-auth", () => ({
  requireSuperadmin: vi.fn().mockResolvedValue({ error: null, email: "root@stapp.com.ar" }),
}))
vi.mock("@/lib/superadmin-audit", () => ({
  createSuperadminAuditLogger: () => ({
    exigir: vi.fn().mockResolvedValue({ ok: true, id: "a1", completar: vi.fn().mockResolvedValue(undefined) }),
  }),
}))
vi.mock("@/lib/mercadopago", () => mp)
vi.mock("@/lib/creem", () => ({ cancelCreemSubscription: vi.fn() }))
import { POST } from "@/app/api/superadmin/subscriptions/bulk/route"

const sub = (n: number, over = {}) => ({
  id: `s${n}`, organization_id: `o${n}`, status: "ACTIVE", current_period_end: "2099-01-01T00:00:00.000Z",
  trial_end: null, cancel_at_period_end: false, canceled_at: null, payment_provider: "MERCADOPAGO",
  mercadopago_preapproval_id: `pre-${n}`, rebill_subscription_id: null, creem_subscription_id: null, ...over,
})
const lote = async (body: unknown) => {
  const res = await POST(new Request("http://localhost/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))
  return { status: res.status, body: await res.json() }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  mp.getPreApproval.mockResolvedValue({ status: "authorized" })
  mp.cancelPreApproval.mockImplementation(async (id: string) => {
    if (id === "pre-1") throw new Error("MercadoPago 500")
    return { status: "cancelled" }
  })
})

describe("acción en lote de suscripciones", () => {
  it("devuelve los talleres que fallaron", async () => {
    montarSupabaseEnMemoria({ subscriptions: [sub(1), sub(2)] })
    const { status, body } = await lote({ action: "cancel", organizationIds: ["o1", "o2"], immediate: true })
    expect(status).toBe(200)
    expect(body).toMatchObject({ successCount: 1, errorCount: 1, fallidas: ["o1"] })
  })

  it("sin fallas, la lista va vacía", async () => {
    montarSupabaseEnMemoria({ subscriptions: [sub(2)] })
    expect((await lote({ action: "cancel", organizationIds: ["o2"], immediate: true })).body).toMatchObject({ errorCount: 0, fallidas: [] })
  })
})
