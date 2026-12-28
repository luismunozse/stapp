// @vitest-environment jsdom
/**
 * El carrito sin cobrar sobrevive a Salir, Abrir caja y recargar, también con el cobro
 * abierto: volver a cobrar después de recargar no registra la venta dos veces.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react"
import { PosTerminal } from "@/components/pos/pos-terminal"
import { botonConfirmarListo } from "./checkout-test-utils"

const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))
let usuario: Record<string, unknown>
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: usuario }, status: "authenticated" }),
}))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, pais: "AR", timezone: "America/Argentina/Buenos_Aires" }),
}))
const confirm = vi.fn()
const showError = vi.fn().mockResolvedValue(undefined)
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ confirm, showSuccess: vi.fn(), showError }),
}))
const toastInfo = vi.fn()
vi.mock("sonner", () => ({ toast: { error: vi.fn(), info: (...a: unknown[]) => toastInfo(...a) } }))
vi.mock("@/contexts/offline-context", () => ({ useOffline: () => ({ isOnline: true }) }))
vi.mock("@/components/pos/pos-product-search", async () => {
  const { forwardRef, useImperativeHandle } = await import("react")
  return {
    PosProductSearch: forwardRef((props: any, ref: any) => {
      useImperativeHandle(ref, () => ({ focusSearch: () => {}, openManual: () => {} }))
      return (
        <button
          type="button"
          onClick={() =>
            props.onAddProduct({ id: "p1", codigo: "C1", nombre: "Mouse", stock: 5, precioVenta: 100, trackeaSeries: false })
          }
        >
          mock-agregar
        </button>
      )
    }),
  }
})
vi.mock("@/components/pos/pos-cart", () => ({
  PosCart: (props: any) => (
    <div>
      <pre data-testid="cart">{JSON.stringify(props.items)}</pre>
      <pre data-testid="cliente">{JSON.stringify(props.cliente)}</pre>
      <button type="button" onClick={props.onCheckout}>mock-cobrar</button>
      <button type="button" onClick={props.onClearCart}>mock-vaciar</button>
      <button type="button" onClick={() => props.onSetCliente({ id: "cl1", nombre: "Ana", telefono: "3511234567" })}>
        mock-cliente
      </button>
      <button type="button" onClick={() => props.onSetDescuentoGlobal({ tipo: "MONTO", valor: 10 })}>mock-descuento</button>
    </div>
  ),
}))
vi.mock("@/components/pos/pos-held-sales", () => ({
  PosHeldSales: (props: any) => <pre data-testid="apartadas">{props.heldSales.length}</pre>,
}))
vi.mock("@/components/pos/pos-ticket-share", () => ({ PosTicketShare: () => null }))
vi.mock("@/components/pos/pos-devolucion-search", () => ({ PosDevolucionSearch: () => null }))
vi.mock("@/components/ventas/devolucion-form", () => ({ DevolucionForm: () => null }))
vi.mock("@/components/inventario/barcode-scanner", () => ({ BarcodeScanner: () => null }))

const VENTA = { id: "v1", numeroVenta: 42, total: 100, metodoPago: "EFECTIVO", clienteNombre: "", items: [], pagos: [] }

let claves: string[]
/** Qué hace el POST de la venta: responder, cortarse o quedar en vuelo. */
let alta: "responde" | "corta" | "en-vuelo"
/** Venta que el servidor ya tiene con la clave consultada. */
let registrada: typeof VENTA | null
let cajaAbierta: boolean
let cajaFalla: boolean

beforeEach(() => {
  push.mockClear()
  confirm.mockReset()
  showError.mockClear()
  toastInfo.mockClear()
  sessionStorage.clear()
  localStorage.clear()
  window.history.replaceState(null, "", "/pos")
  usuario = { id: "u1", role: "ADMIN", organizationId: "org-1" }
  claves = []
  alta = "responde"
  registrada = null
  cajaAbierta = true
  cajaFalla = false
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body })
      if (url.startsWith("/api/configuracion/operativa")) return json(200, { ivaRegimen: "EXENTO", ivaTasa: 0 })
      if (url.startsWith("/api/configuracion/recargos-metodo")) return json(200, { recargos: [] })
      if (url.startsWith("/api/operadores")) return json(200, [])
      if (url.startsWith("/api/caja/sesiones") && cajaFalla) return json(500, { error: "x" })
      if (url.startsWith("/api/caja/sesiones")) return json(200, { sesion: cajaAbierta ? { id: "s1" } : null })
      if (url.startsWith("/api/inventario/check-stock")) return json(200, { stock: { p1: 5 }, precios: { p1: 100 }, monedas: { p1: null } })
      if (url.startsWith("/api/clientes/cl1/cuenta-corriente")) return json(200, { saldo: 0 })
      if (url === "/api/clientes/cl1") return json(200, { id: "cl1", nombre: "Ana", telefono: "3511234567" })
      if (url.startsWith("/api/ventas?idempotencyKey=")) return json(200, { venta: registrada })
      if (url === "/api/ventas" && init?.method === "POST") {
        claves.push(JSON.parse(String(init.body)).idempotencyKey)
        if (alta === "corta") throw new TypeError("Failed to fetch")
        if (alta === "en-vuelo") return new Promise(() => {})
        return json(201, VENTA)
      }
      if (url.startsWith("/api/catalogo/pedidos/cot-1/carrito")) {
        return json(200, {
          pedido: { id: "cot-1", numero: "COT-1" },
          cliente: null,
          lineas: [{ inventarioId: null, codigo: "", nombre: "Envío", cantidad: 1, precioUnitario: 500, stockDisponible: 1, trackeaSeries: false, diasGarantiaDefault: null, moneda: null, precioListaDivisa: null }],
        })
      }
      return json(404, {})
    })
  )
})

const carrito = (): any[] => JSON.parse(screen.getAllByTestId("cart")[0].textContent || "[]")
const cliente = () => JSON.parse(screen.getAllByTestId("cliente")[0].textContent || "{}")
const tocar = (texto: string) => fireEvent.click(screen.getAllByText(texto)[0])

async function montar() {
  const vista = render(<PosTerminal />)
  await act(async () => {})
  return vista
}
/** Recargar: la pantalla se va y vuelve; solo queda lo que se guardó. */
async function recargar(vista: { unmount: () => void }) {
  vista.unmount()
  return montar()
}

describe("POS: el carrito no se pierde", () => {
  it("al recargar vuelve con sus productos, cliente y descuento, y avisa", async () => {
    const vista = await montar()
    tocar("mock-agregar")
    tocar("mock-agregar")
    tocar("mock-cliente")
    tocar("mock-descuento")
    await recargar(vista)

    await waitFor(() => expect(carrito()).toHaveLength(1))
    expect(carrito()[0]).toMatchObject({ inventarioId: "p1", cantidad: 2, precioUnitario: 100 })
    await waitFor(() => expect(cliente()).toMatchObject({ id: "cl1", nombre: "Ana", telefono: "3511234567" }))
    expect(toastInfo).toHaveBeenCalledWith(expect.stringMatching(/venta que tenías sin cobrar/i), expect.anything())
  })

  it("no guarda el teléfono del cliente en el navegador", async () => {
    await montar()
    tocar("mock-agregar")
    tocar("mock-cliente")
    await waitFor(() => expect(JSON.stringify({ ...sessionStorage })).toContain("Ana"))
    expect(JSON.stringify({ ...sessionStorage })).not.toContain("3511234567")
  })

  it("otro usuario u otro negocio en la misma pestaña no ve ese carrito", async () => {
    const vista = await montar()
    tocar("mock-agregar")
    usuario = { id: "u2", role: "VENDEDOR", organizationId: "org-1" }
    const otra = await recargar(vista)
    expect(carrito()).toHaveLength(0)
    usuario = { id: "u1", role: "ADMIN", organizationId: "org-2" }
    await recargar(otra)
    expect(carrito()).toHaveLength(0)
  })

  it("vaciar el carrito lo borra también de lo guardado", async () => {
    confirm.mockResolvedValue(true)
    const vista = await montar()
    tocar("mock-agregar")
    tocar("mock-vaciar")
    await waitFor(() => expect(carrito()).toHaveLength(0))
    await recargar(vista)
    expect(carrito()).toHaveLength(0)
  })

  it("Salir con el carrito guardado no pregunta", async () => {
    await montar()
    tocar("mock-agregar")
    await act(async () => {})
    fireEvent.click(screen.getByLabelText("Salir"))
    expect(push).toHaveBeenCalledWith("/dashboard")
    expect(confirm).not.toHaveBeenCalled()
  })

  it("si el navegador no deja guardar, Salir y Abrir caja preguntan antes", async () => {
    cajaAbierta = false
    confirm.mockResolvedValue(false)
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError")
    })
    try {
      await montar()
      tocar("mock-agregar")
      await act(async () => {})
      fireEvent.click(screen.getByLabelText("Salir"))
      await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
      fireEvent.click(await screen.findByRole("link", { name: "Abrir caja" }))
      await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2))
      expect(push).not.toHaveBeenCalled()
      expect(carrito()).toHaveLength(1)
    } finally {
      setItem.mockRestore()
    }
  })

  it("al llegar con un pedido del catálogo, la venta que estaba sin cobrar queda apartada", async () => {
    const vista = await montar()
    tocar("mock-agregar")
    vista.unmount()
    window.history.replaceState(null, "", "/pos?pedido=cot-1")
    await montar()
    await waitFor(() => expect(carrito()[0]?.nombre).toBe("Envío"))
    expect(screen.getByTestId("apartadas")).toHaveTextContent("1")
    expect(showError).not.toHaveBeenCalled()
  })
})

describe("POS: F5 con el cobro abierto", () => {
  async function cobrar() {
    tocar("mock-cobrar")
    fireEvent.click(await botonConfirmarListo())
  }

  it("F5 no recarga la página mientras se está cobrando", async () => {
    await montar()
    tocar("mock-agregar")
    await act(async () => {})
    tocar("mock-cobrar")
    await botonConfirmarListo()
    const evento = new KeyboardEvent("keydown", { key: "F5", bubbles: true, cancelable: true })
    act(() => {
      document.body.dispatchEvent(evento)
    })
    expect(evento.defaultPrevented).toBe(true)
    expect(carrito()).toHaveLength(1)
  })

  it("si se recarga sin respuesta y la venta no entró, vuelve a cobrar con la misma clave", async () => {
    alta = "en-vuelo"
    const vista = await montar()
    tocar("mock-agregar")
    await act(async () => {})
    await cobrar()
    await waitFor(() => expect(claves).toHaveLength(1))

    await recargar(vista)
    await waitFor(() => expect(carrito()).toHaveLength(1))
    alta = "responde"
    await cobrar()
    await waitFor(() => expect(claves).toHaveLength(2))
    expect(claves[1]).toBe(claves[0])
  })

  it("si se recarga y la venta sí había entrado, la muestra y no deja el carrito para cobrar de nuevo", async () => {
    alta = "en-vuelo"
    const vista = await montar()
    tocar("mock-agregar")
    await act(async () => {})
    await cobrar()
    await waitFor(() => expect(claves).toHaveLength(1))

    registrada = VENTA
    const segunda = await recargar(vista)
    expect(await screen.findByText(/Venta registrada/)).toBeInTheDocument()
    expect(screen.getByText(/Venta #42/)).toBeInTheDocument()
    expect(carrito()).toHaveLength(0)

    await recargar(segunda)
    expect(screen.queryByText(/Venta registrada/)).not.toBeInTheDocument()
    expect(carrito()).toHaveLength(0)
  })

  it("después de cobrar bien no queda nada guardado", async () => {
    const vista = await montar()
    tocar("mock-agregar")
    await act(async () => {})
    await cobrar()
    await screen.findByText(/Venta registrada/)
    await recargar(vista)
    expect(carrito()).toHaveLength(0)
    expect(screen.queryByText(/Venta registrada/)).not.toBeInTheDocument()
  })
})

describe("POS: si no se puede leer el estado de la caja", () => {
  const volverALaVentana = () => act(async () => { window.dispatchEvent(new Event("focus")) })

  it("no dice que está cerrada", async () => {
    cajaFalla = true
    await montar()
    expect(screen.queryByText(/Caja cerrada/)).not.toBeInTheDocument()
  })

  it("se queda con lo último que supo", async () => {
    cajaAbierta = false
    await montar()
    expect(screen.getByText(/Caja cerrada/)).toBeInTheDocument()
    cajaFalla = true
    await volverALaVentana()
    expect(screen.getByText(/Caja cerrada/)).toBeInTheDocument()
    cajaFalla = false
    cajaAbierta = true
    await volverALaVentana()
    expect(screen.queryByText(/Caja cerrada/)).not.toBeInTheDocument()
    cajaFalla = true
    await volverALaVentana()
    expect(screen.queryByText(/Caja cerrada/)).not.toBeInTheDocument()
  })
})
