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

/** El resto de las acciones vive en el menú "⋯" de cada presupuesto. */
const abrirMenu = () => fireEvent.click(screen.getByRole("button", { name: /Más acciones de/ }))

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
    fireEvent.change((await screen.findAllByPlaceholderText(/Descripción del ítem/))[0], { target: { value: "Cambio de aceite" } })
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

describe("CotizacionList: compartir un borrador", () => {
  beforeEach(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true })
    vi.stubGlobal("open", vi.fn())
  })

  it("dice que se envió solo si quedó marcado como enviado", async () => {
    const onOrdenChanged = montar()
    abrirMenu()
    fireEvent.click(screen.getByRole("button", { name: /Enviar y copiar link/ }))
    expect(await screen.findByText(/Presupuesto enviado\. Link copiado/)).toBeInTheDocument()
    expect(onOrdenChanged).toHaveBeenCalledTimes(1)
  })

  it("si no se pudo marcar, copia el link pero avisa que sigue en borrador", async () => {
    guardadoOk = false
    const onOrdenChanged = montar()
    abrirMenu()
    fireEvent.click(screen.getByRole("button", { name: /Enviar y copiar link/ }))
    expect(await screen.findByText("Link copiado al portapapeles")).toBeInTheDocument()
    expect(screen.queryByText(/Presupuesto enviado/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /Aceptar|Entendido|OK/ }))
    expect(await screen.findByText(/sigue en borrador/)).toBeInTheDocument()
    expect(onOrdenChanged).not.toHaveBeenCalled()
  })

  it("por WhatsApp abre el mensaje y también avisa", async () => {
    guardadoOk = false
    montar()
    fireEvent.click(screen.getByRole("button", { name: /WhatsApp/ }))
    expect(await screen.findByText(/sigue en borrador/)).toBeInTheDocument()
    expect(window.open).toHaveBeenCalled()
  })
})
