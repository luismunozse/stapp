import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readFileSync } from "node:fs"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { renderToString } from "react-dom/server"

const usuario = vi.hoisted(() => ({ id: "u1" as string | undefined }))
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: { user: { id: usuario.id, name: "Tester", role: "TECNICO", avatar: null } },
    status: "authenticated",
  }),
  signOut: vi.fn(),
}))
vi.mock("@/components/layout/sucursal-switcher", () => ({ SucursalSwitcher: () => null }))
vi.mock("@/components/shared/global-search", () => ({ GlobalSearch: () => null }))
vi.mock("@/components/notifications/notification-bell", () => ({ NotificationBell: () => null }))
vi.mock("@/components/ordenes/deadline-calendar", () => ({ DeadlineCalendar: () => null }))
vi.mock("@/components/billing/plan-badge", () => ({ PlanBadge: () => null }))
vi.mock("@/components/shared/apk-download-banner", () => ({ ApkDownloadBanner: () => null }))
vi.mock("@/components/shared/business-logo", () => ({ BusinessLogo: () => null }))
vi.mock("@/components/shared/user-avatar", () => ({ UserAvatar: () => null }))
vi.mock("@/components/ui/theme-toggle", () => ({ ThemeToggle: () => null }))

import { Navbar } from "@/components/layout/navbar"
import { SidebarProvider } from "@/components/layout/sidebar-context"

const BUENOS_AIRES = "America/Argentina/Buenos_Aires"
const pagina = (zona = BUENOS_AIRES) => (
  <SidebarProvider>
    <Navbar zonaHoraria={zona} />
  </SidebarProvider>
)
const botones = (c: HTMLElement) => ({
  escritorio: c.querySelector<HTMLButtonElement>('[data-saludo="escritorio"]'),
  celular: c.querySelector<HTMLButtonElement>('header [data-saludo="celular"]'),
  menu: c.querySelector<HTMLButtonElement>('#mobile-menu-drawer [data-saludo="menu"]'),
})

let numero = 0

describe("Saludo de Año Nuevo en la barra", () => {
  beforeEach(() => {
    // Uno distinto por prueba: lo leído también queda en memoria.
    usuario.id = `u${++numero}`
    localStorage.clear()
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null)
    // jsdom no carga imágenes ni tiene decode.
    HTMLImageElement.prototype.decode = () => Promise.resolve()
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }))
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-31T12:00:00-03:00"))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("nunca se abre solo: solo está el ícono", () => {
    const { container } = render(pagina())
    act(() => void vi.advanceTimersByTime(60_000))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(botones(container).escritorio).not.toBeNull()
    expect(botones(container).celular).not.toBeNull()
    expect(botones(container).menu).not.toBeNull()
  })

  it("al tocarlo muestra el mensaje completo, firmado por STApp", () => {
    const { container } = render(pagina())
    fireEvent.click(botones(container).escritorio!)
    const carta = within(screen.getByRole("dialog", { name: "Gracias por elegir STApp" }))
    carta.getByText(
      "Este año nos confiaron sus órdenes, sus clientes y las cuentas de su taller. Sabemos lo que eso vale y les agradecemos que nos hayan elegido para acompañarlos en el trabajo de todos los días."
    )
    carta.getByText(
      "En 2027 vamos a seguir mejorando STApp para que cada día les resulte más simple. Les deseamos un año con salud, buen trabajo y tiempo para disfrutarlo."
    )
    carta.getByText(/¡Feliz 2027!/)
    expect(carta.queryByText("Luis")).toBeNull()
  })

  it.each([
    ["sin gráficos 3D", () => Promise.resolve()],
    ["sin poder cargar la foto", () => Promise.reject(new Error("sin conexión"))],
  ])("%s igual está el 2027, y el lector de pantalla lo saltea", async (_caso, decode) => {
    HTMLImageElement.prototype.decode = decode
    const { container } = render(pagina())
    fireEvent.click(botones(container).escritorio!)
    const carta = screen.getByRole("dialog")
    await act(async () => {})
    const escena = carta.querySelector('img[src="/anio-nuevo/taller.webp"]')!.closest('[aria-hidden="true"]')!
    expect(escena.querySelector("#anio-numero")).not.toBeNull()
    expect(escena.querySelector("canvas")).toBeNull()
    expect(carta.querySelector("h2")!.closest('[aria-hidden="true"]')).toBeNull()
  })

  it("haber leído el de Navidad no cuenta como leído", () => {
    localStorage.setItem(`stapp-saludo-navidad-2026:${usuario.id}`, "1")
    expect(botones(render(pagina()).container).escritorio!.dataset.pendiente).toBe("true")
  })

  it("una vez leído deja de llamar la atención y en el celular pasa al menú", () => {
    const { container, unmount } = render(pagina())
    expect(botones(container).escritorio!.dataset.pendiente).toBe("true")
    fireEvent.click(botones(container).celular!)
    fireEvent.click(screen.getByRole("button", { name: "Cerrar saludo" }))
    act(() => void vi.advanceTimersByTime(1000))

    expect(botones(container).escritorio!.dataset.pendiente).toBeUndefined()
    expect(botones(container).celular).toBeNull()
    expect(botones(container).menu).not.toBeNull()

    // Y se acuerda al volver a entrar.
    unmount()
    const otra = render(pagina())
    expect(botones(otra.container).celular).toBeNull()
    expect(botones(otra.container).escritorio!.dataset.pendiente).toBeUndefined()
  })

  it("si otra persona entra en la misma computadora, para ella está sin leer", () => {
    const { container, unmount } = render(pagina())
    fireEvent.click(botones(container).escritorio!)
    unmount()
    usuario.id = "otra-persona"
    expect(botones(render(pagina()).container).escritorio!.dataset.pendiente).toBe("true")
  })

  it("sin almacenamiento en el navegador igual se puede leer", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("bloqueado") })
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("bloqueado") })
    const { container } = render(pagina())
    fireEvent.click(botones(container).escritorio!)
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(botones(container).escritorio!.dataset.pendiente).toBeUndefined()
    vi.restoreAllMocks()
  })

  it("aparece a la medianoche del 31 y se va a la del 6 aunque la pantalla quede abierta", () => {
    vi.setSystemTime(new Date("2026-12-30T23:59:30-03:00"))
    const { container } = render(pagina())
    const ninguno = { escritorio: null, celular: null, menu: null }
    expect(botones(container)).toEqual(ninguno)
    act(() => void vi.advanceTimersByTime(31_000))
    expect(botones(container).escritorio).not.toBeNull()
    act(() => void vi.advanceTimersByTime(7 * 24 * 60 * 60 * 1000 - 60_000))
    expect(botones(container).escritorio).not.toBeNull()
    act(() => void vi.advanceTimersByTime(60_000))
    expect(botones(container)).toEqual(ninguno)
  })

  it("si la computadora estuvo suspendida, se corrige al volver", () => {
    vi.setSystemTime(new Date("2026-12-30T20:00:00-03:00"))
    const { container } = render(pagina())
    vi.setSystemTime(new Date("2026-12-31T09:00:00-03:00"))
    act(() => void document.dispatchEvent(new Event("visibilitychange")))
    expect(botones(container).escritorio).not.toBeNull()
  })

  it("respeta la hora de cada taller", () => {
    // 31/12 01:00 en Buenos Aires, 30/12 22:00 en México.
    vi.setSystemTime(new Date("2026-12-31T01:00:00-03:00"))
    expect(botones(render(pagina()).container).escritorio).not.toBeNull()
    expect(botones(render(pagina("America/Mexico_City")).container).escritorio).toBeNull()
  })

  it("no vuelve el Año Nuevo que viene, y el servidor nunca lo dibuja", () => {
    expect(renderToString(pagina())).not.toContain("data-saludo")
    vi.setSystemTime(new Date("2027-12-31T12:00:00-03:00"))
    expect(botones(render(pagina()).container).escritorio).toBeNull()
  })

  it("el panel le pasa a la barra la zona horaria del taller", () => {
    const layout = readFileSync("app/(dashboard)/layout.tsx", "utf8")
    expect(layout).toMatch(/\.select\("[^"]*zona_horaria[^"]*"\)/)
    expect(layout).toContain("<Navbar zonaHoraria={orgData?.zona_horaria} />")
  })
})
