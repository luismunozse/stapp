// @vitest-environment jsdom
/** Superadmin: la plata y las suscripciones se muestran como son. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
import PagosPage from "@/app/superadmin/pagos/page"
import SuscripcionesPage from "@/app/superadmin/suscripciones/page"
import { ReconcileMpCard } from "@/app/superadmin/pagos/_components/reconcile-mp-card"
import { WebhookEventsCard } from "@/app/superadmin/pagos/_components/webhook-events-card"

const sub = (id: string, nombre: string) => ({
  id: `s-${id}`, status: "ACTIVE", payment_provider: "CREEM", billing_period: "MONTHLY", trial_end: null,
  current_period_end: "2099-01-01T00:00:00Z", cancel_at_period_end: false, created_at: "2026-10-01T10:00:00Z",
  plans: { id: "p", nombre: "Profesional", slug: "profesional", tipo: "PREMIUM" }, organization: { id, nombre, slug: id },
})
const responde = (body: unknown, status = 200) =>
  Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) } as Response)
function red(rutas: (url: string, init?: RequestInit) => unknown) {
  const mock = vi.fn((url: string, init?: RequestInit) => {
    const r = rutas(String(url), init) as any
    return r instanceof Promise ? r : responde(r)
  })
  vi.stubGlobal("fetch", mock)
  return mock
}
const abrir = (el: HTMLElement) => fireEvent.keyDown(el, { key: "ArrowDown" })
const counts = { active: 2, trialing: 0, expiredTrials: 0, past_due: 0, canceled: 0 }

beforeEach(() => {
  vi.clearAllMocks()
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
})
afterEach(() => vi.unstubAllGlobals())

describe("Pagos", () => {
  const pagos = { payments: [], total: 0, totalAmountByCurrency: [], stats: { mrrPorMoneda: [{ moneda: "ARS", total: 1500 }] } }

  it("lo cobrado en el mes no se llama MRR", async () => {
    red((url) => (url.includes("/payments?") ? pagos : { events: [], total: 0 }))
    render(<PagosPage />)
    expect(await screen.findByText("Cobrado este mes")).toBeInTheDocument()
    expect(screen.queryByText("MRR")).not.toBeInTheDocument()
  })

  it("se puede filtrar por Creem", async () => {
    red((url) => (url.includes("/payments?") ? pagos : { events: [], total: 0 }))
    render(<PagosPage />)
    const combo = (await screen.findAllByRole("combobox")).find((c) => /proveedores/.test(c.textContent || ""))!
    abrir(combo)
    expect(await screen.findByRole("option", { name: /Creem/ })).toBeInTheDocument()
  })

  it("los webhooks también se filtran por Creem", async () => {
    red(() => ({ events: [], total: 0, totalAll: 3 }))
    render(<WebhookEventsCard />)
    const mostrar = screen.queryByRole("button", { name: /mostrar|ver/i })
    if (mostrar && screen.queryAllByRole("combobox").length === 0) fireEvent.click(mostrar)
    abrir((await screen.findAllByRole("combobox"))[0])
    expect(await screen.findByRole("option", { name: /Creem/ })).toBeInTheDocument()
  })

  it("un pago en conflicto enlaza a la ficha del taller por id", async () => {
    red(() => responde({ error: "manual_renewal_recent", message: "Hay una renovación manual", recentManual: null, organizationId: "org-1", organizationSlug: "taller" }, 409))
    render(<ReconcileMpCard />)
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "123" } })
    fireEvent.click(screen.getByRole("button", { name: /reconciliar/i }))
    expect(await screen.findByRole("link", { name: /Ver organización/ })).toHaveAttribute("href", "/superadmin/organizaciones/org-1")
  })
})

describe("Suscripciones", () => {
  const lista = { subscriptions: [sub("a", "Taller A"), sub("b", "Taller B")], total: 2, counts }
  const lote = (respuesta: unknown) =>
    red((url, init) => (url.includes("/bulk") && init?.method === "POST" ? respuesta : lista))
  async function cancelarLosDos() {
    render(<SuscripcionesPage />)
    await screen.findAllByText("Taller A")
    screen.getAllByRole("checkbox").slice(0, 2).forEach((c) => fireEvent.click(c))
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }))
    const dialogo = await screen.findByRole("dialog")
    return { dialogo, ejecutar: () => fireEvent.click(within(dialogo).getByRole("button", { name: /Ejecutar/ })) }
  }

  it("los talleres con el pago vencido tienen su tarjeta y suman al total", async () => {
    const vencida = { ...sub("c", "Taller C"), status: "PAST_DUE" }
    red(() => ({ subscriptions: [vencida], total: 398, counts: { active: 360, trialing: 24, expiredTrials: 6, canceled: 0, past_due: 8 } }))
    render(<SuscripcionesPage />)
    await screen.findAllByText("Taller C")
    const tarjeta = (titulo: string) => screen.getAllByText(titulo).find((e) => e.tagName === "P")?.parentElement
    expect(tarjeta("Pago vencido")).toHaveTextContent("8")
    expect(tarjeta("Total")).toHaveTextContent("398")
    // La fila y el filtro lo llaman igual que la tarjeta.
    expect(screen.queryByText("Pago pendiente")).not.toBeInTheDocument()
    abrir(screen.getAllByRole("combobox").find((c) => /estados/.test(c.textContent || ""))!)
    expect(await screen.findByRole("option", { name: "Pago vencido" })).toBeInTheDocument()
  })

  it("Creem se lee como Creem", async () => {
    red(() => lista)
    render(<SuscripcionesPage />)
    expect((await screen.findAllByText(/^Creem/)).length).toBeGreaterThan(0)
  })

  it("el diálogo en lote nombra a los talleres", async () => {
    lote({})
    const { dialogo } = await cancelarLosDos()
    expect(within(dialogo).getByText("Taller A")).toBeInTheDocument()
    expect(within(dialogo).getByText("Taller B")).toBeInTheDocument()
  })

  it("dos talleres con el mismo nombre se distinguen por la dirección", async () => {
    red(() => ({ ...lista, subscriptions: [sub("gurutech", "GuruTech"), sub("guru-tech", "GuruTech")] }))
    render(<SuscripcionesPage />)
    await screen.findAllByText("GuruTech")
    fireEvent.click(screen.getAllByRole("checkbox")[1])
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }))
    const dialogo = await screen.findByRole("dialog")
    expect(within(dialogo).getByText("guru-tech.stapp.com.ar")).toBeInTheDocument()
    expect(within(dialogo).queryByText("gurutech.stapp.com.ar")).not.toBeInTheDocument()
  })

  it("si alguna falla avisa cuál y no festeja", async () => {
    lote({ success: true, message: "1 operaciones exitosas, 1 errores", successCount: 1, errorCount: 1, skippedCount: 0, fallidas: ["b"] })
    const { ejecutar } = await cancelarLosDos()
    ejecutar()
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1))
    expect(JSON.stringify(toast.warning.mock.calls[0])).toContain("Taller B")
    expect(JSON.stringify(toast.warning.mock.calls[0])).not.toContain("Taller A")
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("si fallan todas es un error", async () => {
    lote({ success: true, message: "0 operaciones exitosas, 2 errores", successCount: 0, errorCount: 2, skippedCount: 0, fallidas: ["a", "b"] })
    const { ejecutar } = await cancelarLosDos()
    ejecutar()
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("un taller elegido que ya no se ve no entra en la acción", async () => {
    red((url) => (url.includes("search=") ? { ...lista, subscriptions: [sub("c", "Taller C")] } : lista))
    render(<SuscripcionesPage />)
    await screen.findAllByText("Taller A")
    fireEvent.click(screen.getAllByRole("checkbox")[0])
    expect(await screen.findByText(/1 seleccionada/)).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText("Buscar organización..."), { target: { value: "Taller C" } })
    await screen.findAllByText("Taller C")
    await waitFor(() => expect(screen.queryByText(/seleccionada/)).not.toBeInTheDocument())
  })
})
