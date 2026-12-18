// @vitest-environment jsdom
/**
 * /pos?pedido=<id>: el POS arma el carrito con un pedido del catálogo y la venta
 * viaja con el id del pedido.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { PosTerminal } from "@/components/pos/pos-terminal"

const { showErrorMock, showWarningMock } = vi.hoisted(() => ({ showErrorMock: vi.fn(), showWarningMock: vi.fn() }))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "u1", role: "ADMIN" } } }),
}))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, pais: "AR", timezone: "America/Argentina/Buenos_Aires" }),
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ confirm: vi.fn().mockResolvedValue(true), showSuccess: vi.fn(), showError: showErrorMock, showWarning: showWarningMock }),
}))
vi.mock("@/contexts/offline-context", () => ({
  useOffline: () => ({ isOnline: true }),
}))

vi.mock("@/components/pos/pos-product-search", async () => {
  const { forwardRef, useImperativeHandle } = await import("react")
  return {
    PosProductSearch: forwardRef((props: any, ref: any) => {
      useImperativeHandle(ref, () => ({ focusSearch: () => {}, openManual: () => {} }))
      return (
        <div>
          <button
            type="button"
            onClick={() =>
              props.onAddProduct({ id: "p1", codigo: "C1", nombre: "Mouse", stock: 5, precioVenta: 100 })
            }
          >
            mock-add-product
          </button>
          <button type="button" onClick={props.onOpenScanner}>
            mock-open-scanner
          </button>
        </div>
      )
    }),
  }
})
vi.mock("@/components/pos/pos-cart", () => ({
  PosCart: (props: any) => <div data-testid="mock-cart">items:{props.items.length}</div>,
}))
vi.mock("@/components/pos/pos-checkout-dialog", () => ({
  PosCheckoutDialog: (props: any) => (
    <button
      type="button"
      data-testid="mock-checkout"
      data-cotizacion={props.cotizacionId ?? ""}
      onClick={() =>
        props.onComplete({ numeroVenta: 42, total: 1000, clienteNombre: "", items: [] })
      }
    >
      mock-complete-venta
    </button>
  ),
}))
vi.mock("@/components/pos/pos-held-sales", () => ({ PosHeldSales: () => null }))
vi.mock("@/components/pos/pos-ticket-share", () => ({ PosTicketShare: () => null }))
vi.mock("@/components/pos/pos-devolucion-search", () => ({ PosDevolucionSearch: () => null }))
vi.mock("@/components/ventas/devolucion-form", () => ({ DevolucionForm: () => null }))
vi.mock("@/components/inventario/barcode-scanner", () => ({ BarcodeScanner: () => null }))

const CARRITO = {
  pedido: { id: "cot-1", numero: "COT-0063", estado: "ENVIADA" },
  cliente: { id: "cl1", nombre: "Ana", telefono: "3511234567" },
  lineas: [
    { inventarioId: "inv1", codigo: "FUN1", nombre: "Funda roja", cantidad: 2, precioUnitario: 750, stockDisponible: 4, trackeaSeries: false, diasGarantiaDefault: null, moneda: null, precioListaDivisa: null },
    { inventarioId: null, codigo: "", nombre: "Envío", cantidad: 1, precioUnitario: 500, stockDisponible: 1, trackeaSeries: false, diasGarantiaDefault: null, moneda: null, precioListaDivisa: null },
  ],
}

describe("PosTerminal — cobrar un pedido del catálogo", () => {
  let fetchMock: ReturnType<typeof vi.fn>
  let carritoRespuesta: { ok: boolean; body: unknown }

  beforeEach(() => {
    showErrorMock.mockClear()
    showWarningMock.mockClear()
    carritoRespuesta = { ok: true, body: CARRITO }
    fetchMock = vi.fn((url: unknown) => {
      if (String(url).startsWith("/api/catalogo/pedidos/cot-1/carrito")) {
        return Promise.resolve({ ok: carritoRespuesta.ok, json: async () => carritoRespuesta.body })
      }
      return Promise.resolve({ ok: false, json: async () => ({}) })
    })
    vi.stubGlobal("fetch", fetchMock)
    window.history.replaceState(null, "", "/pos?pedido=cot-1")
  })

  it("arma el carrito con el pedido, muestra el aviso y saca el parámetro de la URL", async () => {
    render(<PosTerminal />)
    await waitFor(() => expect(screen.getAllByTestId("mock-cart")[0]).toHaveTextContent("items:2"))
    expect(screen.getByTestId("pos-pedido-en-cobro")).toHaveTextContent("COT-0063")
    expect(screen.getByTestId("pos-pedido-en-cobro")).toHaveTextContent("Ana")
    expect(window.location.search).toBe("")
    expect(screen.getByTestId("mock-checkout").getAttribute("data-cotizacion")).toBe("cot-1")
  })

  it("al completar la venta se suelta el pedido", async () => {
    render(<PosTerminal />)
    await screen.findByTestId("pos-pedido-en-cobro")
    fireEvent.click(screen.getByTestId("mock-checkout"))
    await waitFor(() => expect(screen.queryByTestId("pos-pedido-en-cobro")).toBeNull())
    expect(screen.getByTestId("mock-checkout").getAttribute("data-cotizacion")).toBe("")
  })

  it("Desvincular deja el carrito como venta común", async () => {
    render(<PosTerminal />)
    await screen.findByTestId("pos-pedido-en-cobro")
    fireEvent.click(screen.getByRole("button", { name: /Desvincular/ }))
    expect(screen.queryByTestId("pos-pedido-en-cobro")).toBeNull()
    expect(screen.getAllByTestId("mock-cart")[0]).toHaveTextContent("items:2")
    expect(screen.getByTestId("mock-checkout").getAttribute("data-cotizacion")).toBe("")
  })

  it("si el pedido no se puede cobrar, muestra el motivo y no toca el carrito", async () => {
    carritoRespuesta = { ok: false, body: { error: "Este pedido ya se cobró en la venta #12" } }
    render(<PosTerminal />)
    await waitFor(() => expect(showErrorMock).toHaveBeenCalledWith("Este pedido ya se cobró en la venta #12"))
    expect(screen.getAllByTestId("mock-cart")[0]).toHaveTextContent("items:0")
    expect(screen.queryByTestId("pos-pedido-en-cobro")).toBeNull()
  })
})

describe("PosTerminal — pedido con avisos", () => {
  beforeEach(() => {
    showErrorMock.mockClear()
    showWarningMock.mockClear()
    window.history.replaceState(null, "", "/pos?pedido=cot-1")
  })

  it("un producto sin precio entra al carrito y avisa en amarillo, no como error", async () => {
    const carrito = {
      ...CARRITO,
      lineas: [{ ...CARRITO.lineas[0], nombre: "Módulo iPhone 16", cantidad: 1, precioUnitario: 0 }],
    }
    vi.stubGlobal(
      "fetch",
      vi.fn((url: unknown) =>
        String(url).startsWith("/api/catalogo/pedidos/cot-1/carrito")
          ? Promise.resolve({ ok: true, json: async () => carrito })
          : Promise.resolve({ ok: false, json: async () => ({}) }),
      ),
    )
    render(<PosTerminal />)
    await waitFor(() => expect(showWarningMock).toHaveBeenCalledWith(expect.stringContaining("Módulo iPhone 16: está publicado sin precio")))
    expect(showErrorMock).not.toHaveBeenCalled()
    expect(screen.getAllByTestId("mock-cart")[0]).toHaveTextContent("items:1")
  })
})
