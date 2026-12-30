import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { installPostgrestFake } from "./postgrest-fake"

vi.mock("@/lib/cron-auth", () => ({ requireCronAuth: vi.fn(() => null) }))
vi.mock("@/lib/emails/template-resolver", () => ({
  resolveTemplate: vi.fn(async (_tipo: string, _datos: unknown, porDefecto: () => { subject: string; html: string }) => ({
    ...porDefecto(),
    source: "hardcoded",
  })),
}))

import { GET } from "@/app/api/cron/lifecycle-emails/route"
import { resolveTemplate } from "@/lib/emails/template-resolver"

const AHORA = "2027-01-10T11:00:00.000Z"
const en = (dias: number) => new Date(Date.parse(AHORA) + dias * 86400000).toISOString()

const ORG = {
  id: "o1",
  nombre: "Taller Uno",
  slug: "taller-uno",
  activo: true,
  created_at: en(-400),
  zona_horaria: "America/Argentina/Buenos_Aires",
}
const admin = (id: string) => ({ id, nombre: "Ana", email: `${id}@uno.test`, organization_id: "o1", rol: "ADMIN" })
const sub = (over: Record<string, unknown> = {}) => ({
  organization_id: "o1",
  status: "ACTIVE",
  payment_provider: "MERCADOPAGO",
  mercadopago_preapproval_id: null,
  cancel_at_period_end: false,
  current_period_end: en(4.5),
  trial_end: null,
  ...over,
})

describe("GET /api/cron/lifecycle-emails: vence un pago único", () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date(AHORA))
    vi.stubEnv("ENVIALOSIMPLE_API_KEY", "test-key")
    fetchMock = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal("fetch", fetchMock)
    vi.spyOn(console, "error").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  async function correr(tablas: Record<string, Record<string, unknown>[]>) {
    const fake = installPostgrestFake({ organizations: [ORG], users: [admin("a1")], ordenes_servicio: [], ...tablas })
    const res = await GET(new Request("http://localhost/api/cron/lifecycle-emails"))
    const correos = fetchMock.mock.calls.map((c) => JSON.parse((c[1] as { body: string }).body))
    const registro = fake.writes.filter((w) => w.table === "lifecycle_emails").map((w) => w.payload as Record<string, unknown>)
    return { body: await res.json(), correos, registro }
  }

  it("5 días antes dice cuándo vence, qué pasa después y cómo renovar", async () => {
    const { body, correos, registro } = await correr({ subscriptions: [sub()] })

    expect(body.results.pagoUnico5).toBe(1)
    expect(correos).toHaveLength(1)
    expect(correos[0].to).toBe("a1@uno.test")
    expect(correos[0].subject).toBe("Tu plan Profesional vence el 14 de enero")
    expect(correos[0].html).toContain("hasta el 17 de enero")
    expect(correos[0].html).toContain("plan Free")
    expect(correos[0].html).toContain("https://taller-uno.stapp.com.ar/configuracion/billing?renovar=true")
    expect(registro).toEqual([expect.objectContaining({ email_type: "PAGO_UNICO_VENCE_5", status: "SENT" })])
  })

  it("el último día manda el segundo aviso", async () => {
    const { body, correos } = await correr({ subscriptions: [sub({ current_period_end: en(0.9) })] })
    expect(body.results).toMatchObject({ pagoUnico5: 0, pagoUnico1: 1 })
    expect(correos[0].subject).toBe("Tu plan Profesional vence mañana")
  })

  it("no repite el aviso del mismo vencimiento", async () => {
    const { correos } = await correr({
      subscriptions: [sub({ current_period_end: en(3.5) })],
      lifecycle_emails: [{ id: "x", organization_id: "o1", email_type: "PAGO_UNICO_VENCE_5", status: "SENT", sent_at: en(-1) }],
    })
    expect(correos).toHaveLength(0)
  })

  it("el mes siguiente vuelve a avisar", async () => {
    const { correos } = await correr({
      subscriptions: [sub()],
      lifecycle_emails: [{ id: "x", organization_id: "o1", email_type: "PAGO_UNICO_VENCE_5", status: "SENT", sent_at: en(-31) }],
    })
    expect(correos).toHaveLength(1)
  })

  it("si el envío falla queda anotado y se vuelve a intentar", async () => {
    fetchMock.mockResolvedValue({ ok: false })
    const primero = await correr({ subscriptions: [sub()] })
    expect(primero.body.results.pagoUnico5).toBe(0)
    expect(primero.registro).toEqual([expect.objectContaining({ status: "FAILED" })])

    fetchMock.mockClear()
    fetchMock.mockResolvedValue({ ok: true })
    const segundo = await correr({
      subscriptions: [sub({ current_period_end: en(3.5) })],
      lifecycle_emails: [{ id: "x", organization_id: "o1", email_type: "PAGO_UNICO_VENCE_5", status: "FAILED", sent_at: en(-1) }],
    })
    expect(segundo.correos).toHaveLength(1)
  })

  it("les llega a todos los administradores del taller", async () => {
    const { body, correos } = await correr({ subscriptions: [sub()], users: [admin("a1"), admin("a2")] })
    expect(correos.map((c) => c.to).sort()).toEqual(["a1@uno.test", "a2@uno.test"])
    expect(body.results.pagoUnico5).toBe(1)
  })

  it.each([
    ["falta más de 5 días", { current_period_end: en(6) }],
    ["ya venció", { current_period_end: en(-1) }],
    ["débito automático", { mercadopago_preapproval_id: "pre-1" }],
    ["cargado a mano", { payment_provider: "MANUAL" }],
    ["cancelado", { cancel_at_period_end: true }],
    ["bloqueado", { status: "PAST_DUE" }],
  ])("%s: no manda nada", async (_nombre, over) => {
    const { correos } = await correr({ subscriptions: [sub(over)] })
    expect(correos).toHaveLength(0)
  })

  it("un correo apagado desde el superadmin no se manda", async () => {
    vi.mocked(resolveTemplate).mockResolvedValueOnce(null)
    const { correos, registro } = await correr({ subscriptions: [sub()] })
    expect(correos).toHaveLength(0)
    expect(registro).toEqual([expect.objectContaining({ status: "SKIPPED_DRAFT" })])
  })

  it("el nombre del taller no puede meter HTML en el correo", async () => {
    const { correos } = await correr({
      subscriptions: [sub()],
      organizations: [{ ...ORG, nombre: "Taller <b>Uno</b>" }],
    })
    expect(correos[0].html).not.toContain("<b>Uno</b>")
  })
})
