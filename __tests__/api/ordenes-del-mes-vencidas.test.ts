/**
 * organization_usage.ordenes_mes_actual vuelve a cero recién cuando el taller carga una orden.
 * Mientras tanto la fila tiene las órdenes de un mes viejo: no son "de este mes".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createChainMock, createGetRequest, mockSupabaseFrom, parseResponse } from "./helpers"

vi.mock("@/lib/superadmin-auth", () => ({
  requireSuperadmin: vi.fn().mockResolvedValue({ error: null, email: "admin@stapp.com.ar" }),
}))

import { GET } from "@/app/api/superadmin/organizations/[id]/route"
import { getUsageInfo } from "@/lib/subscriptions"

function conUso(periodo_inicio: string | null) {
  mockSupabaseFrom({
    organizations: createChainMock({ id: "o1", nombre: "Taller", slug: "taller", activo: true }),
    users: createChainMock([]),
    organization_usage: createChainMock({ organization_id: "o1", ordenes_mes_actual: 30, ordenes_count: 80, clientes_count: 5, periodo_inicio }),
    subscriptions: createChainMock(null),
    subscription_payments: createChainMock([]),
    ordenes_servicio: createChainMock([]),
    organization_limit_overrides: createChainMock(null),
  })
}
const ficha = async () =>
  (await parseResponse(await GET(createGetRequest("http://localhost/api/superadmin/organizations/o1"), { params: Promise.resolve({ id: "o1" }) }))).body.usage

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T15:00:00Z") })
})
afterEach(() => vi.useRealTimers())

describe("contador de un mes viejo", () => {
  it("el taller no ve como consumidas las órdenes de agosto", async () => {
    conUso("2026-08-01T00:00:00+00:00")
    expect(await getUsageInfo("o1")).toMatchObject({ ordenesMesActual: 0, ordenesTotal: 80, clientes: 5 })
  })

  it("la ficha de superadmin tampoco, y el período es el del mes en curso", async () => {
    conUso("2026-08-01T00:00:00+00:00")
    expect(await ficha()).toMatchObject({ ordenes_mes_actual: 0, periodo_inicio: "2026-12-01T00:00:00.000Z", ordenes_count: 80 })
  })
})

describe("contador al día", () => {
  it("se muestra como está", async () => {
    conUso("2026-12-01T00:00:00+00:00")
    expect((await getUsageInfo("o1")).ordenesMesActual).toBe(30)
    expect(await ficha()).toMatchObject({ ordenes_mes_actual: 30, periodo_inicio: "2026-12-01T00:00:00+00:00" })
  })

  it("el mes corta en UTC, igual que la base que lo reinicia", async () => {
    conUso("2026-12-01T00:00:00+00:00")
    vi.setSystemTime(new Date("2026-12-31T23:59:59Z"))
    expect((await getUsageInfo("o1")).ordenesMesActual).toBe(30)
    vi.setSystemTime(new Date("2027-01-01T00:00:00Z"))
    expect((await getUsageInfo("o1")).ordenesMesActual).toBe(0)
  })

  it("sin fecha de período no se inventa un cero", async () => {
    conUso(null)
    expect((await getUsageInfo("o1")).ordenesMesActual).toBe(30)
  })
})
