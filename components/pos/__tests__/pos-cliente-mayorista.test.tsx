// @vitest-environment jsdom
/** El descuento del cliente mayorista se completa solo en el POS y se va con el cliente. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "u1", role: "ADMIN" } } }),
}))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, pais: "AR", timezone: "America/Argentina/Buenos_Aires" }),
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ confirm: vi.fn().mockResolvedValue(true), showSuccess: vi.fn(), showError: vi.fn() }),
}))
vi.mock("@/contexts/offline-context", () => ({ useOffline: () => ({ isOnline: true }) }))
vi.mock("@/components/pos/pos-product-search", async () => {
  const { forwardRef, useImperativeHandle } = await import("react")
  return {
    PosProductSearch: forwardRef((props: any, ref: any) => {
      useImperativeHandle(ref, () => ({ focusSearch: () => {}, openManual: () => {} }))
      return (
        <button type="button" onClick={() => props.onAddProduct({ id: "p1", codigo: "C1", nombre: "Mouse", stock: 5, precioVenta: 1000 })}>
          agregar-mouse
        </button>
      )
    }),
  }
})
vi.mock("@/components/pos/pos-checkout-dialog", () => ({
  PosCheckoutDialog: (props: any) => (
    <div
      data-testid="cobro"
      data-descuento={props.descuentoGlobal ? `${props.descuentoGlobal.tipo}:${props.descuentoGlobal.valor}` : ""}
      data-motivo={props.descuentoMotivo ?? ""}
      data-cliente={props.cliente.nombre}
    />
  ),
}))
vi.mock("@/components/pos/pos-held-sales", () => ({ PosHeldSales: () => null }))
vi.mock("@/components/pos/pos-ticket-share", () => ({ PosTicketShare: () => null }))
vi.mock("@/components/pos/pos-devolucion-search", () => ({ PosDevolucionSearch: () => null }))
vi.mock("@/components/ventas/devolucion-form", () => ({ DevolucionForm: () => null }))
vi.mock("@/components/inventario/barcode-scanner", () => ({ BarcodeScanner: () => null }))

import { PosTerminal } from "@/components/pos/pos-terminal"

const CLIENTES = [
  { id: "c1", nombre: "Mayorista Sur", telefono: "111", tipoPrecio: "MAYORISTA", descuentoPct: 15 },
  { id: "c2", nombre: "Mayorista Norte", telefono: "222", tipoPrecio: "MAYORISTA", descuentoPct: 20 },
  { id: "c3", nombre: "Ana", telefono: "333", tipoPrecio: "MINORISTA", descuentoPct: null },
]
const PEDIDO = {
  pedido: { id: "cot-1", numero: "COT-1", estado: "ENVIADA" },
  cliente: null,
  descuentoGlobal: null,
  lineas: [{ inventarioId: null, codigo: "", nombre: "Funda", cantidad: 1, precioUnitario: 500, stockDisponible: 1, trackeaSeries: false, diasGarantiaDefault: null, moneda: null, precioListaDivisa: null }],
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  window.history.replaceState(null, "", "/pos")
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
    const u = String(url)
    if (u.startsWith("/api/clientes?")) return { ok: true, status: 200, json: async () => ({ data: CLIENTES }) }
    if (u.startsWith("/api/catalogo/pedidos/")) return { ok: true, status: 200, json: async () => PEDIDO }
    return { ok: false, status: 404, json: async () => ({}) }
  }))
})
afterEach(() => vi.unstubAllGlobals())

// La pantalla dibuja el carrito dos veces (escritorio y celular): alcanza con el primero.
const primero = (els: HTMLElement[]) => els[0]
const cobro = () => {
  const d = screen.getByTestId("cobro").dataset
  return { descuento: d.descuento, motivo: d.motivo, cliente: d.cliente }
}
const campoDescuento = () => primero(screen.getAllByLabelText("Descuento global")) as HTMLInputElement

async function elegir(nombre: string) {
  if (screen.queryAllByLabelText("Buscar cliente").length === 0) {
    fireEvent.click(primero(screen.getAllByRole("button", { name: /Cliente \(F7\)|Mayorista|Ana/ })))
  }
  fireEvent.change(primero(screen.getAllByLabelText("Buscar cliente")), { target: { value: "a" } })
  // Por el teléfono, que solo está en la lista. Buscar el botón por rol recorre todo el POS:
  // con la máquina cargada, una sola consulta tarda más que el segundo de espera.
  const { telefono } = CLIENTES.find((c) => c.nombre === nombre)!
  fireEvent.click(await screen.findByText(telefono))
  await waitFor(() => expect(cobro().cliente).toBe(nombre))
}
async function abrir() {
  await act(async () => { render(<PosTerminal />) })
  fireEvent.click(primero(screen.getAllByText("agregar-mouse")))
}

describe("POS — cliente mayorista", () => {
  it("al elegirlo completa el descuento global con su % y el motivo", async () => {
    await abrir()
    await elegir("Mayorista Sur")
    expect(cobro()).toMatchObject({ descuento: "PORCENTAJE:15", motivo: "Cliente mayorista" })
    expect(campoDescuento().value).toBe("15")
  })

  it("otro mayorista trae el suyo, y uno común lo quita", async () => {
    await abrir()
    await elegir("Mayorista Sur")
    await elegir("Mayorista Norte")
    expect(cobro().descuento).toBe("PORCENTAJE:20")
    await elegir("Ana")
    expect(cobro()).toMatchObject({ descuento: "", motivo: "" })
    expect(campoDescuento().value).toBe("")
  })

  it("quitar el cliente quita su descuento", async () => {
    await abrir()
    await elegir("Mayorista Sur")
    fireEvent.click(primero(screen.getAllByRole("button", { name: "Quitar cliente" })))
    expect(cobro()).toMatchObject({ descuento: "", motivo: "", cliente: "" })
  })

  it("un descuento cargado a mano no se toca", async () => {
    await abrir()
    fireEvent.change(campoDescuento(), { target: { value: "5" } })
    await elegir("Mayorista Sur")
    expect(cobro()).toMatchObject({ descuento: "PORCENTAJE:5", motivo: "" })
  })

  it("si el cajero cambia el del cliente, pasa a ser suyo; si lo borra, se va el motivo", async () => {
    await abrir()
    await elegir("Mayorista Sur")
    fireEvent.change(campoDescuento(), { target: { value: "10" } })
    expect(cobro().descuento).toBe("PORCENTAJE:10")
    await elegir("Ana")
    expect(cobro().descuento).toBe("PORCENTAJE:10")
    fireEvent.change(campoDescuento(), { target: { value: "" } })
    expect(cobro()).toMatchObject({ descuento: "", motivo: "" })
  })

  it("un pedido del catálogo conserva el total acordado", async () => {
    window.history.replaceState(null, "", "/pos?pedido=cot-1")
    await act(async () => { render(<PosTerminal />) })
    await screen.findByTestId("pos-pedido-en-cobro")
    await elegir("Mayorista Sur")
    expect(cobro().descuento).toBe("")
  })
})
