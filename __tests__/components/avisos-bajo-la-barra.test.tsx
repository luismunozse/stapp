/**
 * En computadora hay una barra fija arriba a la derecha (Navbar) cuyo ancho
 * cambia con el plan, el asistente y las sucursales. Los avisos de suscripción
 * iban en el mismo renglón: el de plan Free quedaba con sus botones tapados y el
 * de prueba, con su contenedor de lado a lado, no dejaba tocar la barra.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readFileSync } from "node:fs"
import { render, screen } from "@testing-library/react"
import { AvisosBajoLaBarra } from "@/components/layout/avisos-bajo-la-barra"
import { TrialBanner } from "@/components/subscription/trial-banner"
import { TrialCountdownBanner } from "@/components/billing/trial-countdown-banner"
import { UsageWarningBanner } from "@/components/subscription/usage-warning-banner"

const respuestas: Record<string, unknown> = {
  "/api/subscriptions": { subscription: { id: "s1", planSlug: "free", planTipo: "FREE", status: "ACTIVE" } },
  "/api/subscriptions/usage": {
    usage: { ordenesMesActual: 29, tecnicos: 1, vendedores: 0, clientes: 3, storageMb: 1 },
    limits: { ordenes: 30, tecnicos: null, vendedores: null, clientes: null, storageMb: null },
    percentages: {},
    planType: "FREE",
  },
}

describe("Avisos de suscripción y la barra de arriba", () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => respuestas[url] })))
  })
  afterEach(() => vi.unstubAllGlobals())

  it("sin avisos no ocupan lugar", () => {
    const { container } = render(<AvisosBajoLaBarra>{null}</AvisosBajoLaBarra>)
    const caja = container.firstElementChild!
    expect(caja.classList.contains("lg:empty:p-0")).toBe(true)
    expect(caja.childNodes).toHaveLength(0)
  })

  it("los avisos de plan Free y de uso no reservan un ancho fijo para la barra", async () => {
    const { container } = render(<><TrialCountdownBanner /><UsageWarningBanner /></>)
    await screen.findByText("Ver Profesional")
    await screen.findByText("Ver planes")
    expect(container.innerHTML).not.toMatch(/lg:pr-\[/)
  })

  it("el aviso de prueba no flota sobre la barra en computadora", async () => {
    render(<TrialBanner daysRemaining={10} />)
    const contenedor = (await screen.findByRole("link", { name: /Suscribirse/ })).closest(".fixed")!
    expect(contenedor.classList.contains("lg:static")).toBe(true)
  })

  // Solo había margen mientras un aviso general estaba activo: sin él, la barra
  // tapaba "Nuevo", "Exportar" y demás botones del encabezado de cada página.
  it("el contenido deja siempre el lugar de la barra en computadora", () => {
    const layout = readFileSync("app/(dashboard)/layout.tsx", "utf8")
    expect(layout.match(/safe-area-inset-top,0px\)\)\] lg:pt-10"/g)).toHaveLength(2)
    expect(layout).not.toContain("lg:pt-0")
  })

  it("el panel pone todos los avisos en ese lugar", () => {
    const layout = readFileSync("app/(dashboard)/layout.tsx", "utf8")
    const dentro = layout.match(/<AvisosBajoLaBarra>([\s\S]*?)<\/AvisosBajoLaBarra>/)?.[1] ?? ""
    for (const aviso of ["<MaintenanceBanner", "<TrialBanner", "<TrialCountdownBanner", "<AvisoPagoUnicoBanner", "<UsageWarningBanner"]) {
      expect(dentro).toContain(aviso)
      expect(layout.split(aviso)).toHaveLength(2)
    }
  })
})
