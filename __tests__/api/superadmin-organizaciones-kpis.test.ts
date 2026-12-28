/** Las tarjetas de Organizaciones: quién está probando y quién paga, sin contar archivadas. */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { createGetRequest, parseResponse } from "./helpers"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"

vi.mock("@/lib/superadmin-auth", () => ({
  requireSuperadmin: vi.fn().mockResolvedValue({ error: null, email: "root@stapp.com.ar" }),
}))
import { GET } from "@/app/api/superadmin/organizations/route"

const FUTURO = "2099-01-01T00:00:00.000Z"
const PASADO = "2020-01-01T00:00:00.000Z"

function montar() {
  const orgs: any[] = []
  const subs: any[] = []
  const alta = (id: string, tipo: string, status: string, sub = {}, org = {}) => {
    const o = { id, nombre: id, slug: id, email: null, telefono: null, activo: true, created_at: PASADO, deleted_at: null, ...org }
    orgs.push(o)
    subs.push({
      id: `s-${id}`, organization_id: id, status, payment_provider: null, trial_end: null, current_period_end: null,
      plans: { id: tipo, nombre: tipo, slug: tipo, tipo },
      // Columnas de las tablas embebidas, para los filtros.
      "plans.tipo": tipo, "organizations.deleted_at": o.deleted_at, "organizations.activo": o.activo, ...sub,
    })
  }
  alta("free", "FREE", "ACTIVE")
  alta("prueba", "PREMIUM", "TRIALING", { trial_end: FUTURO })
  alta("vencida", "PREMIUM", "TRIALING", { trial_end: PASADO })
  alta("paga", "PREMIUM", "ACTIVE", { payment_provider: "MERCADOPAGO", current_period_end: FUTURO })
  alta("paga-archivada", "PREMIUM", "ACTIVE", { payment_provider: "MERCADOPAGO", current_period_end: FUTURO }, { deleted_at: PASADO })
  alta("prueba-archivada", "PREMIUM", "TRIALING", { trial_end: FUTURO }, { deleted_at: PASADO })
  montarSupabaseEnMemoria({ organizations: orgs, subscriptions: subs, users: [], audit_logs: [] })
}
const pedir = async (query = "") =>
  (await parseResponse(await GET(createGetRequest(`http://localhost/api/superadmin/organizations${query}`)))).body

beforeEach(() => {
  vi.clearAllMocks()
  montar()
})

describe("tarjetas de Organizaciones", () => {
  it("en prueba cuenta solo las pruebas vigentes, no Free ni vencidas", async () => {
    expect((await pedir()).kpis).toMatchObject({ totalOrgs: 4, activeTrial: 1, premium: 1, conversionRate: 25 })
  })
  it("el filtro de la tarjeta trae esas mismas", async () => {
    const { organizations, total } = await pedir("?plan=trial")
    expect(total).toBe(1)
    expect(organizations.map((o: any) => o.id)).toEqual(["prueba"])
  })
  it("archivadas trae solo las archivadas", async () => {
    const { organizations } = await pedir("?status=archived")
    expect(organizations.map((o: any) => o.id).sort()).toEqual(["paga-archivada", "prueba-archivada"])
  })
})
