// Crear o editar un presupuesto cambia el monto de la orden en el servidor, pero la
// lista no se lo avisaba al detalle: el panel de cobro seguía ofreciendo el monto
// anterior hasta el siguiente refresco automático.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"
import { CotizacionList } from "@/components/cotizaciones/cotizacion-list"

const presupuesto = {
  id: "cot-1",
  numeroCotizacion: "COT-0001",
  estado: "BORRADOR",
  fechaVencimiento: "2027-01-10",
  subtotal: 1000,
  iva: 0,
  total: 1000,
  publicToken: "tok-1",
  clienteNombre: "Cliente",
  items: [{ id: "i1", descripcion: "Mano de obra", cantidad: 1, precioUnitario: 1000, subtotal: 1000 }],
}

vi.mock("swr", () => ({
  default: () => ({ data: [presupuesto], isLoading: false, mutate: vi.fn() }),
  useSWRConfig: () => ({ mutate: vi.fn() }),
}))
vi.mock("@/hooks/use-subscription", () => ({ useHasFeature: () => ({ hasFeature: true, loading: false }) }))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, formatDate: (d: string) => String(d), pais: "AR", timezone: "America/Argentina/Buenos_Aires" }),
  useTerminologia: () => (key: string) => key,
}))

const fetchMock = vi.fn()
let guardadoOk = true

const guardado = (metodo: string) => fetchMock.mock.calls.find(([, init]) => init?.method === metodo)

beforeEach(() => {
  guardadoOk = true
  fetchMock.mockReset()
  fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
    const escribe = init?.method === "PUT" || init?.method === "POST"
    const ok = escribe ? guardadoOk : true
    return Promise.resolve({
      ok,
      status: ok ? 200 : 500,
      json: () => Promise.resolve(escribe ? (ok ? { id: "cot-1" } : { error: "No se pudo guardar" }) : []),
    })
  })
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

function montar() {
  const onOrdenChanged = vi.fn()
  render(
    <ModalProvider>
      <CotizacionList ordenId="orden-1" onOrdenChanged={onOrdenChanged} />
    </ModalProvider>
  )
  return onOrdenChanged
}

describe("CotizacionList: avisa a la orden que cambió el monto", () => {
  it("al guardar la edición de un presupuesto", async () => {
    const onOrdenChanged = montar()
    fireEvent.click(screen.getByRole("button", { name: /Editar/ }))
    fireEvent.click(await screen.findByRole("button", { name: /Actualizar/ }))

    await waitFor(() => expect(guardado("PUT")).toBeTruthy())
    await waitFor(() => expect(onOrdenChanged).toHaveBeenCalledTimes(1))
  })

  it("al crear un presupuesto", async () => {
    const onOrdenChanged = montar()
    fireEvent.click(screen.getByRole("button", { name: /Nuevo presupuesto/ }))
    fireEvent.change((await screen.findAllByPlaceholderText(/Descripción del item/))[0], { target: { value: "Cambio de aceite" } })
    fireEvent.change(screen.getAllByPlaceholderText("Precio")[0], { target: { value: "500" } })
    fireEvent.click(screen.getByRole("button", { name: /Crear presupuesto/ }))

    await waitFor(() => expect(guardado("POST")).toBeTruthy())
    await waitFor(() => expect(onOrdenChanged).toHaveBeenCalledTimes(1))
  })

  it("no avisa si el guardado falla", async () => {
    guardadoOk = false
    const onOrdenChanged = montar()
    fireEvent.click(screen.getByRole("button", { name: /Editar/ }))
    fireEvent.click(await screen.findByRole("button", { name: /Actualizar/ }))

    await waitFor(() => expect(guardado("PUT")).toBeTruthy())
    await screen.findAllByText(/No se pudo guardar/)
    expect(onOrdenChanged).not.toHaveBeenCalled()
  })
})
