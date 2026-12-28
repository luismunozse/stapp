// @vitest-environment jsdom
/** Un 500 no puede verse como una lista vacía, un saldo en cero ni "no existe": se dice y se reintenta. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"

vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ showError: vi.fn(), showInfo: vi.fn(), showSuccess: vi.fn(), confirm: vi.fn() }),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", role: "ADMIN" } } }) }))
vi.mock("@/components/inventario/inventario-form", () => ({ InventarioForm: () => null }))

import { VentasDashboard } from "@/components/ventas/ventas-dashboard"
import { VentaDetail } from "@/components/ventas/venta-detail"
import { VentaPagoForm } from "@/components/ventas/venta-pago-form"
import { HistorialCierres } from "@/components/caja/historial-cierres"
import { GenerarFacturaModal } from "@/components/facturacion/generar-factura-modal"
import { NotasCreditoOrden } from "@/components/notas-credito/notas-credito-orden"
import { NotaCreditoDialog } from "@/components/notas-credito/nota-credito-dialog"
import { OrdenCompraForm } from "@/components/ordenes-compra/orden-compra-form"
import { OrdenCompraDetalle } from "@/components/ordenes-compra/orden-compra-detalle"
import { RecibirOCDialog } from "@/components/ordenes-compra/recibir-oc-dialog"
import { BuscadorInventario } from "@/components/ordenes-compra/buscador-inventario"
import { PosProductSearch } from "@/components/pos/pos-product-search"
import { PosDevolucionSearch } from "@/components/pos/pos-devolucion-search"

/** Rutas que fallan; el resto responde vacío. */
let estado: number
let respuestas: Record<string, unknown>

beforeEach(() => {
  estado = 500
  respuestas = {}
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const listo = Object.keys(respuestas).find((r) => url.startsWith(r))
    if (listo) return { ok: true, status: 200, headers: new Headers(), json: async () => respuestas[listo] }
    return { ok: false, status: estado, headers: new Headers(), json: async () => ({ error: "Se cayó" }) }
  }))
})
afterEach(() => vi.unstubAllGlobals())

const montar = (ui: React.ReactNode) =>
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>{ui}</SWRConfig>
  )
const reintentar = () => fireEvent.click(screen.getAllByRole("button", { name: "Reintentar" })[0])

describe("ventas y caja", () => {
  it("resumen de ventas: avisa en vez de desaparecer", async () => {
    montar(<VentasDashboard />)
    expect(await screen.findByText("No pudimos cargar el resumen de ventas")).toBeInTheDocument()
  })

  it("resumen de ventas: sin permiso no hay cartel", async () => {
    estado = 403
    const { container } = montar(<VentasDashboard />)
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })

  it("historial de cierres: no dice que no hubo cierres, y reintenta", async () => {
    montar(<HistorialCierres />)
    expect(await screen.findByText("No pudimos cargar los cierres de caja")).toBeInTheDocument()
    expect(screen.queryByText("Sin historial")).not.toBeInTheDocument()

    respuestas["/api/caja/sesiones"] = { sesiones: [] }
    reintentar()
    expect(await screen.findByText("Sin historial")).toBeInTheDocument()
  })

  it("ficha de la venta: no dice que no existe", async () => {
    montar(<VentaDetail ventaId="v1" />)
    expect(await screen.findByText("No pudimos cargar la venta")).toBeInTheDocument()
    expect(screen.queryByText("Venta no encontrada")).not.toBeInTheDocument()
  })

  it("cobro: avisa que no se pudo leer el saldo a favor", async () => {
    montar(<VentaPagoForm ventaId="v1" total={100} montoAbonado={0} clienteId="c1" onClose={() => {}} onSuccess={() => {}} />)
    expect(await screen.findByRole("alert")).toHaveTextContent(/saldo a favor/i)
  })

  it("cobro: quien no puede ver la cuenta del cliente no recibe un error", async () => {
    estado = 403
    montar(<VentaPagoForm ventaId="v1" total={100} montoAbonado={0} clienteId="c1" onClose={() => {}} onSuccess={() => {}} />)
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    await Promise.resolve()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })
})

describe("remitos y notas de crédito", () => {
  it("generar remito: no dice que no hay órdenes sin remito", async () => {
    montar(<GenerarFacturaModal open onOpenChange={() => {}} onSuccess={() => {}} />)
    expect(await screen.findByText(/no pudimos cargar las órdenes y ventas/i)).toBeInTheDocument()
    expect(screen.queryByText("No hay órdenes sin remito")).not.toBeInTheDocument()

    respuestas["/api/facturacion/candidatos"] = { ordenes: [], ventas: [] }
    reintentar()
    expect(await screen.findByText("No hay órdenes sin remito")).toBeInTheDocument()
  })

  it("notas de crédito de la orden: avisa si se cayó", async () => {
    montar(<NotasCreditoOrden ordenId="o1" />)
    expect(await screen.findByRole("alert")).toHaveTextContent(/notas de crédito/i)
  })

  it("emitir nota de crédito: sin las anteriores no deja y explica por qué", async () => {
    montar(<NotaCreditoDialog open onOpenChange={() => {}} ordenId="o1" totalCobrado={1000} />)
    expect(await screen.findByRole("alert")).toHaveTextContent(/notas de crédito anteriores/i)
    expect(screen.getByRole("button", { name: /emitir nc/i })).toBeDisabled()
  })
})

describe("compras", () => {
  it("nueva orden: los proveedores que no cargaron no rompen la pantalla", async () => {
    montar(<OrdenCompraForm onClose={() => {}} onCreated={() => {}} />)
    expect(await screen.findByRole("alert")).toHaveTextContent(/proveedores/i)
  })

  it("detalle: un 500 se reintenta, no es 'no encontrada'", async () => {
    montar(<OrdenCompraDetalle ordenCompraId="oc1" />)
    expect(await screen.findByText("No pudimos cargar la orden de compra")).toBeInTheDocument()
    expect(screen.queryByText("Orden de compra no encontrada")).not.toBeInTheDocument()
  })

  it("recibir: no muestra una tabla vacía para confirmar", async () => {
    montar(<RecibirOCDialog open onOpenChange={() => {}} ordenCompraId="oc1" numeroOC="OC-1" onReceived={() => {}} />)
    expect(await screen.findByText(/no pudimos cargar los productos de la orden/i)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /confirmar recepción/i })).not.toBeInTheDocument()
  })

  it("buscar artículo: avisa antes de que se cargue repetido", async () => {
    montar(<BuscadorInventario valor="pantalla" onValorChange={() => {}} onSeleccionar={() => {}} />)
    fireEvent.focus(screen.getByRole("textbox"))
    expect(await screen.findByRole("alert")).toHaveTextContent(/no pudimos buscar/i)
  })
})

describe("POS", () => {
  const buscador = () => montar(<PosProductSearch onAddProduct={() => {}} onAddManualProduct={() => {}} />)

  it("carga inicial: no dice que el inventario está vacío, y reintenta", async () => {
    buscador()
    expect(await screen.findByText("No pudimos cargar los productos")).toBeInTheDocument()
    expect(screen.queryByText(/sin productos/i)).not.toBeInTheDocument()

    respuestas["/api/inventario/search"] = [{ id: "i1", codigo: "C1", nombre: "Funda", stock: 3, precioVenta: 100 }]
    reintentar()
    expect(await screen.findByText("Funda")).toBeInTheDocument()
  })

  it("búsqueda: no dice que no hay resultados", async () => {
    respuestas["/api/inventario/search?q=&"] = []
    buscador()
    await screen.findByText("Sin productos")
    fireEvent.change(screen.getByLabelText(/buscar producto/i), { target: { value: "funda" } })
    expect(await screen.findByText("No pudimos cargar los productos")).toBeInTheDocument()
    expect(screen.queryByText(/0 resultados/)).not.toBeInTheDocument()
  })

  it("devolución: no dice que la venta no existe", async () => {
    montar(<PosDevolucionSearch open onClose={() => {}} onVentaFound={() => {}} />)
    fireEvent.change(screen.getByLabelText("Número de venta"), { target: { value: "42" } })
    fireEvent.click(screen.getByRole("button", { name: "Buscar" }))
    expect(await screen.findByText("No pudimos cargar las ventas")).toBeInTheDocument()
    expect(screen.queryByText(/no se encontró ninguna venta/i)).not.toBeInTheDocument()
  })
})
