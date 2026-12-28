/** Servicios y repuestos entran a la orden de un cliente mayorista con su descuento, a la vista. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, rubro: "CELULARES", pais: "AR" }),
  useTerminologia: () => (k: string) => k,
}))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ confirm: vi.fn(), alert: vi.fn() }) }))
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: any) => (
    <select value={value ?? ""} onChange={(e) => onValueChange(e.target.value)}>
      <option value="" />
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: any) => <>{children}</>,
  SelectItem: ({ value, children }: any) => <option value={value}>{children}</option>,
}))
vi.mock("@/components/ordenes/inventario-search-combobox", async (original) => ({
  ...(await original<typeof import("@/components/ordenes/inventario-search-combobox")>()),
  InventarioSearchCombobox: ({ onChange }: any) => (
    <button type="button" onClick={() => onChange({ id: "inv-1", codigo: "P1", nombre: "Pantalla", stock: 5, stockReservado: 0, precioCompra: 600, precioVenta: 1000, moneda: null })}>
      elegir-pantalla
    </button>
  ),
}))

import { OrdenServiciosTab } from "@/components/ordenes/orden-servicios-tab"
import { OrdenRepuestosTab } from "@/components/ordenes/orden-repuestos-tab"
import { SugerenciaMayorista } from "@/components/ordenes/precio-mayorista"

const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
  ok: true, status: 200,
  json: async () => ({ servicios: [{ id: "s1", nombre: "Limpieza", precio: 2000, moneda: null, variantes: null }] }),
}) as Response)
beforeEach(() => { fetchMock.mockClear(); vi.stubGlobal("fetch", fetchMock) })
afterEach(() => vi.unstubAllGlobals())

const enviado = async () => {
  await waitFor(() => expect(fetchMock.mock.calls.some(([, i]) => i?.method === "POST")).toBe(true))
  return JSON.parse(String(fetchMock.mock.calls.find(([, i]) => i?.method === "POST")![1]!.body))
}

describe("servicio del catálogo", () => {
  const abrir = async (pct: number) => {
    render(<OrdenServiciosTab ordenId="o1" servicios={[]} costoFinal={null} presupuesto={null} estado="EN_REPARACION" totalCobrado={0} onServiciosChanged={vi.fn()} descuentoClientePct={pct} />)
    fireEvent.click(screen.getByRole("button", { name: /Agregar/ }))
    await screen.findByText("Limpieza")
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "s1" } })
  }

  it("arranca con el descuento, dice el precio de lista y manda el rebajado", async () => {
    await abrir(15)
    expect(screen.getByLabelText("Precio")).toHaveValue("1.700")
    expect(screen.getByText(/Con el 15% de este cliente mayorista. Precio de lista: \$2000/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /^Agregar/ }))
    expect((await enviado()).precioUnitario).toBe(1700)
  })

  it("si se cambia a mano, manda lo escrito y saca la explicación", async () => {
    await abrir(15)
    fireEvent.change(screen.getByLabelText("Precio"), { target: { value: "1.900" } })
    expect(screen.queryByText(/cliente mayorista/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /^Agregar/ }))
    expect((await enviado()).precioUnitario).toBe(1900)
  })

  it("un cliente común ve el precio de lista", async () => {
    await abrir(0)
    expect(screen.getByLabelText("Precio")).toHaveValue("2.000")
    expect(screen.queryByText(/cliente mayorista/)).not.toBeInTheDocument()
  })
})

describe("repuesto del inventario", () => {
  const abrir = (pct: number, admin = true) => {
    render(<OrdenRepuestosTab ordenId="o1" repuestos={[]} onRepuestosChanged={vi.fn()} mostrarCostos={admin} puedeCambiarPrecio={admin} descuentoClientePct={pct} />)
    fireEvent.click(screen.getByRole("button", { name: "Agregar" }))
    fireEvent.click(screen.getByText("elegir-pantalla"))
  }
  const agregar = () => fireEvent.click(screen.getByRole("button", { name: "Agregar" }))

  it.each([true, false])("muestra el precio rebajado y deja que lo ponga el servidor (admin: %s)", async (admin) => {
    abrir(15, admin)
    expect(screen.getByLabelText("Precio de venta")).toHaveValue("850")
    expect(screen.getByText(/Precio de lista: \$1000/)).toBeInTheDocument()
    agregar()
    expect(await enviado()).not.toHaveProperty("precioVentaUnitario")
  })

  it("volver al precio de lista a mano se manda como precio propio", async () => {
    abrir(15)
    fireEvent.change(screen.getByLabelText("Precio de venta"), { target: { value: "1.000" } })
    agregar()
    expect((await enviado()).precioVentaUnitario).toBe(1000)
  })
})

describe("presupuesto escrito a mano", () => {
  it("ofrece el precio con descuento y, una vez usado, no lo vuelve a ofrecer", () => {
    const onUsar = vi.fn()
    const { rerender } = render(<SugerenciaMayorista pct={15} monto={100000} aplicado={null} onUsar={onUsar} />)
    fireEvent.click(screen.getByRole("button", { name: "Usar $85000 como presupuesto" }))
    expect(onUsar).toHaveBeenCalledWith({ monto: 85000, pct: 15 })
    rerender(<SugerenciaMayorista pct={15} monto={85000} aplicado={{ monto: 85000, pct: 15 }} onUsar={onUsar} />)
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
    expect(screen.getByText(/Ya tiene el 15%/)).toBeInTheDocument()
  })

  it("no aparece sin monto ni con un cliente común", () => {
    const { container, rerender } = render(<SugerenciaMayorista pct={15} monto={undefined} aplicado={null} onUsar={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<SugerenciaMayorista pct={0} monto={5000} aplicado={null} onUsar={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })
})
