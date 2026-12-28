/** Un presupuesto nuevo para un cliente mayorista arranca con su descuento global. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, pais: "AR", timezone: "America/Argentina/Buenos_Aires" }),
  useTerminologia: () => (k: string) => k,
}))
vi.mock("@/components/vehiculos/vehiculo-selector", () => ({ VehiculoSelector: () => null }))
vi.mock("@/components/cotizaciones/checklist-picker", () => ({ ChecklistPicker: () => null }))
vi.mock("@/components/clientes/cliente-form", () => ({ ClienteForm: () => null }))

import { CotizacionForm } from "@/components/cotizaciones/cotizacion-form"

const SUR = { id: "c1", nombre: "Mayorista Sur", tipoPrecio: "MAYORISTA", descuentoPct: 12.5 }
const ANA = { id: "c2", nombre: "Ana", tipoPrecio: "MINORISTA", descuentoPct: null }

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const body = url.startsWith("/api/clientes?") ? { data: [SUR, ANA] } : url === "/api/clientes/c1" ? SUR : {}
    return { ok: true, status: 200, json: async () => body } as Response
  }))
})
afterEach(() => vi.unstubAllGlobals())

const abrir = (props: Record<string, unknown> = {}) =>
  render(
    <ModalProvider>
      <CotizacionForm onClose={vi.fn()} onSuccess={vi.fn()} {...props} />
    </ModalProvider>
  )
const descuento = () => (screen.getByLabelText("Descuento global") as HTMLInputElement).value
const AVISO = /Es el de este cliente mayorista/

async function elegir(nombre: string) {
  fireEvent.change(screen.getByPlaceholderText("Buscar cliente por nombre..."), { target: { value: nombre.slice(0, 3) } })
  fireEvent.click(await screen.findByText(nombre))
}

describe("presupuesto nuevo — cliente mayorista", () => {
  it("al elegirlo completa el descuento; con un cliente común se quita", async () => {
    abrir()
    await elegir("Mayorista Sur")
    expect(descuento()).toBe("12.5")
    expect(screen.getByText(AVISO)).toBeInTheDocument()
    await elegir("Ana")
    expect(descuento()).toBe("")
    expect(screen.queryByText(AVISO)).not.toBeInTheDocument()
  })

  it("el cargado a mano no se toca", async () => {
    abrir()
    fireEvent.change(screen.getByLabelText("Descuento global"), { target: { value: "5" } })
    await elegir("Mayorista Sur")
    expect(descuento()).toBe("5")
  })

  it("con el cliente ya elegido desde un enlace también", async () => {
    abrir({ initialClienteId: "c1" })
    await waitFor(() => expect(descuento()).toBe("12.5"))
  })

  it("desde la orden usa el cliente de la orden", () => {
    abrir({ ordenId: "o1", clienteDeLaOrden: SUR })
    expect(descuento()).toBe("12.5")
  })

  it("armado con los repuestos de la orden no: ya entraron con el descuento", () => {
    abrir({
      ordenId: "o1", clienteDeLaOrden: SUR,
      initialData: { id: "", items: [{ descripcion: "Pantalla", cantidad: 1, precioUnitario: 850, repuestoOrdenId: "r1" }] },
    })
    expect(descuento()).toBe("")
  })

  it("al editar uno existente no agrega nada", () => {
    abrir({
      ordenId: "o1", clienteDeLaOrden: SUR,
      initialData: { id: "cot-1", items: [{ descripcion: "Pantalla", cantidad: 1, precioUnitario: 1000 }] },
    })
    expect(descuento()).toBe("")
  })
})
