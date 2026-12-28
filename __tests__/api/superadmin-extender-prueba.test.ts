/**
 * Auditoría 2026-12-23: extender la prueba de un taller que ya había bajado a
 * Free solo movía trial_end. Le llegaba "Tu prueba fue extendida" y seguía en
 * el plan Free.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextRequest } from "next/server"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"

vi.mock("@/lib/superadmin-auth", () => ({
  requireSuperadmin: vi.fn().mockResolvedValue({ error: null, email: "root@stapp.com.ar" }),
}))
vi.mock("@/lib/superadmin-audit", () => ({
  createSuperadminAuditLogger: () => ({
    log: vi.fn().mockResolvedValue(undefined),
    exigir: vi.fn().mockResolvedValue({ ok: true, id: "audit-1", completar: vi.fn().mockResolvedValue(undefined) }),
  }),
}))

import { POST as extender } from "@/app/api/superadmin/trial-extension/route"
import { POST as bulk } from "@/app/api/superadmin/subscriptions/bulk/route"

const post = (body: unknown) =>
  new NextRequest("http://localhost/api/superadmin/x", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })

const DIA = 86_400_000
const enDias = (n: number) => new Date(Date.now() + n * DIA).toISOString()
const PLAN = { id: "p-pro", slug: "profesional", activo: true }

const sub = (over: Record<string, unknown> = {}) => ({
  id: "s1",
  organization_id: "o1",
  status: "ACTIVE",
  plan_id: "p-free",
  trial_end: enDias(-40),
  payment_provider: null,
  plans: { tipo: "FREE" },
  ...over,
})

const montar = (fila: Record<string, unknown>, planes: Record<string, unknown>[] = [PLAN]) =>
  montarSupabaseEnMemoria({ subscriptions: [fila], plans: planes })

const individual = (dias: number) => extender(post({ organizationId: "o1", dias }))
const masiva = (dias: number) => bulk(post({ action: "extend_trial", organizationIds: ["o1"], dias }))

describe.each([
  ["individual", individual],
  ["masiva", masiva],
])("extender la prueba (%s)", (_nombre, pedir) => {
  beforeEach(() => vi.clearAllMocks())

  it("quien ya bajó a Free vuelve a la prueba del plan Profesional, contada desde hoy", async () => {
    const mem = montar(sub())

    const res = await pedir(15)

    expect(res.status).toBe(200)
    const fila = mem.filas("subscriptions")[0]
    expect(fila).toMatchObject({ status: "TRIALING", plan_id: "p-pro" })
    const dias = (new Date(fila.trial_end).getTime() - Date.now()) / DIA
    expect(dias).toBeGreaterThan(14)
    expect(dias).toBeLessThan(16)
  })

  it("la guarda exige que siga sin proveedor de pago", async () => {
    const mem = montar(sub())

    await pedir(15)

    const update = mem.escrituras.find((e) => e.tabla === "subscriptions" && e.operacion === "update")!
    expect(update.filtros).toContainEqual(["is", "payment_provider", null])
    expect(update.filtros).toContainEqual(["eq", "status", "ACTIVE"])
  })

  it.each([
    ["un plan pago", { payment_provider: "MERCADOPAGO", plans: { tipo: "PREMIUM" }, plan_id: "p-pro" }, "ACTIVE"],
    ["una cancelada", { status: "CANCELED" }, "CANCELED"],
    ["una prueba en curso", { status: "TRIALING", plans: { tipo: "PREMIUM" }, plan_id: "p-pro" }, "TRIALING"],
  ])("%s conserva su estado y su plan", async (_caso, over, estado) => {
    const mem = montar(sub(over))
    const antes = mem.filas("subscriptions")[0].plan_id

    await pedir(15)

    expect(mem.filas("subscriptions")[0]).toMatchObject({ status: estado, plan_id: antes })
  })

  it("sin plan Profesional activo no toca la suscripción", async () => {
    const mem = montar(sub(), [])

    await pedir(15)

    expect(mem.escrituras.filter((e) => e.tabla === "subscriptions")).toEqual([])
    expect(mem.escrituras.filter((e) => e.tabla === "trial_extensions")).toEqual([])
  })
})

describe("acortar o quitar la prueba", () => {
  it.each([{ dias: -5 }, { remove: true }])("%o no vuelve a poner en prueba a quien está en Free", async (cambio) => {
    const mem = montar(sub())

    const res = await extender(post({ organizationId: "o1", ...cambio }))

    expect(res.status).toBe(200)
    expect(mem.filas("subscriptions")[0]).toMatchObject({ status: "ACTIVE", plan_id: "p-free" })
  })
})
