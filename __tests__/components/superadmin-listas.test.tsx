// @vitest-environment jsdom
/** Superadmin: exportar trae todo lo filtrado y los avisos llegan a cualquier taller. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/superadmin",
}))
const { downloadCSV } = vi.hoisted(() => ({ downloadCSV: vi.fn() }))
vi.mock("@/lib/csv-export", async (original) => ({ ...(await original<object>()), downloadCSV }))
vi.mock("@/app/superadmin/pagos/_components/reconcile-mp-card", () => ({ ReconcileMpCard: () => null }))
vi.mock("@/app/superadmin/pagos/_components/webhook-events-card", () => ({ WebhookEventsCard: () => null }))
import OrganizacionesPage from "@/app/superadmin/organizaciones/page"
import PagosPage from "@/app/superadmin/pagos/page"
import SuscripcionesPage from "@/app/superadmin/suscripciones/page"
import BroadcastPage from "@/app/superadmin/broadcast/page"
import LogsPage from "@/app/superadmin/logs/page"
import { LeadsContent } from "@/app/superadmin/leads/_components/leads-content"
import { ConversacionesContent } from "@/app/superadmin/conversaciones/_components/conversaciones-content"

const responde = (body: unknown, status = 200) =>
  Promise.resolve({ ok: status < 400, status, headers: new Headers(), json: () => Promise.resolve(body), blob: () => Promise.resolve(new Blob()) } as unknown as Response)
function red(rutas: (url: URL) => unknown) {
  const mock = vi.fn((url: string) => {
    const r = rutas(new URL(String(url), "http://x")) as any
    return r instanceof Promise ? r : responde(r)
  })
  vi.stubGlobal("fetch", mock)
  return mock
}
/** Como la API: páginas de hasta 100 sobre `filas`. */
const paginar = (url: URL, campo: string, filas: unknown[], extra = {}) => {
  const limit = Math.min(Number(url.searchParams.get("limit") ?? 20), 100)
  const page = Number(url.searchParams.get("page") ?? 1)
  return { [campo]: filas.slice((page - 1) * limit, page * limit), total: filas.length, page, limit, ...extra }
}
const orgs = Array.from({ length: 250 }, (_, i) => ({
  id: `o${i}`, nombre: i === 249 ? 'Taller "Último", Salta' : `Taller ${i}`, slug: `t${i}`, email: null, telefono: null, activo: true,
  created_at: "2026-10-01T10:00:00Z", usersCount: 1, last_activity_at: null, subscription: null, deleted_at: null, archivada: false,
}))

beforeEach(() => {
  vi.clearAllMocks()
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
})
afterEach(() => vi.unstubAllGlobals())

describe("exportar trae todas las páginas", () => {
  const planilla = async () => {
    await waitFor(() => expect(downloadCSV).toHaveBeenCalledTimes(1))
    return String(downloadCSV.mock.calls[0][0])
  }
  const exportar = async () => fireEvent.click(await screen.findByRole("button", { name: /Exportar CSV/ }))

  it("organizaciones", async () => {
    red((url) => paginar(url, "organizations", orgs))
    render(<OrganizacionesPage />)
    await screen.findAllByText("Taller 0")
    await exportar()
    const csv = await planilla()
    expect(csv.split("\n")).toHaveLength(251)
    expect(csv).toContain('"Taller ""Último"", Salta"')
  })

  it("pagos", async () => {
    const payments = Array.from({ length: 130 }, (_, i) => ({
      id: `p${i}`, organization_id: "o1", organization: { nombre: `Taller ${i}`, slug: "t" }, amount: 100, currency: "ARS", status: "SUCCEEDED",
      payment_provider: "MERCADOPAGO", provider_payment_id: `mp${i}`, paid_at: "2026-12-01T10:00:00Z", created_at: "2026-12-01T10:00:00Z", plan_name: "Profesional", period_start: null, period_end: null,
    }))
    red((url) => paginar(url, "payments", payments, { totalAmountByCurrency: [] }))
    render(<PagosPage />)
    await screen.findAllByText("Taller 0")
    await exportar()
    expect((await planilla()).split("\n")).toHaveLength(131)
  })

  it("suscripciones", async () => {
    const subscriptions = orgs.map((o) => ({
      id: `s${o.id}`, status: "ACTIVE", payment_provider: null, billing_period: null, trial_end: null, current_period_end: null,
      cancel_at_period_end: false, created_at: "2026-10-01T10:00:00Z", plans: { id: "f", nombre: "Free", slug: "free", tipo: "FREE" }, organization: o,
    }))
    red((url) => paginar(url, "subscriptions", subscriptions, { counts: { active: 250, trialing: 0, expiredTrials: 0, past_due: 0, canceled: 0 } }))
    render(<SuscripcionesPage />)
    await screen.findAllByText("Taller 0")
    await exportar()
    expect((await planilla()).split("\n")).toHaveLength(251)
  })

  it("si falla una página avisa y no baja una planilla incompleta", async () => {
    red((url) => (url.searchParams.get("limit") === "100" && url.searchParams.get("page") === "2" ? responde({ error: "timeout" }, 500) : paginar(url, "organizations", orgs)))
    render(<OrganizacionesPage />)
    await screen.findAllByText("Taller 0")
    await exportar()
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(downloadCSV).not.toHaveBeenCalled()
  })
})

describe("elegir talleres", () => {
  const rutas = (url: URL) =>
    url.pathname.endsWith("/organizations/opciones")
      ? { organizations: orgs }
      : url.pathname.endsWith("/organizations")
        ? paginar(url, "organizations", orgs)
        : { broadcasts: [], logs: [], total: 0 }

  it("un aviso puede ir a cualquier taller, y se busca por nombre", async () => {
    red(rutas)
    render(<BroadcastPage />)
    fireEvent.keyDown(screen.getAllByRole("combobox")[0], { key: "ArrowDown" })
    fireEvent.click(await screen.findByRole("option", { name: "Organizaciones específicas" }))
    fireEvent.change(await screen.findByPlaceholderText("Buscar taller..."), { target: { value: "ultimo" } })
    expect(await screen.findByText('Taller "Último", Salta')).toBeInTheDocument()
    expect(screen.queryByText("Taller 0")).not.toBeInTheDocument()
  })

  it("si no hay coincidencias lo dice", async () => {
    red(rutas)
    render(<BroadcastPage />)
    fireEvent.keyDown(screen.getAllByRole("combobox")[0], { key: "ArrowDown" })
    fireEvent.click(await screen.findByRole("option", { name: "Organizaciones específicas" }))
    fireEvent.change(await screen.findByPlaceholderText("Buscar taller..."), { target: { value: "zzz" } })
    expect(await screen.findByText(/Ningún taller/)).toBeInTheDocument()
    expect(screen.queryByText(/Cargando/)).not.toBeInTheDocument()
  })

  it("auditoría pide la lista completa de talleres", async () => {
    const mock = red((url) => (url.pathname.endsWith("/audit-logs/stats") ? responde({ error: "sin datos" }, 500) : rutas(url)))
    render(<LogsPage />)
    await waitFor(() => expect(mock.mock.calls.some(([url]) => String(url).includes("/organizations/opciones"))).toBe(true))
  })
})

describe("listas con páginas", () => {
  it("leads: los totales salen del servidor y se puede pasar de página", async () => {
    const leads = Array.from({ length: 72 }, (_, i) => ({ id: `l${i}`, nombre: `Lead ${i}`, email: null, telefono: null, estado: "NUEVO", origen: "CHATBOT", score: 10, urgencia: null, cantidad_tecnicos: null, created_at: "2026-12-01T00:00:00Z" }))
    red((url) => {
      const page = Number(url.searchParams.get("page") ?? 1)
      return { leads: leads.slice((page - 1) * 50, page * 50), total: 72, stats: { calientes: 61, calificados: 69, convertidos: 33 } }
    })
    render(<LeadsContent />)
    expect(await screen.findByText("Lead 0")).toBeInTheDocument()
    expect(screen.getByText("61")).toBeInTheDocument()
    expect(screen.getByText("33")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /siguiente/i }))
    expect(await screen.findByText("Lead 71")).toBeInTheDocument()
  })

  it("conversaciones: se puede pasar de página", async () => {
    const mock = red(() => ({
      conversaciones: [{ id: "c1", session_id: "s", ip_address: null, referrer: null, created_at: "2026-12-01T00:00:00Z", activa: true, lead_capturado: false, lead_id: null, leads: null, mensaje_count: 2, ultimo_mensaje_usuario: "Hola", ultimo_mensaje_fecha: "2026-12-01T00:00:00Z" }],
      total: 52,
    }))
    render(<ConversacionesContent />)
    fireEvent.click(await screen.findByRole("button", { name: /siguiente/i }))
    await waitFor(() => expect(mock.mock.calls.some(([url]) => String(url).includes("page=2"))).toBe(true))
  })
})
