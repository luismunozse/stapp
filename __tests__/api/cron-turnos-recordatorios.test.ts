// @vitest-environment node
/**
 * Auditoría 2026-12-09 §3.33: un turno reprogramado después de su recordatorio
 * no recibía otro para la fecha nueva, porque se deduplicaba contra CUALQUIER
 * recordatorio_24h del turno.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"

vi.mock("@/lib/cron-auth", () => ({ requireCronAuth: vi.fn(() => null) }))
vi.mock("@/lib/turnos/notifications", () => ({ notifyTurno: vi.fn().mockResolvedValue({}) }))

import { notifyTurno } from "@/lib/turnos/notifications"
import { GET } from "@/app/api/cron/turnos-recordatorios/route"

const NOW = new Date("2026-12-09T15:00:00.000Z")
const TURNO = { id: "t1", organization_id: "org-1", inicio: "2026-12-10T15:00:00.000Z", estado: "agendado" }

/** Recordatorios ENVIADO que ya tiene el turno (created_at ISO). */
function montar(recordatorios: string[]) {
  vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
    let desde: string | null = null
    const chain: any = {}
    for (const m of ["select", "eq", "is", "in", "lte", "limit"]) chain[m] = vi.fn(() => chain)
    chain.gte = vi.fn((col: string, valor: string) => {
      if (col === "created_at") desde = valor
      return chain
    })
    chain.maybeSingle = vi.fn(async () => {
      const hit = recordatorios.find((c) => desde === null || c >= desde)
      return { data: hit ? { id: "n1" } : null, error: null }
    })
    chain.then = (resolve: any, reject?: any) =>
      Promise.resolve({ data: table === "turnos" ? [TURNO] : [], error: null }).then(resolve, reject)
    return chain
  })
}

const correr = async () => (await GET(new Request("http://localhost/api/cron/turnos-recordatorios"))).json()

describe("GET /api/cron/turnos-recordatorios", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())

  it("manda el recordatorio a un turno que todavía no lo tiene", async () => {
    montar([])
    const body = await correr()
    expect(notifyTurno).toHaveBeenCalledWith("t1", "recordatorio_24h")
    expect(body.enviados).toBe(1)
  })

  it("no lo repite si ya salió en la corrida anterior (misma ventana)", async () => {
    montar(["2026-12-09T14:00:05.000Z"])
    const body = await correr()
    expect(notifyTurno).not.toHaveBeenCalled()
    expect(body.saltados).toBe(1)
  })

  it("un turno reprogramado recibe el recordatorio de su fecha nueva", async () => {
    // El recordatorio viejo salió hace 3 días, para la fecha original.
    montar(["2026-12-06T15:00:00.000Z"])
    const body = await correr()
    expect(notifyTurno).toHaveBeenCalledWith("t1", "recordatorio_24h")
    expect(body.enviados).toBe(1)
  })
})
