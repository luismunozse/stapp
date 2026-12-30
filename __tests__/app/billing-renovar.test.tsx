import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"

const nav = vi.hoisted(() => ({ query: "" }))
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(nav.query),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/configuracion/billing",
}))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ confirm: vi.fn(), showError: vi.fn() }) }))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ timezone: "America/Argentina/Buenos_Aires", formatPrice: (n: number) => `$${n}` }),
}))

import BillingPage from "@/app/(dashboard)/configuracion/billing/page"

const en = (dias: number) => new Date(Date.now() + dias * 86400_000).toISOString()
const LIMITES = { ordenes: null, tecnicos: null, clientes: null, vendedores: null, storageMb: null, sucursales: null }
const suscripcion = (over: Record<string, unknown> = {}) => ({
  id: "s1",
  planNombre: "Profesional",
  planTipo: "PREMIUM",
  planSlug: "profesional",
  status: "ACTIVE",
  billingPeriod: "MONTHLY",
  paymentProvider: "MERCADOPAGO",
  autoDebito: false,
  currentPeriodEnd: en(3),
  trialEnd: null,
  cancelAtPeriodEnd: false,
  limits: LIMITES,
  features: [],
  featureFlags: {},
  ...over,
})

async function mostrar(sub: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () => (url.includes("/payments") ? { payments: [] } : { subscription: sub, usage: null, plans: [] }),
    }))
  )
  render(<BillingPage />)
  await screen.findByText("Tu plan actual")
}

const renovar = () => screen.queryByRole("button", { name: "Renovar" })

describe("Mi plan: renovar un pago único", () => {
  beforeEach(() => {
    nav.query = ""
    window.history.replaceState(null, "", "/configuracion/billing")
  })
  afterEach(() => vi.unstubAllGlobals())

  it("cerca del vencimiento ofrece renovar y aclara que no pierde días", async () => {
    await mostrar(suscripcion())
    fireEvent.click(renovar()!)
    expect(await screen.findByRole("dialog", { name: "Renovar plan Profesional" })).toHaveTextContent(
      "lo nuevo empieza cuando termina lo que ya pagaste"
    )
    expect(screen.getByRole("radio", { name: /Pago único/ })).toBeChecked()
  })

  it("vencido dice hasta cuándo tiene y qué pasa después", async () => {
    await mostrar(suscripcion({ currentPeriodEnd: en(-1.01) }))
    expect(screen.getByText(/Venció ayer|Venció el/)).toHaveTextContent("Después pasás al plan Free")
    expect(screen.getByText("Vencido")).toBeInTheDocument()
    expect(renovar()).toBeInTheDocument()
  })

  it.each([
    ["recién pagado", { currentPeriodEnd: en(30) }],
    ["con débito automático", { autoDebito: true }],
    ["cancelado", { cancelAtPeriodEnd: true }],
    ["cargado a mano", { paymentProvider: "MANUAL" }],
  ])("%s: no ofrece renovar", async (_nombre, over) => {
    await mostrar(suscripcion(over))
    expect(renovar()).not.toBeInTheDocument()
  })

  it.each(["mp_success", "mp_pending"])("recién vuelto de pagar (%s) no ofrece pagar de nuevo", async (param) => {
    nav.query = `${param}=true`
    await mostrar(suscripcion())
    expect(renovar()).not.toBeInTheDocument()
  })

  it("el enlace del aviso abre la ventana de pago una sola vez", async () => {
    nav.query = "renovar=true"
    window.history.replaceState(null, "", "/configuracion/billing?renovar=true")
    await mostrar(suscripcion())
    expect(await screen.findByRole("dialog", { name: "Renovar plan Profesional" })).toBeInTheDocument()
    // Sin el parámetro, tocar otra vez el aviso la vuelve a abrir, y recargar no.
    expect(window.location.search).toBe("")
  })

  it("el enlace de un correo viejo no le abre el pago a quien ya renovó", async () => {
    nav.query = "renovar=true"
    window.history.replaceState(null, "", "/configuracion/billing?renovar=true")
    await mostrar(suscripcion({ currentPeriodEnd: en(30) }))
    await waitFor(() => expect(window.location.search).toBe(""))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("y a quien ya pasó a Free le ofrece contratar", async () => {
    nav.query = "renovar=true"
    await mostrar(suscripcion({ planTipo: "FREE", planNombre: "Free", paymentProvider: null, currentPeriodEnd: null }))
    expect(await screen.findByRole("dialog", { name: "Activar plan Profesional" })).toBeInTheDocument()
  })
})
