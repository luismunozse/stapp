import { describe, it, expect, vi } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { AjustePreciosInventarioDialog, type ItemAjustable } from "@/components/inventario/ajuste-precios-inventario-dialog"
import { AjustePreciosProveedor } from "@/components/proveedores/ajuste-precios-proveedor"

const confirmMock = vi.hoisted(() => vi.fn())
const swrData = vi.hoisted(() => ({ items: [] as unknown[] }))

vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ confirm: confirmMock, showError: vi.fn(), showSuccess: vi.fn() }),
}))
vi.mock("@/components/export/export-button", () => ({ ExportButton: () => null }))
vi.mock("@/hooks/use-moneda", () => ({
  useMoneda: () => ({ config: { monedaLocal: "ARS", monedaExtranjera: "USD", habilitada: true, redondeoConversion: 0 }, tipoCambio: null }),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({
    formatPrice: (n: number) => `ARS ${n.toLocaleString("es-AR", { maximumFractionDigits: 2 })}`,
    timezone: "America/Argentina/Buenos_Aires",
  }),
}))
vi.mock("swr", () => ({
  default: (key: string) =>
    key.startsWith("/api/inventario")
      ? { data: { data: swrData.items }, isLoading: false }
      : { data: { id: "p1", nombre: "Proveedor X" }, isLoading: false },
}))

describe("ajuste masivo de inventario con monedas mezcladas", () => {
  function item(id: string, moneda: "USD" | null, precioVenta: number): ItemAjustable {
    return { id, nombre: id, codigo: null, precioVenta, precioCompra: null, moneda }
  }

  async function abrir(items: ItemAjustable[]) {
    render(
      <AjustePreciosInventarioDialog
        open
        onOpenChange={vi.fn()}
        alcance="los ítems seleccionados"
        cargar={() => Promise.resolve(items)}
        onAplicado={vi.fn()}
      />
    )
    await screen.findByLabelText("Porcentaje")
  }

  it("dice cuántos ítems hay en cada moneda cuando hay mezcla", async () => {
    await abrir([item("a", null, 100), item("b", null, 100), item("c", null, 100), item("d", "USD", 10), item("e", "USD", 10)])
    expect(screen.getByText(/3 en ARS y 2 en USD: el porcentaje se aplica en la moneda de cada uno/)).toBeInTheDocument()
  })

  it("muestra la vista previa redondeada, avisa ventas bajo costo y manda el ajuste", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ actualizados: 1, sinCambios: 0 }) })
    vi.stubGlobal("fetch", fetchMock)
    const items: ItemAjustable[] = [
      { id: "a", nombre: "Modulo", codigo: null, precioVenta: 71000, precioCompra: 70000, moneda: null },
    ]
    await abrir(items)
    fireEvent.change(screen.getByLabelText("Porcentaje"), { target: { value: "-5" } })
    expect(await screen.findByText("Cambian 1 precio")).toBeInTheDocument()
    expect(screen.getByText(/1 ítem quedaría con el precio de venta por debajo del costo/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Aplicar a 1 ítem" }))
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(fetchMock.mock.calls[0][0]).toBe("/api/inventario/ajuste-precios")
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ ids: ["a"], campo: "precioVenta", porcentaje: -5, redondeo: 0 })
    vi.unstubAllGlobals()
  })

  it("no dice nada cuando todos están en la misma moneda", async () => {
    await abrir([item("d", "USD", 10), item("e", "USD", 10)])
    expect(screen.queryByText(/en la moneda de cada uno/)).toBeNull()
  })
})

describe("ajuste por proveedor con monedas mezcladas", () => {
  it("redondea a 10 solo el ítem local; el de divisa queda en centavos", () => {
    swrData.items = [
      { id: "a", codigo: "L1", nombre: "Local", stock: 1, precioCompra: null, precioVenta: 4700, moneda: null },
      { id: "b", codigo: "D1", nombre: "Divisa", stock: 1, precioCompra: null, precioVenta: 47, moneda: "USD" },
    ]
    render(<AjustePreciosProveedor proveedorId="p1" />)
    fireEvent.change(screen.getByLabelText("% ajuste venta"), { target: { value: "5" } })
    fireEvent.click(screen.getByRole("combobox"))
    fireEvent.click(screen.getByRole("option", { name: "Múltiplos de 10" }))

    expect(screen.getByPlaceholderText("4940")).toBeInTheDocument()
    expect(screen.getByPlaceholderText("49.35")).toBeInTheDocument()
    expect(screen.getByText("US$ 47")).toBeInTheDocument()
  })
})
