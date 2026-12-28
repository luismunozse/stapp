/**
 * Archivar un taller desde superadmin tiene que cortar antes su débito automático:
 * si no, queda sin acceso y MercadoPago o Creem le siguen cobrando. Si el
 * proveedor falla, el taller no se archiva (el reintento vuelve a pasar).
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"

const mp = vi.hoisted(() => ({ cancelPreApproval: vi.fn(), getPreApproval: vi.fn() }))
const creem = vi.hoisted(() => ({ cancelCreemSubscription: vi.fn() }))
const completar = vi.hoisted(() => vi.fn())
vi.mock("@/lib/superadmin-auth", () => ({
  requireSuperadmin: vi.fn().mockResolvedValue({ error: null, email: "root@stapp.com.ar" }),
}))
vi.mock("@/lib/superadmin-audit", () => ({
  createSuperadminAuditLogger: () => ({ log: vi.fn(), exigir: vi.fn(async () => ({ ok: true, id: "a1", completar })) }),
}))
vi.mock("@/lib/mercadopago", () => mp)
vi.mock("@/lib/creem", () => creem)
vi.mock("@/lib/rebill", () => ({ cancelRebillSubscription: vi.fn(), getRebillSubscription: vi.fn() }))

import { DELETE } from "@/app/api/superadmin/organizations/[id]/route"
import { POST as ARCHIVAR_LOTE } from "@/app/api/superadmin/organizations/bulk-delete/route"

const ANTES = "2026-11-01T00:00:00.000Z"
const org = (id: string, over = {}) => ({
  id, nombre: `Taller ${id}`, slug: id, deleted_at: null, deleted_by: null, archived_reason: null, ...over,
})
const sub = (id: string, over = {}) => ({
  id: `s-${id}`, organization_id: id, status: "ACTIVE", current_period_end: "2099-01-01T00:00:00.000Z",
  cancel_at_period_end: false, canceled_at: null, mercadopago_preapproval_id: null,
  rebill_subscription_id: null, creem_subscription_id: null, ...over,
})
const montar = (orgs: any[], subs: any[], opciones = {}) =>
  montarSupabaseEnMemoria({ organizations: orgs, subscriptions: subs, subscription_history: [] }, opciones)
type Mem = ReturnType<typeof montar>
const de = (mem: Mem, tabla: string) => mem.escrituras.filter((e) => e.tabla === tabla)

const archivar = async (id: string) => {
  const res = await DELETE(new Request(`http://x/api/superadmin/organizations/${id}`, { method: "DELETE" }), { params: Promise.resolve({ id }) })
  return { status: res.status, body: await res.json() }
}
const archivarLote = async (ids: string[]) => {
  const res = await ARCHIVAR_LOTE(new Request("http://x/api/superadmin/organizations/bulk-delete", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }),
  }))
  return { status: res.status, body: await res.json() }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  mp.cancelPreApproval.mockResolvedValue({})
  mp.getPreApproval.mockResolvedValue({ status: "authorized" })
  creem.cancelCreemSubscription.mockResolvedValue({})
})

describe("archivar un taller", () => {
  it("corta el débito de MercadoPago y la suscripción termina al fin del período", async () => {
    const mem = montar([org("a")], [sub("a", { mercadopago_preapproval_id: "pre-a" })])
    expect((await archivar("a")).status).toBe(200)
    expect(mp.cancelPreApproval).toHaveBeenCalledWith("pre-a")
    expect(de(mem, "subscriptions")[0].carga).toMatchObject({ cancel_at_period_end: true, canceled_at: expect.any(String) })
    expect(de(mem, "subscription_history")[0].carga).toMatchObject({ organization_id: "a", action: "CANCELED", performed_by: "root@stapp.com.ar" })
    expect(de(mem, "organizations")[0].carga).toMatchObject({ deleted_by: "root@stapp.com.ar" })
  })

  it("corta el débito de Creem", async () => {
    montar([org("a")], [sub("a", { creem_subscription_id: "cr-a" })])
    expect((await archivar("a")).status).toBe(200)
    expect(creem.cancelCreemSubscription).toHaveBeenCalledWith("cr-a")
  })

  it("si el proveedor falla, no lo archiva y dice por qué", async () => {
    mp.cancelPreApproval.mockRejectedValue(new Error("timeout"))
    const mem = montar([org("a")], [sub("a", { mercadopago_preapproval_id: "pre-a" })])
    const { status, body } = await archivar("a")
    expect(status).toBe(502)
    expect(body.error).toMatch(/MercadoPago.*no se archivó/i)
    expect(mem.escrituras).toEqual([])
    expect(completar).toHaveBeenCalledWith(expect.anything(), "fallido")
  })

  it("si no se puede leer la suscripción, no lo archiva", async () => {
    const mem = montar([org("a")], [sub("a")], { errorDeLectura: { subscriptions: { code: "57014", message: "timeout" } } })
    expect((await archivar("a")).status).toBe(502)
    expect(mem.escrituras).toEqual([])
  })

  it("sin débito automático archiva y no toca la suscripción", async () => {
    const mem = montar([org("a")], [sub("a")])
    expect((await archivar("a")).status).toBe(200)
    expect(de(mem, "subscriptions")).toEqual([])
    expect(de(mem, "organizations")).toHaveLength(1)
  })

  it("si ya se había dado de baja, conserva la fecha de esa baja", async () => {
    const mem = montar([org("a")], [sub("a", { mercadopago_preapproval_id: "pre-a", cancel_at_period_end: true, canceled_at: ANTES })])
    expect((await archivar("a")).status).toBe(200)
    expect(de(mem, "subscription_history")).toEqual([])
  })
})

describe("archivar en lote", () => {
  const talleres = () => [org("a"), org("b"), org("c")]

  it("archiva los que se pudieron cortar y nombra los que no", async () => {
    mp.cancelPreApproval.mockImplementation(async (id: string) => { if (id === "pre-b") throw new Error("timeout") })
    const mem = montar(talleres(), [
      sub("a", { mercadopago_preapproval_id: "pre-a" }),
      sub("b", { mercadopago_preapproval_id: "pre-b" }),
      sub("c"),
    ])
    const { status, body } = await archivarLote(["a", "b", "c"])
    expect(status).toBe(200)
    expect(body.archived).toBe(2)
    expect(body.fallidas).toEqual([{ id: "b", nombre: "Taller b", motivo: expect.stringMatching(/MercadoPago/) }])
    expect(body.message).toMatch(/2 .*archivadas.*Taller b/)
    expect(de(mem, "organizations")[0].filtros).toContainEqual(["in", "id", ["a", "c"]])
  })

  it("si no se pudo ninguna, contesta error y no archiva", async () => {
    mp.cancelPreApproval.mockRejectedValue(new Error("timeout"))
    const mem = montar([org("a")], [sub("a", { mercadopago_preapproval_id: "pre-a" })])
    const { status, body } = await archivarLote(["a"])
    expect(status).toBe(502)
    expect(body.error).toMatch(/Taller a/)
    expect(mem.escrituras).toEqual([])
  })

  it("a una que ya estaba archivada no le toca la suscripción", async () => {
    montar([org("a"), org("b", { deleted_at: ANTES })], [sub("a"), sub("b", { mercadopago_preapproval_id: "pre-b" })])
    const { body } = await archivarLote(["a", "b"])
    expect(body.archived).toBe(1)
    expect(mp.cancelPreApproval).not.toHaveBeenCalled()
  })

  it("si no puede leer los talleres, no archiva", async () => {
    const mem = montar(talleres(), [], { errorDeLectura: { organizations: { code: "57014", message: "timeout" } } })
    expect((await archivarLote(["a"])).status).toBe(500)
    expect(mem.escrituras).toEqual([])
  })
})
