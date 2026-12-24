/**
 * Lista de órdenes: precio que cierra con la deuda, exportar con los filtros puestos,
 * y selección que solo cuenta lo que se ve.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { SWRConfig } from "swr"
import { OrdenesList } from "@/components/ordenes/ordenes-list"
import { silenceSkeletonNoise } from "./silence-skeleton-noise"

Element.prototype.scrollIntoView = () => {}

const confirm = vi.fn()
const exportar = vi.hoisted(() => ({ filtros: {} as Record<string, string> }))
const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }
const sinParams = new URLSearchParams("")

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => sinParams,
  usePathname: () => "/ordenes",
}))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "ADMIN" } } }) }))
vi.mock("@/contexts/currency-context", () => ({
  useTerminologia: () => (k: string) => k,
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, formatDate: (d: string) => d }),
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ showError: vi.fn(), showSuccess: vi.fn(), confirm }),
}))
vi.mock("@/components/ordenes/orden-form", () => ({ OrdenForm: () => null }))
vi.mock("@/components/export/export-button", () => ({
  ExportButton: ({ filters }: { filters: Record<string, string> }) => {
    exportar.filtros = filters
    return null
  },
}))

const base = {
  numeroOrden: 1,
  estado: "REPARADO",
  dispositivo: "A52",
  tipoDispositivo: "CELULAR",
  fechaIngreso: "2026-10-11",
  esPractica: false,
  totalCobrado: 0,
  descuentoCobro: 0,
  estadoPago: "SIN_COBRAR",
  cliente: { id: "c", nombre: "Ana", telefono: "" },
}
const CON_FINAL = { ...base, id: "o-1", codigoOrden: "CEL082", presupuesto: 35000, costoFinal: 60000, saldoPendiente: 60000 }
const SIN_FINAL = { ...base, id: "o-2", codigoOrden: "CEL083", presupuesto: 12000, costoFinal: null, estadoPago: null, saldoPendiente: 0 }
const OTRA = { ...base, id: "o-3", codigoOrden: "CEL099", dispositivo: "Moto", presupuesto: 5000, costoFinal: null, estadoPago: null, saldoPendiente: 0 }

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.clearAllMocks()
  silenceSkeletonNoise()
  fetchMock = vi.fn(async (url: string) => {
    if (String(url).startsWith("/api/ordenes?")) {
      const data = String(url).includes("cobroPendiente=true") ? [OTRA] : [CON_FINAL, SIN_FINAL]
      return { ok: true, status: 200, json: async () => ({ data, total: data.length }) }
    }
    return { ok: true, status: 200, json: async () => ({}) }
  })
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  vi.restoreAllMocks()
})

const renderList = () =>
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <OrdenesList />
    </SWRConfig>
  )

const fila = async (codigo: string) => {
  const celda = (await screen.findAllByText(codigo)).find((e) => e.closest("tr"))!
  return within(celda.closest("tr")!)
}

const tarjeta = async (codigo: string) =>
  (await screen.findAllByText(codigo)).find((e) => !e.closest("tr"))!.closest(".cursor-pointer")!

describe("OrdenesList: precio", () => {
  it("con precio final muestra ese, que es el que cierra con la deuda, y nombra aparte el presupuesto", async () => {
    renderList()
    const conFinal = await fila("CEL082")
    expect(conFinal.getByText("$60000")).toBeInTheDocument()
    expect(conFinal.getByText("Precio final")).toBeInTheDocument()
    expect(conFinal.getByText("Presupuesto $35000")).toBeInTheDocument()
    expect(conFinal.getByText("Debe $60000")).toBeInTheDocument()

    const sinFinal = await fila("CEL083")
    expect(sinFinal.getByText("$12000")).toBeInTheDocument()
    expect(sinFinal.queryByText("Precio final")).not.toBeInTheDocument()
  })

  it("la tarjeta del celular dice lo mismo", async () => {
    renderList()
    expect(await tarjeta("CEL082")).toHaveTextContent("Precio final $60000")
    expect(await tarjeta("CEL083")).toHaveTextContent("Presupuesto $12000")
  })
})

describe("OrdenesList: exportar", () => {
  it("manda el filtro rápido que está puesto", async () => {
    renderList()
    await fila("CEL082")
    fireEvent.click(screen.getByRole("button", { name: "Pendientes de cobro" }))
    await fila("CEL099")
    expect(exportar.filtros).toEqual({ cobroPendiente: "true" })
  })

  it("manda la búsqueda", async () => {
    renderList()
    await fila("CEL082")
    fireEvent.change(screen.getByRole("textbox", { name: "Buscar órdenes" }), { target: { value: "moto" } })
    await waitFor(() => expect(exportar.filtros).toEqual({ search: "moto" }))
  })
})

describe("OrdenesList: selección", () => {
  const marcar = async (codigo: string) =>
    fireEvent.click((await fila(codigo)).getByRole("checkbox", { name: `Seleccionar ${codigo}` }))
  const puts = () =>
    fetchMock.mock.calls.filter(([, i]) => (i as RequestInit | undefined)?.method === "PUT").map(([u]) => u)

  it("al filtrar, lo que dejó de verse no queda seleccionado", async () => {
    renderList()
    await marcar("CEL082")
    await marcar("CEL083")
    expect(screen.getByRole("button", { name: /2 seleccionadas/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Pendientes de cobro" }))
    await fila("CEL099")
    expect(screen.queryByRole("button", { name: /seleccionada/ })).not.toBeInTheDocument()
  })

  it("elegir otra después del filtro cambia solo la que se ve", async () => {
    confirm.mockResolvedValue(true)
    renderList()
    await marcar("CEL082")
    fireEvent.click(screen.getByRole("button", { name: "Pendientes de cobro" }))
    await marcar("CEL099")
    expect(screen.getByRole("button", { name: /1 seleccionada/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("combobox", { name: "Cambiar el estado de las seleccionadas" }))
    fireEvent.click(await screen.findByRole("option", { name: "En reparación" }))
    await waitFor(() => expect(puts()).toEqual(["/api/ordenes/o-3"]))
  })

  it("cancelar varias: ningún botón dice \"Cancelar\" a secas", async () => {
    confirm.mockResolvedValue(false)
    renderList()
    await marcar("CEL082")
    await marcar("CEL083")
    expect(screen.queryByRole("button", { name: "Cancelar" })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("combobox", { name: "Cambiar el estado de las seleccionadas" }))
    fireEvent.click(await screen.findByRole("option", { name: "Cancelado" }))
    await waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(confirm.mock.calls[0][0]).toMatchObject({
      title: "Cancelar 2 órdenes",
      confirmText: "Sí, cancelar 2 órdenes",
      cancelText: "Volver",
    })
    expect(puts()).toEqual([])
    fireEvent.click(screen.getByRole("button", { name: "Quitar selección" }))
    expect(screen.queryByRole("button", { name: /seleccionada/ })).not.toBeInTheDocument()
  })
})
