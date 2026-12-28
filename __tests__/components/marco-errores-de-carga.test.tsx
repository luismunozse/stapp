/**
 * Soporte, contactos, avisos, plan, perfil y configuración: si no se pudo leer, se dice.
 * Antes salía la lista vacía, un precio de relleno o "tu cuenta usa Google"
 * (auditoría impeccable 2026-12-23, 3.1).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import type { ReactElement } from "react"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"

const { router } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() },
}))
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/configuracion",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: { user: { id: "u-1", organizationId: "org-1", role: "ADMIN", name: "Ana" } },
    update: vi.fn(),
  }),
  signOut: vi.fn(),
}))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({
    formatDate: (d: string) => d,
    formatDateTime: (d: string) => d,
    formatPrice: (n: number) => `$${n}`,
    timezone: "America/Argentina/Buenos_Aires",
  }),
}))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ showError: vi.fn(), confirm: vi.fn() }) }))
vi.mock("@/components/notifications/push-settings", () => ({ PushSettings: () => null }))
vi.mock("@/components/perfil/zona-de-peligro", () => ({ ZonaDePeligro: () => null }))

import { TicketList } from "@/components/soporte/ticket-list"
import { TicketDetail } from "@/components/soporte/ticket-detail"
import { LeadsList } from "@/components/leads/leads-list"
import { NotificationBell } from "@/components/notifications/notification-bell"
import { SucursalSwitcher } from "@/components/layout/sucursal-switcher"
import { UpgradeModal } from "@/components/billing/upgrade-modal"
import { SubscriptionRequiredView } from "@/components/subscription/subscription-required-view"
import { BranchScopeLabel } from "@/components/reportes-avanzados/branch-scope-label"
import { WhatsAppSetup } from "@/components/configuracion/whatsapp-setup"
import { SucursalWhatsAppCard } from "@/components/configuracion/sucursal-whatsapp-card"
import { ApiKeysManager } from "@/components/configuracion/api-keys-manager"
import PerfilPage from "@/app/(dashboard)/perfil/page"
import DepositosPage from "@/app/(dashboard)/configuracion/depositos/page"
import SucursalesPage from "@/app/(dashboard)/configuracion/sucursales/page"
import WebhooksPage from "@/app/(dashboard)/configuracion/webhooks/page"
import BillingPage from "@/app/(dashboard)/configuracion/billing/page"

const fallo = () => vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: "x" }) }))
const responde = (datos: unknown) =>
  vi.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => datos }))

const montar = (nodo: ReactElement) =>
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
      {nodo}
    </SWRConfig>
  )

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.removeItem("sucursal-activa-ui")
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal("fetch", fallo())
})
afterEach(() => vi.unstubAllGlobals())

describe("un error de lectura no se muestra como lista vacía", () => {
  it.each<[string, () => ReactElement, string, RegExp]>([
    ["soporte", () => <TicketList />, "No pudimos cargar tus tickets", /No hay tickets/],
    ["un ticket", () => <TicketDetail ticketId="t-1" />, "No pudimos cargar el ticket", /no encontrado/],
    ["contactos", () => <LeadsList />, "No pudimos cargar los contactos", /No se encontraron|Total de/],
    ["plan vencido", () => <SubscriptionRequiredView />, "No pudimos cargar los precios", /19\.999/],
    ["cambiar de plan", () => <UpgradeModal open onClose={() => {}} />, "No pudimos cargar los precios", /19\.999/],
    ["mi plan", () => <BillingPage />, "No pudimos cargar tu plan", /Sin pagos|No hay pagos/],
    ["perfil", () => <PerfilPage />, "No pudimos cargar tu perfil", /Google/],
    ["depósitos", () => <DepositosPage />, "No pudimos cargar los depósitos", /Sin depósitos/],
    ["sucursales", () => <SucursalesPage />, "No pudimos cargar las sucursales", /Sin sucursales/],
    ["webhooks", () => <WebhooksPage />, "No pudimos cargar los webhooks", /Sin webhooks/],
    ["API keys", () => <ApiKeysManager />, "No pudimos cargar las claves", /Sin API keys|No hay/],
    ["WhatsApp", () => <WhatsAppSetup />, "No pudimos cargar el estado de WhatsApp", /Conectar WhatsApp/],
  ])("%s", async (_nombre, nodo, aviso, mentira) => {
    montar(nodo())
    expect(await screen.findByText(aviso)).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: "Reintentar" })[0]).toBeInTheDocument()
    expect(screen.queryByText(mentira)).not.toBeInTheDocument()
  })

  it("avisos: la campana abierta lo dice y no queda en 'Sin notificaciones'", async () => {
    montar(<NotificationBell />)
    fireEvent.click(await screen.findByRole("button", { name: /Notificaciones/ }))
    expect(await screen.findByText("No pudimos cargar los avisos")).toBeInTheDocument()
    expect(screen.queryByText("Sin notificaciones")).not.toBeInTheDocument()
  })

  it("selector de sucursal: no desaparece, deja reintentar", async () => {
    montar(<SucursalSwitcher />)
    const boton = await screen.findByRole("button", { name: /No pudimos cargar las sucursales/ })
    vi.stubGlobal(
      "fetch",
      responde({
        data: [
          { id: "a", nombre: "Centro", principal: true },
          { id: "b", nombre: "Norte", principal: false },
        ],
      })
    )
    fireEvent.click(boton)
    expect(await screen.findByRole("button", { name: /Todas las sucursales/ })).toBeInTheDocument()
  })

  it("WhatsApp de la sucursal: sin respuesta no dice que está desconectado", async () => {
    vi.stubGlobal("fetch", fallo())
    montar(<SucursalWhatsAppCard sucursalId="s1" />)
    expect(await screen.findByText(/No pudimos consultar si está conectado/)).toBeInTheDocument()
    expect(screen.queryByText("Desconectado")).not.toBeInTheDocument()
  })

  it("reportes: con una sucursal elegida no dice 'Todas' si no pudo leer el nombre", async () => {
    window.localStorage.setItem("sucursal-activa-ui", "b")
    montar(<BranchScopeLabel />)
    expect(await screen.findByText("Viendo una sola sucursal")).toBeInTheDocument()
  })
})

describe("soporte", () => {
  it("elegir 'Todos' no manda un estado que no existe", async () => {
    const fetchMock = responde([])
    vi.stubGlobal("fetch", fetchMock)
    montar(<TicketList />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" })
    fireEvent.click(await screen.findByRole("option", { name: "Todos" }))
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveTextContent("Todos"))
    expect(fetchMock.mock.calls.every(([u]) => !u.includes("estado=all"))).toBe(true)
  })
})
