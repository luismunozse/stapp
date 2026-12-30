import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { auth } from "@/lib/auth"
import { supabaseAdmin } from "@/lib/supabase"
import { createChainMock } from "../api/helpers"

const { trial, falla, nada, suscripcion } = vi.hoisted(() => ({
  suscripcion: { actual: { planNombre: "Profesional" } as Record<string, unknown> },
  falla: { suscripcion: false },
  trial: { isInTrial: true, isPaid: false, daysRemaining: 5 },
  nada: () => null,
}))

vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }))
vi.mock("next/server", async (original) => ({ ...(await original<object>()), connection: async () => {} }))
vi.mock("next/navigation", () => ({ redirect: vi.fn(), useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null, status: "authenticated" }) }))
vi.mock("@/lib/subscriptions", () => ({
  hasValidAccess: async () => {
    if (falla.suscripcion) throw new Error("timeout")
    return { hasAccess: true }
  },
  getTrialInfo: async () => trial,
  getSubscriptionInfo: async () => suscripcion.actual,
}))
vi.mock("@/lib/asistente/access", () => ({ canUseAsistente: async () => {
  if (falla.suscripcion) throw new Error("timeout")
  return false
} }))
vi.mock("@/components/layout/navbar", () => ({ Navbar: nada }))
vi.mock("@/components/layout/sidebar-main", () => ({ SidebarMain: ({ children }: any) => <main>{children}</main> }))
vi.mock("@/components/layout/guardia-de-cambios", () => ({ GuardiaDeCambios: nada }))
vi.mock("@/components/subscription/trial-banner", () => ({ TrialBanner: () => <p>aviso de prueba</p> }))
vi.mock("@/components/billing/trial-countdown-banner", () => ({ TrialCountdownBanner: () => <p>aviso de plan</p> }))
vi.mock("@/components/billing/aviso-pago-unico", () => ({
  AvisoPagoUnicoBanner: (p: Record<string, unknown>) => <p>{`aviso de vencimiento: ${p.tipo}, ${p.vence}, ${p.margenHasta}`}</p>,
}))
vi.mock("@/components/subscription/usage-warning-banner", () => ({ UsageWarningBanner: nada }))
vi.mock("@/components/subscription/policy-change-modal", () => ({ PolicyChangeModal: nada }))
vi.mock("@/components/guided-tour", () => ({ GuidedTour: nada }))
vi.mock("@/components/shared/apk-download-banner", () => ({ ApkDownloadBanner: nada }))

import { redirect } from "next/navigation"
import DashboardLayout from "@/app/(dashboard)/layout"

async function mostrar(role: string) {
  vi.mocked(auth).mockResolvedValue({ user: { id: "u", organizationId: "org-1", role, email: "a@b.c" } } as any)
  render(await DashboardLayout({ children: <p>panel</p> }))
}

describe("Avisos de suscripción en el panel", () => {
  beforeEach(() => {
    trial.isInTrial = true
    falla.suscripcion = false
    suscripcion.actual = { planNombre: "Profesional" }
    vi.mocked(redirect).mockClear()
    vi.mocked(supabaseAdmin.from).mockImplementation(() => createChainMock(null) as any)
  })

  it("en prueba, el administrador ve un solo aviso", async () => {
    await mostrar("ADMIN")
    expect(screen.getByText("aviso de prueba")).toBeInTheDocument()
    expect(screen.queryByText("aviso de plan")).not.toBeInTheDocument()
  })

  it("sin prueba en curso, el administrador ve el aviso de plan", async () => {
    trial.isInTrial = false
    await mostrar("ADMIN")
    expect(screen.queryByText("aviso de prueba")).not.toBeInTheDocument()
    expect(screen.getByText("aviso de plan")).toBeInTheDocument()
  })

  it.each(["TECNICO", "VENDEDOR"])("%s no ve ninguno", async (role) => {
    await mostrar(role)
    expect(screen.getByText("panel")).toBeInTheDocument()
    expect(screen.queryByText(/aviso de/)).not.toBeInTheDocument()
  })

  it("si no se pudo leer la suscripción, deja entrar y no avisa nada del plan", async () => {
    falla.suscripcion = true
    await mostrar("ADMIN")
    expect(redirect).not.toHaveBeenCalled()
    expect(screen.getByText("panel")).toBeInTheDocument()
    expect(screen.queryByText(/aviso de/)).not.toBeInTheDocument()
  })

  describe("vence un pago único", () => {
    beforeEach(() => {
      trial.isInTrial = false
      suscripcion.actual = {
        planNombre: "Profesional",
        planTipo: "PREMIUM",
        status: "ACTIVE",
        paymentProvider: "MERCADOPAGO",
        autoDebito: false,
        cancelAtPeriodEnd: false,
        currentPeriodEnd: new Date(Date.now() - 36e5).toISOString(),
      }
    })

    it("el administrador ve el aviso con las fechas del taller", async () => {
      await mostrar("ADMIN")
      expect(screen.getByText(/aviso de vencimiento: vencido, (hoy|ayer), el \d+ de \w+/)).toBeInTheDocument()
    })

    it.each(["TECNICO", "VENDEDOR"])("%s no lo ve", async (role) => {
      await mostrar(role)
      expect(screen.queryByText(/aviso de vencimiento/)).not.toBeInTheDocument()
    })

    it("con el pago al día no aparece", async () => {
      suscripcion.actual.currentPeriodEnd = new Date(Date.now() + 20 * 864e5).toISOString()
      await mostrar("ADMIN")
      expect(screen.queryByText(/aviso de vencimiento/)).not.toBeInTheDocument()
    })
  })
})
