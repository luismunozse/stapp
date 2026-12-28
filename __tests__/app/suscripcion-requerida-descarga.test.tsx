import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen } from "@testing-library/react"

vi.mock("@/lib/subscriptions", () => ({
  hasValidAccess: vi.fn(async () => ({ hasAccess: false })),
  getSubscriptionInfo: vi.fn(async () => null),
  getTrialInfo: vi.fn(async () => ({ daysRemaining: 0 })),
}))
vi.mock("@/components/configuracion/descargar-mis-datos", () => ({ DescargarMisDatos: () => <p>todo el taller</p> }))
vi.mock("@/components/billing/upgrade-modal", () => ({ UpgradeModal: () => null }))

import { auth } from "@/lib/auth"
import Page from "@/app/suscripcion-requerida/page"

const abrir = async (user: Record<string, unknown>) => {
  vi.mocked(auth).mockResolvedValue({ user: { id: "u1", organizationId: "o1", ...user }, expires: "" } as never)
  render(await Page({ searchParams: Promise.resolve({ reason: "past_due" }) }))
}

describe("cuenta bloqueada: llevarse los datos", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ plans: [] }), { status: 200 })))
  })

  it("un administrador puede bajar todo", async () => {
    await abrir({ role: "ADMIN" })
    expect(screen.getByText("todo el taller")).toBeInTheDocument()
  })

  it.each([{ role: "VENDEDOR" }, { role: "TECNICO" }, { role: "ADMIN", isImpersonating: true }, { role: "ADMIN", isSuperadmin: true }])(
    "%o sigue con las planillas sueltas de siempre",
    async (user) => {
      await abrir(user)
      expect(screen.queryByText("todo el taller")).toBeNull()
      expect(screen.getByRole("link", { name: /clientes/i })).toHaveAttribute("href", "/api/export/clientes?format=xlsx")
    }
  )
})
