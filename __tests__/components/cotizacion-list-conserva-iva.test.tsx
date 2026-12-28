// Editar un presupuesto desde el detalle de la orden abría el formulario sin el
// IVA, el descuento global ni los términos. El formulario manda siempre los dos
// primeros, así que al guardar cualquier otro cambio quedaban en 0 y bajaba (o
// subía) el total del presupuesto y el de la orden.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"
import { CotizacionList } from "@/components/cotizaciones/cotizacion-list"

const presupuesto = {
  id: "cot-1",
  numeroCotizacion: "COT-0001",
  estado: "BORRADOR",
  fechaVencimiento: "2027-01-10",
  notas: "Con repuesto original",
  terminos: "Válido por 15 días",
  subtotal: 1000,
  iva: 189,
  total: 1089,
  ivaPorcentaje: 21,
  descuentoGlobalTipo: "fijo",
  descuentoGlobalValor: 100,
  publicToken: "tok-1",
  clienteNombre: "Cliente",
  items: [{ id: "i1", descripcion: "Mano de obra", cantidad: 1, precioUnitario: 1000, subtotal: 1000 }],
}

const lista = { value: [presupuesto] }

vi.mock("swr", () => ({
  default: () => ({ data: lista.value, isLoading: false, mutate: vi.fn() }),
  useSWRConfig: () => ({ mutate: vi.fn() }),
}))
vi.mock("@/hooks/use-subscription", () => ({ useHasFeature: () => ({ hasFeature: true, loading: false }) }))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, formatDate: (d: string) => String(d), pais: "AR", timezone: "America/Argentina/Buenos_Aires" }),
  useTerminologia: () => (key: string) => key,
}))

const fetchMock = vi.fn()

beforeEach(() => {
  lista.value = [presupuesto]
  fetchMock.mockReset()
  fetchMock.mockImplementation(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve([]) }))
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe("CotizacionList: editar desde la orden", () => {
  it("guardar sin tocar nada conserva el IVA, el descuento global y los términos", async () => {
    render(
      <ModalProvider>
        <CotizacionList ordenId="orden-1" />
      </ModalProvider>
    )
    fireEvent.click(screen.getByRole("button", { name: /Editar/ }))
    fireEvent.click(await screen.findByRole("button", { name: /Guardar|Actualizar/ }))

    const put = () => fetchMock.mock.calls.find(([, init]) => init?.method === "PUT")
    await waitFor(() => expect(put()).toBeTruthy())
    expect(put()![0]).toBe("/api/cotizaciones/cot-1")
    expect(JSON.parse(put()![1].body)).toMatchObject({
      ivaPorcentaje: 21,
      descuentoGlobalTipo: "fijo",
      descuentoGlobalValor: 100,
      terminos: "Válido por 15 días",
    })
  })

  it("pasar de editar uno a editar otro no guarda los ítems del primero en el segundo", async () => {
    lista.value = [
      presupuesto,
      { ...presupuesto, id: "cot-2", numeroCotizacion: "COT-0002", items: [{ id: "i2", descripcion: "Batería", cantidad: 1, precioUnitario: 500, subtotal: 500 }] },
    ]
    render(
      <ModalProvider>
        <CotizacionList ordenId="orden-1" />
      </ModalProvider>
    )
    fireEvent.click(screen.getAllByRole("button", { name: /Editar/ })[0])
    await screen.findByRole("button", { name: /Actualizar/ })
    fireEvent.click(screen.getAllByRole("button", { name: /Editar/ })[1])
    fireEvent.click(screen.getByRole("button", { name: /Actualizar/ }))

    const put = () => fetchMock.mock.calls.find(([, init]) => init?.method === "PUT")
    await waitFor(() => expect(put()).toBeTruthy())
    expect(put()![0]).toBe("/api/cotizaciones/cot-2")
    expect(JSON.parse(put()![1].body).items).toEqual([expect.objectContaining({ id: "i2", descripcion: "Batería" })])
  })
})
