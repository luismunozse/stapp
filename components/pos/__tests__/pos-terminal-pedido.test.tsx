// @vitest-environment jsdom
/**
 * /pos?pedido=<id>: el POS arma el carrito con un pedido del catálogo y la venta
 * viaja con el id del pedido.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { PosTerminal } from "@/components/pos/pos-terminal"

const { showErrorMock } = vi.hoisted(() => ({ showErrorMock: vi.fn() }))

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
  useModal: () => ({ confirm: vi.fn().mockResolvedValue(true), showSuccess: vi.fn(), showError: showErrorMock }),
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
  PosCart: (props: any) => (
    <div>
      <div data-testid="mock-cart">items:{props.items.length}</div>
      <button type="button" data-testid="mock-hold" onClick={props.onHoldSale} />
      <button type="button" data-testid="mock-quitar" onClick={() => props.onRemoveItem(props.items[0].lineId)} />
      <button type="button" data-testid="mock-menos" onClick={() => props.onUpdateQuantity(props.items[0].lineId, -1)} />
    </div>
  ),
}))
vi.mock("@/components/pos/pos-checkout-dialog", () => ({
  PosCheckoutDialog: (props: any) => (
    <button
      type="button"
      data-testid="mock-checkout"
      data-cotizacion={props.cotizacionId ?? ""}
      data-descuento={props.descuentoGlobal ? `${props.descuentoGlobal.tipo}:${props.descuentoGlobal.valor}` : ""}
      data-motivo={props.descuentoMotivo ?? ""}
      onClick={() =>
        props.onComplete({ numeroVenta: 42, total: 1000, clienteNombre: "", items: [] })
      }
    >
      mock-complete-venta
    </button>
  ),
}))
vi.mock("@/components/pos/pos-held-sales", () => ({
  PosHeldSales: (props: any) => (
    <div>
      {props.heldSales.map((s: any) => (
        <button key={s.id} type="button" data-testid="mock-recuperar" onClick={() => props.onRecall(s.id)}>
          {s.cliente.nombre || "sin cliente"}
        </button>
      ))}
    </div>
  ),
}))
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
    localStorage.clear()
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

  const checkout = () => screen.getByTestId("mock-checkout")
  const apartar = () => {
    fireEvent.click(screen.getAllByTestId("mock-hold")[0])
    fireEvent.click(screen.getByRole("button", { name: "Sin nota" }))
  }

  it("el cupón del pedido llega al cobro como descuento, con su motivo", async () => {
    carritoRespuesta.body = { ...CARRITO, descuentoGlobal: { tipo: "MONTO", valor: 200 }, cuponCodigo: "VERANO10" }
    render(<PosTerminal />)
    await screen.findByTestId("pos-pedido-en-cobro")
    expect(checkout()).toHaveAttribute("data-descuento", "MONTO:200")
    expect(checkout()).toHaveAttribute("data-motivo", "Cupón VERANO10")
  })

  it("un pedido sin descuento no carga ninguno", async () => {
    carritoRespuesta.body = { ...CARRITO, descuentoGlobal: null, cuponCodigo: null }
    render(<PosTerminal />)
    await screen.findByTestId("pos-pedido-en-cobro")
    expect(checkout()).toHaveAttribute("data-descuento", "")
    expect(checkout()).toHaveAttribute("data-motivo", "")
  })

  it("apartar y recuperar conserva el pedido y su descuento", async () => {
    carritoRespuesta.body = { ...CARRITO, descuentoGlobal: { tipo: "MONTO", valor: 200 }, cuponCodigo: "VERANO10" }
    render(<PosTerminal />)
    await screen.findByTestId("pos-pedido-en-cobro")
    apartar()
    expect(screen.queryByTestId("pos-pedido-en-cobro")).toBeNull()
    expect(checkout()).toHaveAttribute("data-cotizacion", "")

    fireEvent.click(screen.getByTestId("mock-recuperar"))
    expect(screen.getByTestId("pos-pedido-en-cobro")).toHaveTextContent("COT-0063")
    expect(checkout()).toHaveAttribute("data-cotizacion", "cot-1")
    expect(checkout()).toHaveAttribute("data-descuento", "MONTO:200")
  })

  it("si se recupera otra venta con el pedido en pantalla, el pedido queda apartado con su vínculo", async () => {
    localStorage.setItem(
      "pos_held_sales",
      JSON.stringify([{ id: "held_viejo", timestamp: 1, cliente: { id: null, nombre: "Beto", telefono: "" }, nota: "", items: [{ lineId: "l9", inventarioId: null, codigo: "", nombre: "Cable", cantidad: 1, precioUnitario: 100, stockDisponible: 1, diasGarantia: 0, trackeaSeries: false, serieIds: [] }] }]),
    )
    render(<PosTerminal />)
    await screen.findByTestId("pos-pedido-en-cobro")
    fireEvent.click(await screen.findByRole("button", { name: "Beto" }))
    // La apartada de antes no tiene pedido: se cobra como una venta común.
    expect(checkout()).toHaveAttribute("data-cotizacion", "")

    fireEvent.click(screen.getByRole("button", { name: "Ana" }))
    expect(checkout()).toHaveAttribute("data-cotizacion", "cot-1")
  })

  it("al quitar todas las líneas se suelta el pedido con su cupón; lo próximo es una venta común", async () => {
    carritoRespuesta.body = { ...CARRITO, descuentoGlobal: { tipo: "MONTO", valor: 200 }, cuponCodigo: "VERANO10" }
    render(<PosTerminal />)
    await screen.findByTestId("pos-pedido-en-cobro")
    // Queda una línea: sigue siendo el pedido.
    fireEvent.click(screen.getAllByTestId("mock-quitar")[0])
    expect(checkout()).toHaveAttribute("data-cotizacion", "cot-1")
    // La última baja a 0 con el botón de cantidad.
    fireEvent.click(screen.getAllByTestId("mock-menos")[0])
    expect(screen.queryByTestId("pos-pedido-en-cobro")).toBeNull()

    fireEvent.click(screen.getAllByText("mock-add-product")[0])
    expect(screen.getAllByTestId("mock-cart")[0]).toHaveTextContent("items:1")
    expect(checkout()).toHaveAttribute("data-cotizacion", "")
    expect(checkout()).toHaveAttribute("data-descuento", "")
    expect(checkout()).toHaveAttribute("data-motivo", "")
  })

  it("si el pedido no se puede cobrar, muestra el motivo y no toca el carrito", async () => {
    carritoRespuesta = { ok: false, body: { error: "Este pedido ya se cobró en la venta #12" } }
    render(<PosTerminal />)
    await waitFor(() => expect(showErrorMock).toHaveBeenCalledWith("Este pedido ya se cobró en la venta #12"))
    expect(screen.getAllByTestId("mock-cart")[0]).toHaveTextContent("items:0")
    expect(screen.queryByTestId("pos-pedido-en-cobro")).toBeNull()
  })
})
