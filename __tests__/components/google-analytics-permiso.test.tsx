/**
 * Google Analytics y Ads arrancaban con permiso en todas las páginas: "Rechazar" se olvidaba al
 * recargar, y en las de los clientes del taller salía la dirección completa, con la clave de su orden.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"

const { ruta } = vi.hoisted(() => ({ ruta: { actual: "/" } }))
vi.mock("next/navigation", () => ({ usePathname: () => ruta.actual }))
vi.mock("next/script", () => ({
  default: ({ id, src, children }: { id?: string; src?: string; children?: string }) => (
    <i data-testid="script" data-id={id} data-src={src}>{children}</i>
  ),
}))

let GoogleAnalytics: () => React.ReactNode
beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", "G-ABC123")
  vi.stubEnv("NEXT_PUBLIC_GOOGLE_ADS_ID", "AW-123456")
  GoogleAnalytics = (await import("@/components/seo/google-analytics")).GoogleAnalytics
})
afterAll(() => vi.unstubAllEnvs())

type VentanaConGtag = Window & { dataLayer?: ArrayLike<unknown>[]; gtag?: unknown }

/** Corre los scripts de la página, en orden, y devuelve lo que recibe Google. */
function comandos() {
  render(<GoogleAnalytics />)
  for (const s of screen.queryAllByTestId("script")) if (s.textContent) window.eval(s.textContent)
  return Array.from((window as VentanaConGtag).dataLayer ?? []).map((c) => Array.from(c))
}
const permisoInicial = () => comandos().find((c) => c[0] === "consent" && c[1] === "default")?.[2] as Record<string, string>

describe("Google Analytics y Ads", () => {
  beforeEach(() => {
    localStorage.clear()
    ruta.actual = "/"
    delete (window as VentanaConGtag).dataLayer
    delete (window as VentanaConGtag).gtag
  })

  it.each(["rejected", "essential"])("si el visitante eligió '%s', arranca sin permiso", (eleccion) => {
    localStorage.setItem("cookie-consent", eleccion)
    expect(permisoInicial()).toMatchObject({
      analytics_storage: "denied",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
      security_storage: "granted",
    })
  })

  it("si aceptó, arranca con permiso", () => {
    localStorage.setItem("cookie-consent", "all")
    expect(permisoInicial()).toMatchObject({ analytics_storage: "granted", ad_storage: "granted" })
  })

  it("el permiso se fija antes de medir la visita", () => {
    const orden = comandos().map((c) => c[0])
    expect(orden.indexOf("consent")).toBeLessThan(orden.indexOf("config"))
  })

  it.each([
    "/seguimiento/abc123", "/cotizacion/abc123", "/catalogo/taller", "/kiosco/abc123", "/subir-fotos/abc123",
    "/reset-password/abc123", "/verificar-email",
  ])("no carga en %s", (path) => {
    ruta.actual = path
    render(<GoogleAnalytics />)
    expect(screen.queryAllByTestId("script")).toHaveLength(0)
  })

  // "/cotizaciones" es el panel del taller, no el presupuesto que abre el cliente.
  it.each(["/", "/precios", "/registro", "/cotizaciones"])("sigue cargando en %s", (path) => {
    ruta.actual = path
    render(<GoogleAnalytics />)
    expect(screen.queryAllByTestId("script").length).toBeGreaterThan(0)
  })
})

describe("Cambiar la elección en Configuración", () => {
  it("'Solo esenciales' corta también los datos para anuncios", async () => {
    const gtag = vi.fn()
    ;(window as VentanaConGtag).gtag = gtag
    const { CookieSettings } = await import("@/components/cookie-settings")
    render(<CookieSettings />)
    fireEvent.click(screen.getByRole("button", { name: "Solo esenciales" }))
    expect(gtag).toHaveBeenCalledWith("consent", "update", {
      analytics_storage: "denied",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    })
  })
})
