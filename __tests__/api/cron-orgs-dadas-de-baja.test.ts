/**
 * Auditoría 2026-12-23: una organización dada de baja queda con deleted_at (y
 * activo = true) hasta que se purga. Los crons filtraban solo por activo y les
 * seguían escribiendo a sus clientes y a su dueño.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { installPostgrestFake } from "./postgrest-fake"

vi.mock("@/lib/cron-auth", () => ({ requireCronAuth: vi.fn(() => null) }))
vi.mock("@/lib/turnos/notifications", () => ({ notifyTurno: vi.fn().mockResolvedValue({}) }))
vi.mock("@/lib/notifications/queue", () => ({ queueNotification: vi.fn() }))
vi.mock("@/lib/emails/template-resolver", () => ({
  resolveTemplate: vi.fn(async () => ({ subject: "s", html: "<p>h</p>", source: "hardcoded" })),
}))

import { GET as recordatorios } from "@/app/api/cron/recordatorios/route"
import { GET as garantias } from "@/app/api/cron/garantias-por-vencer/route"
import { GET as lifecycle } from "@/app/api/cron/lifecycle-emails/route"
import { GET as reEngagement } from "@/app/api/cron/re-engagement/route"
import { GET as engagement } from "@/app/api/cron/engagement/route"
import { GET as trials } from "@/app/api/cron/trial-management/route"
import { GET as turnos } from "@/app/api/cron/turnos-recordatorios/route"

const NOW = "2026-10-09T13:00:00.000Z" // 10:00 en Buenos Aires
const DIA = 86_400_000
const enDias = (n: number) => new Date(new Date(NOW).getTime() + n * DIA).toISOString()

const org = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  nombre: `Taller ${id}`,
  slug: id,
  email: `${id}@test.local`,
  activo: true,
  deleted_at: null,
  created_at: enDias(-400),
  notificaciones_email: true,
  notificaciones_whatsapp: true,
  garantia_aviso_vencimiento: true,
  zona_horaria: "America/Argentina/Buenos_Aires",
  ...over,
})
const VIVA = org("viva")
const DE_BAJA = org("de-baja", { deleted_at: enDias(-3) })

const tablas = () => {
  const orgs = [VIVA, DE_BAJA]
  return {
    organizations: orgs,
    users: orgs.map((o) => ({ id: `admin-${o.id}`, nombre: "Ana", email: `ana@${o.id}.test`, organization_id: o.id, rol: "ADMIN", created_at: enDias(-300) })),
    subscriptions: orgs.map((o) => ({ id: `sub-${o.id}`, organization_id: o.id, status: "TRIALING", trial_end: enDias(-1), organizations: o })),
    turnos: orgs.map((o) => ({ id: `turno-${o.id}`, organization_id: o.id, inicio: enDias(1), estado: "agendado", organizations: o })),
  }
}

describe("crons: una organización dada de baja no recibe nada", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(NOW))
    vi.stubEnv("ENVIALOSIMPLE_API_KEY", "test-key")
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }))
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([
    ["recordatorios", recordatorios],
    ["garantias-por-vencer", garantias],
    ["lifecycle-emails", lifecycle],
    ["re-engagement", reEngagement],
    ["engagement", engagement],
    ["trial-management", trials],
    ["turnos-recordatorios", turnos],
  ])("%s procesa solo la organización viva", async (nombre, correr) => {
    const fake = installPostgrestFake(tablas())

    const res = await correr(new Request(`http://localhost/api/cron/${nombre}`))
    expect(res.status).toBe(200)

    // Todo lo que consulta o escribe por organización o por turno nombra a la viva y nunca a la otra.
    const usado = JSON.stringify([fake.queries.flatMap((q) => q.ops.map((o) => o.args)), fake.writes])
    expect(usado).toContain("viva")
    expect(usado).not.toContain("de-baja")
  })
})
