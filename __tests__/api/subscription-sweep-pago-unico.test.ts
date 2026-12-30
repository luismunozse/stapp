import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createChainMock } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

vi.mock("@/lib/cron-auth", () => ({ requireCronAuth: vi.fn(() => null) }))

import { GET } from "@/app/api/cron/subscription-sweep/route"

const AHORA_ISO = "2027-01-10T06:00:00.000Z"

const pagoUnico = (vencio: string) => ({
  id: "sub-1",
  organization_id: "org-1",
  plan_id: "plan-pro",
  payment_provider: "MERCADOPAGO",
  current_period_end: vencio,
  mercadopago_preapproval_id: null,
  cancel_at_period_end: false,
  organizations: { slug: "taller-test" },
  plans: { tipo: "PREMIUM" },
})

async function barrer(vencio: string, updateResult: { data: unknown; error: unknown } = { data: [{ id: "sub-1" }], error: null }) {
  let llamadas = 0
  const cadenas: ReturnType<typeof createChainMock>[] = []
  const history = createChainMock(null)
  vi.mocked(supabaseAdmin.from).mockImplementation(((table: string) => {
    if (table === "plans") {
      const planes = createChainMock({ id: "plan-free-1" })
      planes.maybeSingle = vi.fn().mockResolvedValue({ data: { id: "plan-free-1" }, error: null })
      return planes
    }
    if (table === "subscription_history") return history
    if (table === "subscriptions") {
      llamadas++
      const cadena = createChainMock(llamadas === 1 ? [pagoUnico(vencio)] : [])
      cadena.update = vi.fn(() => {
        const c = createChainMock(updateResult.data, updateResult.error)
        c.update = cadena.update
        cadenas.push(c)
        return c
      })
      return cadena
    }
    return createChainMock([])
  }) as never)
  const res = await GET(new Request("http://localhost/api/cron/subscription-sweep"))
  return { body: await res.json(), cadenas, history }
}

describe("GET /api/cron/subscription-sweep: pago único vencido", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date(AHORA_ISO))
    vi.spyOn(console, "error").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("dentro de los 3 días de margen no se toca", async () => {
    const { body, cadenas } = await barrer("2027-01-08T06:00:00.000Z")
    expect(body.results).toMatchObject({ skipped: 1, markedPastDue: 0, downgradedPagoUnico: 0 })
    expect(cadenas).toHaveLength(0)
  })

  it("pasado el margen va al plan Free y queda anotado, no bloqueado", async () => {
    const { body, cadenas, history } = await barrer("2027-01-06T06:00:00.000Z")
    expect(body.results).toMatchObject({ markedPastDue: 0, downgradedPagoUnico: 1 })
    expect(cadenas[0].update).toHaveBeenCalledWith(
      expect.objectContaining({ plan_id: "plan-free-1", status: "ACTIVE", payment_provider: null })
    )
    expect(cadenas[0].lte).toHaveBeenCalledWith("current_period_end", "2027-01-07T06:00:00.000Z")
    expect(history.insert).toHaveBeenCalledTimes(1)
    expect(history.insert).toHaveBeenCalledWith(
      expect.objectContaining({ action: "DOWNGRADED", new_status: "ACTIVE", performed_by: "system:cron" })
    )
  })

  it("si falla la escritura cuenta la falla y no anota la baja", async () => {
    const { body, history } = await barrer("2027-01-06T06:00:00.000Z", { data: null, error: { message: "timeout" } })
    expect(body.results).toMatchObject({ failed: 1, downgradedPagoUnico: 0 })
    expect(history.insert).not.toHaveBeenCalled()
  })

  it("si pagó justo antes de escribir, no cuenta como baja", async () => {
    const { body, history } = await barrer("2027-01-06T06:00:00.000Z", { data: [], error: null })
    expect(body.results).toMatchObject({ skipped: 1, downgradedPagoUnico: 0, failed: 0 })
    expect(history.insert).not.toHaveBeenCalled()
  })
})
