// @vitest-environment jsdom
/** Superadmin: lo que toca a un taller se confirma, y lo que falla se dice. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/superadmin",
}))
import { ModalProvider } from "@/contexts/modal-context"
import { CRON_JOBS } from "@/lib/cron-config"
import { OrgUsersTab } from "@/app/superadmin/organizaciones/[id]/_components/org-users-tab"
import { CronPanel } from "@/app/superadmin/dashboard/_components/cron-panel"
import { ChangelogContent } from "@/app/superadmin/changelog/_components/changelog-content"
import EmailCampaignsPage from "@/app/superadmin/email-campaigns/page"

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
const escrituras = (mock: ReturnType<typeof red>) => mock.mock.calls.filter(([, init]) => init?.method && init.method !== "GET")
const cuerpo = (llamada: any[]) => JSON.parse(String(llamada[1].body))

beforeEach(() => {
  vi.clearAllMocks()
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
})
afterEach(() => vi.unstubAllGlobals())

describe("usuarios de un taller", () => {
  const user = { id: "u1", nombre: "Ana", email: "ana@t.com", rol: "ADMIN", email_verified: true, acceso_bloqueado_at: null, created_at: "2026-10-01T10:00:00Z" } as any
  const montar = () => render(<ModalProvider><OrgUsersTab users={[user]} /></ModalProvider>)
  const elegirTecnico = async () => {
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" })
    fireEvent.click(await screen.findByRole("option", { name: /t[eé]cnico/i }))
    return screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"))
  }

  it("cambiar el rol pide confirmación y cancelar no cambia nada", async () => {
    const mock = red(() => ({ success: true, message: "ok" }))
    montar()
    const dialogo = await elegirTecnico()
    expect(dialogo).toHaveTextContent("Ana")
    expect(escrituras(mock)).toHaveLength(0)
    fireEvent.click(within(dialogo).getByRole("button", { name: "Cancelar" }))
    await waitFor(() => expect(dialogo).not.toBeInTheDocument())
    expect(escrituras(mock)).toHaveLength(0)
  })

  it("al confirmar, manda el rol elegido", async () => {
    const mock = red(() => ({ success: true, message: "ok" }))
    montar()
    fireEvent.click(within(await elegirTecnico()).getByRole("button", { name: /cambiar rol/i }))
    await waitFor(() => expect(escrituras(mock)).toHaveLength(1))
    expect(cuerpo(escrituras(mock)[0])).toEqual({ rol: "TECNICO" })
  })

  it("el correo para cambiar la contraseña no sale con un solo toque", async () => {
    const mock = red(() => ({ success: true, message: "ok" }))
    montar()
    fireEvent.click(screen.getByTitle("Enviar email para restablecer la contraseña"))
    expect(await screen.findByText(/ana@t\.com le llega un enlace/)).toBeInTheDocument()
    expect(escrituras(mock)).toHaveLength(0)
    fireEvent.click(screen.getByRole("button", { name: "Enviar correo" }))
    await waitFor(() => expect(escrituras(mock)).toHaveLength(1))
  })
})

describe("tareas programadas", () => {
  const manuales = CRON_JOBS.filter((job) => !job.soloAutomatica)
  const correrTodas = async () => {
    render(<CronPanel />)
    fireEvent.click(screen.getByRole("button", { name: /Ejecutar todos/ }))
    const dialogo = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"))
    fireEvent.click(within(dialogo).getByRole("button", { name: /Ejecutar todos/ }))
  }

  it("si alguna falla lo dice, con su nombre", async () => {
    red((_url, init) => (cuerpo([null, init]).path === "/api/cron/engagement" ? responde({ error: "timeout" }, 500) : { success: true }))
    await correrTodas()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`1 de ${manuales.length}`)), expect.anything()))
    expect(JSON.stringify(toast.error.mock.calls.at(-1))).toContain("Engagement")
    expect(toast.success).not.toHaveBeenCalledWith(expect.stringMatching(/^(Todos|Todas)/))
  })

  it("si salen todas, lo confirma", async () => {
    const mock = red(() => ({ success: true }))
    await correrTodas()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/^(Todos|Todas)/)))
    expect(escrituras(mock).map((c) => cuerpo(c).path)).toEqual(manuales.map((job) => job.path))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("la que les escribe a clientes pide confirmación; la que solo calcula, no", async () => {
    const mock = red(() => ({ success: true }))
    render(<CronPanel />)
    fireEvent.click(screen.getByTitle("Ejecutar Engagement"))
    await waitFor(() => expect(escrituras(mock)).toHaveLength(1))
    fireEvent.click(screen.getByTitle("Ejecutar Recordatorios"))
    expect(await screen.findByText(/clientes de los talleres/)).toBeInTheDocument()
    expect(escrituras(mock)).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: "Ejecutar" }))
    await waitFor(() => expect(escrituras(mock)).toHaveLength(2))
  })

  it("las que borran datos no tienen botón", () => {
    render(<CronPanel />)
    expect(screen.getByText("Account Deletion Purge")).toBeInTheDocument()
    expect(screen.queryByTitle("Ejecutar Account Deletion Purge")).not.toBeInTheDocument()
  })
})

describe("novedades", () => {
  it("borrar pide confirmación y nombra la novedad", async () => {
    const entrada = { id: "c1", titulo: "Agenda nueva", descripcion: "x", tipo: "NUEVO", importante: false, publicado: true, created_at: "2026-12-01T10:00:00Z", fecha: "2026-12-01T10:00:00Z" }
    const mock = red((_url, init) => (init?.method === "DELETE" ? { success: true } : [entrada]))
    render(<ChangelogContent />)
    fireEvent.click(await screen.findByRole("button", { name: "Eliminar entrada" }))
    const dialogo = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"))
    expect(dialogo).toHaveTextContent("Agenda nueva")
    expect(escrituras(mock)).toHaveLength(0)
    fireEvent.click(within(dialogo).getByRole("button", { name: "Eliminar" }))
    await waitFor(() => expect(escrituras(mock)).toHaveLength(1))
  })
})

describe("campañas de email", () => {
  const segments = [{ id: "inactive_30", nombre: "Inactivos 30+ días", descripcion: "", count: 1, color: "red", orgs: [{ id: "o1", nombre: "Taller", slug: "taller", trialEnd: null }] }]
  async function mandar(respuesta: () => unknown) {
    const mock = red((_url, init) => (init?.method === "POST" ? respuesta() : { segments, campaigns: [] }))
    render(<EmailCampaignsPage />)
    fireEvent.click(await screen.findByText("Inactivos 30+ días"))
    const enviar = async () => {
      fireEvent.click(await screen.findByRole("button", { name: /Enviar campaña|Reintentar/ }))
      fireEvent.click(await screen.findByRole("button", { name: "Enviar emails" }))
    }
    await enviar()
    return { mock, enviar }
  }

  it("después de enviar, el formulario se vacía y queda el resultado", async () => {
    await mandar(() => ({ sent: 1, failed: 0, omitidos: 0, total: 1 }))
    expect(await screen.findByText(/1 enviado/)).toBeInTheDocument()
    expect(screen.queryByLabelText("Asunto")).not.toBeInTheDocument()
  })

  it("si se corta, reintentar usa la misma clave de envío", async () => {
    let intento = 0
    const { mock, enviar } = await mandar(() => (++intento === 1 ? responde({ error: "timeout" }, 504) : { sent: 1, failed: 0, omitidos: 0, total: 1 }))
    await waitFor(() => expect(escrituras(mock)).toHaveLength(1))
    await enviar()
    await waitFor(() => expect(escrituras(mock)).toHaveLength(2))
    const [a, b] = escrituras(mock).map((c) => cuerpo(c).envioId)
    expect(a).toBeTruthy()
    expect(b).toBe(a)
  })
})
