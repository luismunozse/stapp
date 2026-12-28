import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const { ruta } = vi.hoisted(() => ({ ruta: { actual: "/dashboard" } }))
vi.mock("next/navigation", () => ({
  usePathname: () => ruta.actual,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { name: "Ana", role: "TECNICO", avatar: null } }, status: "authenticated" }),
  signOut: vi.fn(),
}))
vi.mock("@/components/layout/sucursal-switcher", () => ({ SucursalSwitcher: () => null }))
vi.mock("@/components/shared/global-search", () => ({ GlobalSearch: () => null }))
vi.mock("@/components/notifications/notification-bell", () => ({
  NotificationBell: () => <button aria-label="Notificaciones" />,
}))
vi.mock("@/components/ordenes/deadline-calendar", () => ({
  DeadlineCalendar: () => <button aria-label="Compromisos de entrega" />,
}))
vi.mock("@/components/billing/plan-badge", () => ({ PlanBadge: () => null }))
vi.mock("@/components/shared/apk-download-banner", () => ({ ApkDownloadBanner: () => null }))
vi.mock("@/components/shared/business-logo", () => ({ BusinessLogo: () => null }))
vi.mock("@/components/shared/user-avatar", () => ({ UserAvatar: () => null }))
vi.mock("@/components/ui/theme-toggle", () => ({ ThemeToggle: () => null }))

import { Navbar } from "@/components/layout/navbar"
import { SidebarProvider } from "@/components/layout/sidebar-context"

const arbol = () => (
  <SidebarProvider>
    <Navbar />
  </SidebarProvider>
)
const cajon = () => document.getElementById("mobile-menu-drawer")!

describe("Barra de navegación", () => {
  beforeEach(() => {
    localStorage.clear()
    document.cookie = "sidebar:state=expanded;path=/"
    ruta.actual = "/dashboard"
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }))
  })

  it("contraída, cada ícono conserva su nombre", async () => {
    render(arbol())
    fireEvent.click(screen.getByRole("button", { name: "Contraer barra lateral" }))
    await waitFor(() => expect(document.getElementById("nav-ordenes")).toHaveAccessibleName("Órdenes"))
    expect(document.getElementById("nav-dashboard")).toHaveAttribute("aria-current", "page")
  })

  it("una sección plegada no recibe el foco", () => {
    render(arbol())
    const titulo = document.querySelector<HTMLElement>("aside button[aria-expanded]")!
    fireEvent.click(titulo)
    expect(titulo).toHaveAttribute("aria-expanded", "false")
    expect(titulo.nextElementSibling).toHaveAttribute("inert")
  })

  it("el menú del celular cerrado no recibe el foco, y se cierra al cambiar de pantalla", () => {
    const { rerender } = render(arbol())
    expect(cajon()).toHaveAttribute("inert")

    fireEvent.click(screen.getByRole("button", { name: "Abrir menú" }))
    expect(cajon()).not.toHaveAttribute("inert")

    ruta.actual = "/ordenes/1"
    rerender(arbol())
    expect(cajon()).toHaveAttribute("inert")
  })

  it("arriba en el celular quedan buscar y avisos; las entregas van en el menú", () => {
    render(arbol())
    const barra = within(document.querySelector("header")!)
    expect(barra.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Buscar o ir a",
      "Notificaciones",
      "Abrir menú",
    ])
    expect(cajon().querySelector('[aria-label="Compromisos de entrega"]')).not.toBeNull()
  })

  it("el rol se lee como lo dice la gente", () => {
    render(arbol())
    expect(within(cajon()).getByText("Técnico")).toBeInTheDocument()
  })
})
