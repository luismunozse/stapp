// @vitest-environment jsdom
/** Superadmin: desactivar en lote, archivar, y restaurar o borrar un taller archivado. */
import { Suspense } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const { toast, push } = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  push: vi.fn(),
}))
vi.mock("sonner", () => ({ toast }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

import { ModalProvider } from "@/contexts/modal-context"
import OrganizacionesPage from "@/app/superadmin/organizaciones/page"
import OrganizacionPage from "@/app/superadmin/organizaciones/[id]/page"

const fila = (id: string, nombre: string) => ({
  id, nombre, slug: id, email: null, telefono: null, activo: true, deleted_at: null,
  created_at: "2026-10-01T10:00:00Z", usersCount: 1, last_activity_at: null, subscription: null,
})
let enLote: unknown
let detalle: Record<string, unknown>
let fetchMock: ReturnType<typeof vi.fn>
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
const pedidos = (parte: string, metodo = "GET") =>
  fetchMock.mock.calls.filter(([url, init]) => String(url).includes(parte) && (init?.method ?? "GET") === metodo)
const cuerpo = (llamada: any[]) => JSON.parse(String(llamada[1].body))

beforeEach(() => {
  vi.clearAllMocks()
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
  enLote = { success: true, archived: 1, fallidas: [], message: "1 organización archivada" }
  detalle = { id: "a", nombre: "Taller A", slug: "taller-a", activo: true, created_at: "2026-10-01T10:00:00Z", deleted_at: null }
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url)
    if (u.includes("bulk-delete")) return ok(enLote)
    if (init?.method) return ok({ success: true })
    if (u.includes("page=2")) return ok({ organizations: [fila("z", "Taller Z")], total: 40 })
    if (/organizations\?/.test(u)) return ok({ organizations: [fila("a", "Taller A"), fila("b", "Taller B")], total: 40 })
    if (/organizations\/a$/.test(u)) return ok({ organization: detalle, users: [], payments: [], usage: null, subscription: null, limitOverrides: null })
    return ok({})
  })
  vi.stubGlobal("fetch", fetchMock)
})

async function lista() {
  render(<OrganizacionesPage />)
  await screen.findAllByText("Taller A")
}
const elegir = (nombre: string) => fireEvent.click(screen.getAllByRole("checkbox", { name: new RegExp(nombre) })[0])

describe("acciones en lote", () => {
  it("desactivar pide el motivo, lo manda y nombra los talleres", async () => {
    await lista()
    elegir("Taller A")
    fireEvent.click(screen.getByRole("button", { name: /Desactivar seleccionados/ }))
    const dialogo = await screen.findByRole("dialog")
    expect(dialogo).toHaveTextContent("Taller A")
    expect(dialogo).not.toHaveTextContent("Taller B")
    const confirmar = within(dialogo).getByRole("button", { name: /^Desactivar/ })
    expect(confirmar).toBeDisabled()
    fireEvent.change(within(dialogo).getByLabelText("Motivo de la suspensión"), { target: { value: " falta de pago " } })
    fireEvent.click(confirmar)
    await waitFor(() => expect(pedidos("bulk-toggle", "POST")).toHaveLength(1))
    expect(cuerpo(pedidos("bulk-toggle", "POST")[0])).toEqual({ ids: ["a"], activo: false, motivo: "falta de pago" })
  })

  it.each([/Desactivar seleccionados/, /Archivar seleccionados/])("%s muestra la dirección de cada taller", async (accion) => {
    await lista()
    elegir("Taller B")
    fireEvent.click(screen.getByRole("button", { name: accion }))
    const dialogo = await screen.findByRole("dialog")
    expect(within(dialogo).getByText("b.stapp.com.ar")).toBeInTheDocument()
    expect(within(dialogo).queryByText("a.stapp.com.ar")).not.toBeInTheDocument()
  })

  it.each([[/Desactivar seleccionados/, "desactivar"], [/Archivar seleccionados/, "archivar"]])("%s escribe bien el singular y el plural", async (accion, verbo) => {
    await lista()
    elegir("Taller A")
    fireEvent.click(screen.getByRole("button", { name: accion }))
    expect(await screen.findByRole("dialog")).toHaveTextContent(new RegExp(`${verbo} 1 organización[.:]`))
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancelar" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    elegir("Taller B")
    fireEvent.click(screen.getByRole("button", { name: accion }))
    expect(await screen.findByRole("dialog")).toHaveTextContent(new RegExp(`${verbo} 2 organizaciones[.:]`))
  })

  it("al cambiar de página, lo elegido en la otra no queda en la acción", async () => {
    await lista()
    elegir("Taller A")
    expect(screen.getByText("1 seleccionados")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /Página siguiente|Siguiente/ }))
    await screen.findAllByText("Taller Z")
    expect(screen.queryByText(/seleccionados$/)).not.toBeInTheDocument()
  })

  it("si alguna no se pudo archivar, avisa cuál en vez de dar todo por hecho", async () => {
    enLote = {
      success: true, archived: 1, fallidas: [{ id: "b", nombre: "Taller B", motivo: "MercadoPago" }],
      message: "1 organización archivada. No se archivó: Taller B (MercadoPago)",
    }
    await lista()
    elegir("Taller A")
    elegir("Taller B")
    fireEvent.click(screen.getByRole("button", { name: /Archivar seleccionados/ }))
    const dialogo = await screen.findByRole("dialog")
    expect(dialogo).toHaveTextContent(/débito automático/)
    fireEvent.click(within(dialogo).getByRole("button", { name: /^Archivar/ }))
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining("Taller B"), expect.anything()))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("archivar un solo taller no habla en plural", async () => {
    await lista()
    const titulo = async () => (await screen.findByRole("dialog")).querySelector("h2")
    elegir("Taller A")
    fireEvent.click(screen.getByRole("button", { name: /Archivar seleccionados/ }))
    expect(await titulo()).toHaveTextContent(/^Archivar 1 organización$/)
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancelar" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    elegir("Taller B")
    fireEvent.click(screen.getByRole("button", { name: /Archivar seleccionados/ }))
    expect(await titulo()).toHaveTextContent(/^Archivar 2 organizaciones$/)
  })

  it("se pueden listar las archivadas", async () => {
    await lista()
    const estados = screen.getAllByRole("combobox")[0]
    fireEvent.keyDown(estados, { key: "ArrowDown" })
    fireEvent.click(await screen.findByRole("option", { name: "Archivadas" }))
    await waitFor(() => expect(pedidos("status=archived")).toHaveLength(1))
    await waitFor(() => expect(screen.queryAllByRole("checkbox")).toHaveLength(0))
  })
})

describe("detalle de un taller archivado", () => {
  const params = Promise.resolve({ id: "a" })
  const abrir = async () => {
    await act(async () => { render(<ModalProvider><Suspense fallback={null}><OrganizacionPage params={params} /></Suspense></ModalProvider>) })
    await screen.findByRole("heading", { name: /Taller A/ })
  }

  it("dice que está archivado y se puede restaurar", async () => {
    detalle = { ...detalle, deleted_at: "2026-12-20T15:00:00Z", deleted_by: "root@stapp.com.ar", archived_reason: "Dejó de pagar" }
    await abrir()
    expect(screen.getByText("Archivada")).toBeInTheDocument()
    expect(screen.queryByText("Activo")).not.toBeInTheDocument()
    expect(screen.getByText(/Dejó de pagar/)).toBeInTheDocument()
    for (const accion of [/Suspender/, /Impersonar/, /^Archivar/, /Cambiar plan/]) {
      expect(screen.queryByRole("button", { name: accion })).not.toBeInTheDocument()
    }
    fireEvent.click(screen.getByRole("button", { name: "Restaurar" }))
    const dialogo = await screen.findByRole("alertdialog").catch(() => screen.getByRole("dialog"))
    expect(dialogo).toHaveTextContent(/débito automático no se reactiva/)
    fireEvent.click(within(dialogo).getByRole("button", { name: "Restaurar" }))
    await waitFor(() => expect(pedidos("/organizations/a/restore", "POST")).toHaveLength(1))
  })

  it("si la baja la pidió el taller, dice cuándo se borra", async () => {
    detalle = { ...detalle, deleted_at: "2026-12-20T15:00:00Z", deletion_requested_at: "2026-12-20T15:00:00Z", archived_reason: "user_requested_deletion" }
    await abrir()
    expect(screen.getByText(/19\/0?1\/2027/)).toBeInTheDocument()
    expect(screen.queryByText(/user_requested_deletion/)).not.toBeInTheDocument()
  })

  it("borrar definitivamente exige escribir la dirección del taller", async () => {
    detalle = { ...detalle, deleted_at: "2026-12-20T15:00:00Z" }
    await abrir()
    fireEvent.click(screen.getByRole("button", { name: /Borrar definitivamente/ }))
    const dialogo = await screen.findByRole("dialog")
    const confirmar = within(dialogo).getByRole("button", { name: /Borrar definitivamente/ })
    expect(confirmar).toBeDisabled()
    fireEvent.change(within(dialogo).getByRole("textbox"), { target: { value: "taller-a" } })
    fireEvent.click(confirmar)
    await waitFor(() => expect(pedidos("/organizations/a?hard=true", "DELETE")).toHaveLength(1))
    expect(cuerpo(pedidos("hard=true", "DELETE")[0])).toEqual({ confirmSlug: "taller-a" })
    await waitFor(() => expect(push).toHaveBeenCalledWith("/superadmin/organizaciones"))
  })

  it("al archivar no dice que no se puede deshacer", async () => {
    await abrir()
    fireEvent.click(screen.getByRole("button", { name: /^Archivar/ }))
    const dialogo = await screen.findByRole("dialog")
    expect(dialogo).not.toHaveTextContent(/no se puede deshacer/)
    expect(dialogo).toHaveTextContent(/débito automático/)
  })
})
