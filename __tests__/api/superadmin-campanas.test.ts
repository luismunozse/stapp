/** Campañas de email: el historial cuenta entero y reintentar no repite correos. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createPostRequest, parseResponse } from "./helpers"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"

vi.mock("@/lib/superadmin-auth", () => ({
  requireSuperadmin: vi.fn().mockResolvedValue({ error: null, email: "root@stapp.com.ar" }),
}))
vi.mock("@/lib/superadmin-audit", () => ({
  createSuperadminAuditLogger: () => ({ emailCampaign: vi.fn().mockResolvedValue(undefined) }),
}))
vi.mock("@/lib/superadmin-cancelaciones", () => ({ leerCancelaciones: vi.fn().mockResolvedValue([]) }))
import { GET, POST } from "@/app/api/superadmin/email-campaigns/route"

const ENVIO = "6a4b0f0e-6b1c-4a37-9a3b-0c6d2f1f9a11"
const orgs = Array.from({ length: 7 }, (_, i) => ({ id: `o${i}`, nombre: `Taller ${i}`, slug: `t${i}` }))
const users = orgs.map((o, i) => ({ id: `u${i}`, nombre: "Ana", email: `u${i}@t.com`, organization_id: o.id, rol: "ADMIN" }))
// Uno de otra campaña: no cuenta como ya enviado, y le da las columnas a la tabla en memoria.
const viejo = {
  id: "viejo", user_id: "u0", organization_id: "o0", email_type: "CAMPAIGN_CUSTOM", status: "SENT",
  sent_at: new Date().toISOString(), metadata: { subject: "Otra" },
}
const enviar = async (extra = {}) =>
  parseResponse(
    await POST(
      createPostRequest(
        { organizationIds: orgs.map((o) => o.id), subject: "Hola", htmlContent: "<p>Hola</p>", emailType: "CAMPAIGN_CUSTOM", envioId: ENVIO, ...extra },
        "http://localhost/api/superadmin/email-campaigns"
      ) as any
    )
  )
const destinatarios = () => vi.mocked(global.fetch).mock.calls.map(([, init]) => JSON.parse(String(init!.body)).to)

const fetchOriginal = global.fetch
beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  process.env.ENVIALOSIMPLE_API_KEY = "test-key"
  global.fetch = vi.fn().mockResolvedValue({ ok: true }) as any
})
afterEach(() => {
  global.fetch = fetchOriginal
  delete process.env.ENVIALOSIMPLE_API_KEY
  vi.restoreAllMocks()
})

describe("historial de campañas", () => {
  it("una campaña grande figura entera", async () => {
    const lifecycle_emails = Array.from({ length: 1200 }, (_, i) => ({
      id: `e${String(i).padStart(5, "0")}`, email_type: "CAMPAIGN_CUSTOM", status: i < 1190 ? "SENT" : "FAILED",
      sent_at: "2026-12-01T12:00:30.000Z", organization_id: "o1", metadata: { subject: "Novedades" },
    }))
    montarSupabaseEnMemoria({ lifecycle_emails }, { maxFilas: 1000, resultadoRpc: () => ({}) })
    const { body } = await parseResponse(await GET())
    expect(body.campaigns).toEqual([
      { emailType: "CAMPAIGN_CUSTOM", sentAt: "2026-12-01T12:00:30.000Z", totalSent: 1190, totalFailed: 10, subject: "Novedades" },
    ])
  })

  it("los correos de un mismo envío van juntos aunque haya tardado varios minutos", async () => {
    montarSupabaseEnMemoria(
      {
        lifecycle_emails: ["12:00:10", "12:03:40"].map((hora, i) => ({
          id: `e${i}`, email_type: "CAMPAIGN_CUSTOM", status: "SENT", sent_at: `2026-12-01T${hora}.000Z`,
          organization_id: "o1", metadata: { subject: "Novedades", envioId: ENVIO },
        })),
      },
      { resultadoRpc: () => ({}) }
    )
    const { body } = await parseResponse(await GET())
    expect(body.campaigns).toHaveLength(1)
    expect(body.campaigns[0].totalSent).toBe(2)
  })

  it("si no se puede leer el historial avisa, no dice que no hay campañas", async () => {
    montarSupabaseEnMemoria({ lifecycle_emails: [] }, { resultadoRpc: () => ({}), errorDeLectura: { lifecycle_emails: { message: "timeout" } } })
    expect((await parseResponse(await GET())).status).toBe(500)
  })
})

describe("envío de campañas", () => {
  it("reintentar el mismo envío le escribe solo a quien no le llegó", async () => {
    const mem = montarSupabaseEnMemoria({ organizations: orgs, users, lifecycle_emails: [viejo] })
    vi.mocked(global.fetch).mockImplementation(async (_url, init) => ({ ok: JSON.parse(String(init!.body)).to !== "u6@t.com" }) as Response)
    expect((await enviar()).body).toMatchObject({ sent: 6, failed: 1, omitidos: 0 })

    vi.mocked(global.fetch).mockClear().mockResolvedValue({ ok: true } as Response)
    expect((await enviar()).body).toMatchObject({ sent: 1, failed: 0, omitidos: 6 })
    expect(destinatarios()).toEqual(["u6@t.com"])
    expect(mem.filas("lifecycle_emails")).toHaveLength(9)
  })

  it("si el envío se corta a la mitad, lo ya mandado queda registrado", async () => {
    const mem = montarSupabaseEnMemoria({ organizations: orgs, users, lifecycle_emails: [viejo] })
    let registrados = -1
    vi.mocked(global.fetch).mockImplementation(async (_url, init) => {
      if (JSON.parse(String(init!.body)).to === "u5@t.com") registrados = mem.filas("lifecycle_emails").length - 1
      return { ok: true } as Response
    })
    await enviar()
    expect(registrados).toBe(5)
  })

  it("otro envío sí les vuelve a escribir", async () => {
    montarSupabaseEnMemoria({ organizations: orgs, users, lifecycle_emails: [viejo] })
    await enviar()
    expect((await enviar({ envioId: "b1f7c1f0-0a51-4a4e-8d6c-7d2f6f0f1b22" })).body).toMatchObject({ sent: 7, omitidos: 0 })
  })
})
