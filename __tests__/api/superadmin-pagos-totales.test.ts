/** Totales de Pagos: no dependen de la búsqueda y usan el día y el mes de Argentina. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createGetRequest, parseResponse } from "./helpers"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"

vi.mock("@/lib/superadmin-auth", () => ({
  requireSuperadmin: vi.fn().mockResolvedValue({ error: null, email: "root@stapp.com.ar" }),
}))
import { GET } from "@/app/api/superadmin/payments/route"

const pago = (over = {}) => ({
  id: "p1", subscription_id: null, organization_id: "o1", amount: 100, currency: "ARS", status: "SUCCEEDED",
  payment_provider: "MERCADOPAGO", provider_payment_id: "mp-1", invoice_url: null, receipt_url: null,
  paid_at: "2026-12-10T12:00:00Z", created_at: "2026-12-10T12:00:00Z", plan_name: "Profesional",
  period_start: null, period_end: null, ...over,
})
const montar = (opciones: Parameters<typeof montarSupabaseEnMemoria>[1] = {}) =>
  montarSupabaseEnMemoria(
    { subscription_payments: [pago()], webhook_events: [], organizations: [{ id: "o1", nombre: "Taller", slug: "taller" }] },
    {
      resultadoRpc: (_n, args: any) =>
        args.p_org_ids && args.p_org_ids.length === 0 ? [] : [{ moneda: "ARS", total: args.p_desde ? 150 : 900, cantidad: 1 }],
      ...opciones,
    }
  )
const pedir = async (query: string) =>
  parseResponse(await GET(createGetRequest(`http://localhost/api/superadmin/payments?${query}`)))
const rpc = (mem: ReturnType<typeof montar>) =>
  mem.escrituras.filter((e) => e.operacion === "rpc").map((e) => e.carga as Record<string, unknown>)

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("totales de Pagos", () => {
  it("una búsqueda sin resultados no pone los totales en cero", async () => {
    montar()
    const con = (await pedir("includeStats=true")).body
    montar()
    const sin = (await pedir("includeStats=true&search=noexiste")).body
    expect(sin.payments).toEqual([])
    expect(sin.total).toBe(0)
    expect(sin.totalAmountByCurrency).toEqual([])
    expect(sin.stats).toEqual(con.stats)
    expect(sin.stats.totalHistoricoPorMoneda).toEqual([{ moneda: "ARS", total: 900, cantidad: 1 }])
  })

  it("si falla la búsqueda del taller avisa, no dice que no hay pagos", async () => {
    montar({ errorDeLectura: { organizations: { message: "timeout" } } })
    expect((await pedir("search=taller")).status).toBe(500)
  })

  it("el mes empieza a la medianoche de Argentina", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T01:00:00Z"), toFake: ["Date"] })
    const mem = montar()
    await pedir("includeStats=true")
    expect(rpc(mem).map((a) => a.p_desde).filter(Boolean)).toEqual(["2026-11-01T03:00:00.000Z"])
  })

  it("los filtros de fecha toman el día completo de Argentina", async () => {
    const mem = montar()
    await pedir("dateFrom=2026-10-01&dateTo=2026-10-31")
    expect(rpc(mem)[0]).toMatchObject({ p_desde: "2026-10-01T03:00:00.000Z", p_hasta: "2026-11-01T02:59:59.999Z" })
  })
})
