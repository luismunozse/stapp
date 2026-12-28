// @vitest-environment jsdom
/** Superadmin: una lectura que falla no puede verse como "no hay nada". */
import { Suspense } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/superadmin",
}))
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock("@/app/superadmin/dashboard/_components/dashboard-charts", () => ({ DashboardCharts: () => null }))
vi.mock("@/app/superadmin/dashboard/_components/cron-panel", () => ({ CronPanel: () => null }))
vi.mock("@/app/superadmin/pagos/_components/reconcile-mp-card", () => ({ ReconcileMpCard: () => null }))

import { PageShell } from "@/components/ui/page-shell"
import { useSuperadminFetch } from "@/hooks/use-superadmin-fetch"
import OrganizacionesPage from "@/app/superadmin/organizaciones/page"
import OrganizacionPage from "@/app/superadmin/organizaciones/[id]/page"
import PagosPage from "@/app/superadmin/pagos/page"
import SuscripcionesPage from "@/app/superadmin/suscripciones/page"
import LogsPage from "@/app/superadmin/logs/page"
import WaitlistPage from "@/app/superadmin/waitlist/page"
import PlanesPage from "@/app/superadmin/planes/page"
import EditarPlanPage from "@/app/superadmin/planes/[id]/page"
import HistorialPlanPage from "@/app/superadmin/planes/[id]/historial/page"
import EmailCampaignsPage from "@/app/superadmin/email-campaigns/page"
import BroadcastPage from "@/app/superadmin/broadcast/page"
import MaintenanceBannerPage from "@/app/superadmin/maintenance-banner/page"
import { ConversacionesContent } from "@/app/superadmin/conversaciones/_components/conversaciones-content"
import { ChangelogContent } from "@/app/superadmin/changelog/_components/changelog-content"
import { LifecycleEmailsContent } from "@/app/superadmin/lifecycle-emails/_components/lifecycle-emails-content"
import { FeatureUsageContent } from "@/app/superadmin/feature-usage/_components/feature-usage-content"
import { EngagementContent } from "@/app/superadmin/engagement/_components/engagement-content"
import { LeadsContent } from "@/app/superadmin/leads/_components/leads-content"
import { LeadDetailContent } from "@/app/superadmin/leads/[id]/_components/lead-detail-content"
import { BetaAndroidContent } from "@/app/superadmin/beta-android/_components/beta-android-content"
import { DashboardContent } from "@/app/superadmin/dashboard/_components/dashboard-content"
import { AnomaliesWidget } from "@/app/superadmin/dashboard/_components/anomalies-widget"
import { WebhookEventsCard } from "@/app/superadmin/pagos/_components/webhook-events-card"
import { OrgFeatureFlagsSection } from "@/app/superadmin/organizaciones/[id]/_components/org-feature-flags-section"
import { OrgFacturacionDelegadaSection } from "@/app/superadmin/organizaciones/[id]/_components/org-facturacion-delegada-section"
import { TicketsListSuperadmin } from "@/components/superadmin/soporte/tickets-list-superadmin"
import { TicketDetailSuperadmin } from "@/components/superadmin/soporte/ticket-detail-superadmin"
import { GlobalSearch } from "@/components/superadmin/global-search"

const bien = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
const mal = (status = 500, body: unknown = { error: "Error interno" }) => ({ ok: false, status, json: async () => body })
function red(responder: (url: string) => unknown) {
  const mock = vi.fn(async (url: string) => responder(String(url)))
  vi.stubGlobal("fetch", mock)
  return mock
}
const org = { id: "o1", nombre: "Taller", slug: "taller" } as any
const params = Promise.resolve({ id: "x1" })
const montar = (ui: React.ReactElement) => act(async () => { render(<Suspense fallback={null}>{ui}</Suspense>) })

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("si falla la lectura, ofrece reintentar y no dice que no hay nada", () => {
  it.each<[string, React.ReactElement, RegExp | null]>([
    ["organizaciones", <OrganizacionesPage key="1" />, /No se encontraron organizaciones/],
    ["organización", <OrganizacionPage key="2" params={params} />, /no encontrada/],
    ["pagos", <PagosPage key="3" />, /No se encontraron pagos/],
    ["suscripciones", <SuscripcionesPage key="4" />, /No se encontraron suscripciones/],
    ["auditoría", <LogsPage key="5" />, /No se encontraron logs/],
    ["lista de espera", <WaitlistPage key="6" />, /No hay registros/],
    ["planes", <PlanesPage key="7" />, /No hay planes/],
    ["editar plan", <EditarPlanPage key="8" params={params} />, null],
    ["historial del plan", <HistorialPlanPage key="9" params={params} />, /no encontrado/],
    ["campañas", <EmailCampaignsPage key="10" />, /No hay campañas/],
    ["notificaciones", <BroadcastPage key="11" />, /No hay notificaciones/],
    ["banner de mantenimiento", <MaintenanceBannerPage key="12" />, /El aviso está oculto/],
    ["conversaciones", <ConversacionesContent key="13" />, /No hay conversaciones/],
    ["novedades", <ChangelogContent key="14" />, /No hay novedades/],
    ["emails automáticos", <LifecycleEmailsContent key="15" />, /No hay plantillas/],
    ["uso de funciones", <FeatureUsageContent key="16" />, /Sin organizaciones activas/],
    ["salud y retención", <EngagementContent key="17" />, /No hay organizaciones/],
    ["leads", <LeadsContent key="18" />, /No se encontraron leads/],
    ["lead", <LeadDetailContent key="19" leadId="l1" />, null],
    ["beta de Android", <BetaAndroidContent key="20" />, /No hay inscriptos/],
    ["panel", <DashboardContent key="21" />, null],
    ["anomalías", <AnomaliesWidget key="22" />, null],
    ["webhooks", <WebhookEventsCard key="23" />, /Sin webhooks/],
    ["feature flags", <OrgFeatureFlagsSection key="24" organization={org} />, /no define features/],
    ["facturación delegada", <OrgFacturacionDelegadaSection key="25" organization={org} />, null],
    ["soporte", <TicketsListSuperadmin key="26" />, /No hay tickets/],
    ["ticket", <TicketDetailSuperadmin key="27" ticketId="t1" />, /no encontrado/i],
  ])("%s", async (_nombre, ui, falso) => {
    const fetchMock = red(() => mal())
    await montar(ui)
    const botones = await screen.findAllByRole("button", { name: "Reintentar" })
    if (falso) expect(screen.queryByText(falso)).not.toBeInTheDocument()
    const antes = fetchMock.mock.calls.length
    await act(async () => { fireEvent.click(botones[0]) })
    expect(fetchMock.mock.calls.length).toBeGreaterThan(antes)
  })

  it("una organización que no existe sí dice que no se encontró", async () => {
    red(() => mal(404, { error: "Organización no encontrada" }))
    await montar(<OrganizacionPage params={params} />)
    expect(await screen.findByText("Organización no encontrada")).toBeInTheDocument()
  })

  it("buscador", async () => {
    red(() => mal())
    render(<GlobalSearch />)
    fireEvent.keyDown(document, { key: "k", ctrlKey: true })
    fireEvent.change(await screen.findByPlaceholderText(/Buscar/), { target: { value: "taller" } })
    expect(await screen.findByText(/No pudimos buscar/, {}, { timeout: 2000 })).toBeInTheDocument()
  })
})

describe("useSuperadminFetch", () => {
  it("si falla un refresco conserva lo que ya se había leído", async () => {
    let anda = true
    red(() => (anda ? bien({ n: 1 }) : mal()))
    const { result } = renderHook(() => useSuperadminFetch<{ n: number }>())
    await act(async () => { await result.current.fetchData("/api/x?page=1") })
    anda = false
    await act(async () => { await result.current.fetchData("/api/x?page=2") })
    expect(result.current.data).toEqual({ n: 1 })
    expect(result.current.error).toMatchObject({ status: 500 })
  })

  it("no deja los datos de una ficha en la de otra", async () => {
    let anda = true
    red(() => (anda ? bien({ n: 1 }) : mal()))
    const { result } = renderHook(() => useSuperadminFetch<{ n: number }>())
    await act(async () => { await result.current.fetchData("/api/orgs/1") })
    anda = false
    await act(async () => { await result.current.fetchData("/api/orgs/2") })
    expect(result.current.data).toBeNull()
  })

  it("una respuesta de error sin JSON no muestra un mensaje técnico", async () => {
    red(() => ({ ok: false, status: 502, json: async () => { throw new SyntaxError("Unexpected token <") } }))
    const { result } = renderHook(() => useSuperadminFetch())
    await act(async () => { await result.current.fetchData("/api/x") })
    expect(toastError).toHaveBeenCalledWith("Error (502)")
  })
})

it("auditoría: si falla la exportación lo dice", async () => {
  red((url) => (/\/(export|stats)/.test(url) ? mal() : bien({ logs: [], total: 0, organizations: [] })))
  await montar(<LogsPage />)
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Exportar/ })) })
  await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/exportar/i)))
})

it("si falla un refresco, la lista sigue a la vista con el aviso arriba", async () => {
  let anda = true
  red(() => (anda ? bien({ plans: [{ id: "p", nombre: "Profesional", tipo: "PREMIUM", activo: true, precio_mensual: 1, precio_anual: 1, features: [], feature_flags: {} }] }) : mal()))
  let recargar: () => Promise<unknown> = async () => {}
  function Lista() {
    const { data, error, fetchData } = useSuperadminFetch<{ plans: { nombre: string }[] }>()
    recargar = () => fetchData("/api/superadmin/plans")
    return (
      <PageShell title="Planes" carga={{ que: "los planes", error, conDatos: !!data, onReintentar: recargar }}>
        <p>{data?.plans[0]?.nombre ?? "No hay planes"}</p>
      </PageShell>
    )
  }
  render(<Lista />)
  await act(async () => { await recargar() })
  anda = false
  await act(async () => { await recargar() })
  expect(screen.getByText("Profesional")).toBeInTheDocument()
  expect(screen.getByRole("alert")).toHaveTextContent(/puede no estar al día/)
})
