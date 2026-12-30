import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createChainMock } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

vi.mock("@/lib/cron-auth", () => ({
  requireCronAuth: vi.fn(() => null),
}))

import { GET } from "@/app/api/cron/subscription-sweep/route"

/**
 * Auditoría 2026-12-09: Creem quedaba fuera del barrido (3.23) y los UPDATE de
 * estado no repetían lo leído (bajos): un pago que entraba entre el SELECT y el
 * UPDATE terminaba pisado.
 */
const AHORA_ISO = "2026-08-22T12:00:00.000Z"

const sub = (over: Record<string, unknown>) => ({
  id: "sub-1",
  organization_id: "org-1",
  plan_id: "plan-pro",
  payment_provider: "MERCADOPAGO",
  current_period_end: "2026-08-21T12:00:00.000Z",
  mercadopago_preapproval_id: null,
  cancel_at_period_end: false,
  organizations: { slug: "taller-test" },
  plans: { tipo: "PREMIUM" },
  ...over,
})

/** Primera consulta a subscriptions: las vencidas. Las demás pasadas, vacías. */
function mockBarrido(vencidas: unknown[]) {
  let llamadas = 0
  const subsChains: ReturnType<typeof createChainMock>[] = []
  vi.mocked(supabaseAdmin.from).mockImplementation(((table: string) => {
    if (table === "plans") return createChainMock({ id: "plan-free-1" })
    if (table === "subscriptions") {
      llamadas++
      const chain = createChainMock(llamadas === 1 ? vencidas : [])
      subsChains.push(chain)
      return chain
    }
    return createChainMock([])
  }) as never)
  return subsChains
}

/** La cadena que hizo el UPDATE con ese contenido. */
const cadenaDelUpdate = (chains: ReturnType<typeof createChainMock>[], contenido: Record<string, unknown>) =>
  chains.find((c) =>
    c.update.mock.calls.some((x: unknown[]) =>
      Object.entries(contenido).every(([k, v]) => (x[0] as Record<string, unknown>)[k] === v)
    )
  )

describe("GET /api/cron/subscription-sweep — Creem y guardas", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date(AHORA_ISO))
  })
  afterEach(() => vi.useRealTimers())

  it("una suscripción de Creem vencida hace más que su gracia pasa a PAST_DUE", async () => {
    const chains = mockBarrido([
      sub({ payment_provider: "CREEM", current_period_end: "2026-08-15T12:00:00.000Z" }),
    ])

    const body = await (await GET(new Request("http://localhost/api/cron/subscription-sweep"))).json()

    expect(body.results.markedPastDue).toBe(1)
    expect(body.results.skipped).toBe(0)
  })

  it("una de Creem recién vencida espera el aviso de cobro: no se bloquea todavía", async () => {
    const chains = mockBarrido([sub({ payment_provider: "CREEM" })])

    const body = await (await GET(new Request("http://localhost/api/cron/subscription-sweep"))).json()

    expect(body.results.markedPastDue).toBe(0)
    expect(body.results.skipped).toBe(1)
    expect(chains.flatMap((c) => c.update.mock.calls)).toEqual([])
  })

  it("PAST_DUE solo si sigue ACTIVE y vencida al momento de escribir", async () => {
    const chains = mockBarrido([
      sub({ mercadopago_preapproval_id: "pre-1", current_period_end: "2026-08-01T12:00:00.000Z" }),
    ])

    await GET(new Request("http://localhost/api/cron/subscription-sweep"))

    const chain = cadenaDelUpdate(chains, { status: "PAST_DUE" })!
    expect(chain.eq).toHaveBeenCalledWith("status", "ACTIVE")
    expect(chain.lte).toHaveBeenCalledWith("current_period_end", AHORA_ISO)
  })

  it("la baja a Free de un pago manual vencido no pisa a quien pagó en el medio", async () => {
    const chains = mockBarrido([sub({ payment_provider: "MANUAL" })])

    await GET(new Request("http://localhost/api/cron/subscription-sweep"))

    const chain = cadenaDelUpdate(chains, { plan_id: "plan-free-1" })!
    expect(chain.eq).toHaveBeenCalledWith("status", "ACTIVE")
    expect(chain.eq).toHaveBeenCalledWith("payment_provider", "MANUAL")
    expect(chain.lte).toHaveBeenCalledWith("current_period_end", AHORA_ISO)
  })
})
