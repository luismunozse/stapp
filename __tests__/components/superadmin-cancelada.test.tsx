// @vitest-environment jsdom
/** Superadmin: cancelar en el momento bloquea al taller; se avisa antes y la ficha lo muestra después. */
import { Suspense } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, within } from "@testing-library/react"

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

import { ModalProvider } from "@/contexts/modal-context"
import OrganizacionPage from "@/app/superadmin/organizaciones/[id]/page"
import SuscripcionesPage from "@/app/superadmin/suscripciones/page"

const plan = { id: "p", nombre: "Profesional", slug: "profesional", tipo: "PREMIUM" }
const suscripcion = {
  id: "s", organization_id: "a", plan_id: "p", status: "ACTIVE", billing_period: "YEARLY", payment_provider: "MANUAL",
  current_period_start: "2026-02-16T22:36:13Z", current_period_end: "2099-02-16T22:36:13Z", trial_end: null,
  canceled_at: null, cancel_at_period_end: false, created_at: "2026-01-12T10:00:00Z", plans: plan,
}
const taller = { id: "a", nombre: "Taller A", slug: "taller-a", activo: true, created_at: "2026-10-01T10:00:00Z", deleted_at: null }
let organization: Record<string, unknown>
let subscription: Record<string, unknown>

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
  organization = taller
  subscription = suscripcion
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const u = String(url)
    const body = /organizations\/a$/.test(u)
      ? { organization, subscription, users: [], payments: [], usage: null, limitOverrides: null }
      : /subscriptions\?/.test(u)
        ? { subscriptions: [{ ...suscripcion, organization: taller }], total: 1, counts: { active: 1, trialing: 0, expiredTrials: 0, past_due: 0, canceled: 0 } }
        : {}
    return { ok: true, status: 200, json: async () => body }
  }))
})
afterEach(() => vi.unstubAllGlobals())

const params = Promise.resolve({ id: "a" })
async function abrirFicha() {
  await act(async () => { render(<ModalProvider><Suspense fallback={null}><OrganizacionPage params={params} /></Suspense></ModalProvider>) })
  await screen.findByRole("heading", { name: /Taller A/ })
}

describe("ficha de un taller con la suscripción cancelada", () => {
  it("dice que está cancelada y no que está activo", async () => {
    subscription = { ...suscripcion, status: "CANCELED", canceled_at: "2026-12-29T00:45:20Z" }
    await abrirFicha()
    expect(screen.getByText("Suscripción cancelada")).toBeInTheDocument()
    expect(screen.queryByText("Activo")).not.toBeInTheDocument()
  })

  it("no muestra días restantes ni el estado en inglés", async () => {
    subscription = { ...suscripcion, status: "CANCELED", canceled_at: "2026-12-29T00:45:20Z" }
    await abrirFicha()
    expect(screen.getByText("Cancelada")).toBeInTheDocument()
    expect(screen.queryByText("CANCELED")).not.toBeInTheDocument()
    expect(screen.queryByText(/restantes/)).not.toBeInTheDocument()
  })

  it("si además está suspendido, dice las dos cosas", async () => {
    organization = { ...taller, activo: false }
    subscription = { ...suscripcion, status: "CANCELED" }
    await abrirFicha()
    expect(screen.getByText("Suspendido")).toBeInTheDocument()
    expect(screen.getByText("Suscripción cancelada")).toBeInTheDocument()
  })

  it("con la suscripción activa sigue como siempre", async () => {
    await abrirFicha()
    expect(screen.getByText("Activo")).toBeInTheDocument()
    expect(screen.getByText(/restantes/)).toBeInTheDocument()
    expect(screen.queryByText("Suscripción cancelada")).not.toBeInTheDocument()
  })
})

describe("aviso de bloqueo al cancelar en el momento", () => {
  const revisar = (dialogo: HTMLElement) => {
    expect(dialogo).not.toHaveTextContent(/bloqueado/)
    fireEvent.click(within(dialogo).getByRole("checkbox"))
    expect(dialogo).toHaveTextContent(/queda bloqueado en el momento/)
    expect(dialogo).toHaveTextContent(/pasa al plan Free/)
    fireEvent.click(within(dialogo).getByRole("checkbox"))
    expect(dialogo).not.toHaveTextContent(/bloqueado/)
  }

  it("lo avisa la ficha del taller", async () => {
    await abrirFicha()
    fireEvent.click(screen.getByRole("button", { name: "Cancelar suscripción" }))
    revisar(await screen.findByRole("dialog"))
  })

  it("lo avisa Suscripciones", async () => {
    render(<SuscripcionesPage />)
    await screen.findAllByText("Taller A")
    fireEvent.click(screen.getAllByRole("button", { name: "Más acciones" })[0])
    fireEvent.click(await screen.findByText("Cancelar suscripción"))
    revisar(await screen.findByRole("dialog", { name: "Cancelar suscripción" }))
  })

  it("lo avisa la cancelación de varios a la vez", async () => {
    render(<SuscripcionesPage />)
    await screen.findAllByText("Taller A")
    fireEvent.click(screen.getAllByRole("checkbox", { name: /Taller A/ })[0])
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }))
    expect(await screen.findByRole("dialog")).toHaveTextContent(/Quedan bloqueados en el momento/)
  })
})
