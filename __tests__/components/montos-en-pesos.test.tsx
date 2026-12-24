// @vitest-environment jsdom
/** Escribir "1.500" en un campo de plata vale mil quinientos, no uno con cincuenta. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"

const showError = vi.fn(async () => {})
const toastError = vi.fn()
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ showError, showSuccess: vi.fn(async () => {}), confirm: vi.fn(async () => true) }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: (m: string) => toastError(m) } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("@/hooks/use-moneda", () => ({
  useMoneda: () => ({ config: { monedaLocal: "ARS", monedaExtranjera: "USD", habilitada: false, redondeoConversion: 0 }, tipoCambio: null }),
}))

import { VentaEditForm } from "@/components/ventas/venta-edit-form"
import { NotaCreditoDialog } from "@/components/notas-credito/nota-credito-dialog"
import { OrdenCompraForm } from "@/components/ordenes-compra/orden-compra-form"
import { ProveedorCatalogoTab } from "@/components/proveedores/proveedor-catalogo-tab"
import { ProveedorForm } from "@/components/proveedores/proveedor-form"
import { AjustePreciosProveedor } from "@/components/proveedores/ajuste-precios-proveedor"

const producto = { id: "i1", codigo: "C1", nombre: "Funda", stock: 1, precioCompra: 100, precioVenta: 200, moneda: null }
let enviados: any[]

beforeEach(() => {
  vi.clearAllMocks()
  enviados = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
    if (init?.body) {
      enviados.push(JSON.parse(String(init.body)))
      return ok({ id: "x1", numero: "NC-1", updated: 1 })
    }
    if (url.includes("/notas-credito")) return ok([])
    if (url.includes("/catalogo")) return ok({ items: [], canViewCost: true })
    if (url.startsWith("/api/inventario")) return ok({ data: [producto] })
    if (url.startsWith("/api/configuracion")) return ok({ ivaRegimen: "EXENTO", ivaTasa: 0, redondeoEfectivo: 0 })
    return ok({ data: [], nombre: "Mayorista" })
  }))
})
afterEach(() => vi.unstubAllGlobals())

const conSwr = (ui: React.ReactNode) =>
  render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{ui}</SWRConfig>)
const escribir = (campo: HTMLElement, value: string) => {
  fireEvent.change(campo, { target: { value } })
  fireEvent.blur(campo)
}
const tocar = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }))
const enviado = async () => {
  await waitFor(() => expect(enviados).toHaveLength(1))
  return enviados[0]
}

const item = {
  id: "it1", inventarioId: "i1", descripcion: "Mouse", cantidad: 1, precioUnitario: 1000,
  diasGarantia: 0, descuento: 0, tipoDescuento: "MONTO" as const, porcentajeDescuento: 0,
}
const venta = {
  id: "v1", numeroVenta: 7, clienteId: null, clienteNombre: "Ana", clienteTelefono: null, items: [item],
  descuentoGlobal: null, observaciones: null, montoAbonado: 0, cobroEnEfectivo: false,
}

describe("editar venta", () => {
  const abrir = () => render(<VentaEditForm open onOpenChange={() => {}} venta={venta} onSuccess={() => {}} />)
  const precio = () => document.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"], input[step="0.01"]')[0]

  it("precio y descuento con punto de miles", async () => {
    abrir()
    escribir(precio(), "2.500")
    escribir(screen.getByLabelText("Descuento sobre el total"), "1.500")
    tocar(/guardar cambios/i)
    expect(await enviado()).toMatchObject({ descuento: 1500, items: [{ precioUnitario: 2500 }] })
  })

  it("el descuento vacío es sin descuento", async () => {
    abrir()
    escribir(screen.getByLabelText("Descuento sobre el total"), "")
    tocar(/guardar cambios/i)
    expect((await enviado()).descuento).toBe(0)
  })

  it("con un descuento mal escrito no guarda", async () => {
    abrir()
    escribir(screen.getByLabelText("Descuento sobre el total"), "1.2.3")
    tocar(/guardar cambios/i)
    expect(await screen.findByText("Descuento inválido")).toBeInTheDocument()
    expect(enviados).toHaveLength(0)
  })
})

it("nota de crédito", async () => {
  conSwr(<NotaCreditoDialog open onOpenChange={() => {}} ordenId="o1" totalCobrado={5000} />)
  await waitFor(() => expect(screen.getByRole("button", { name: /emitir nc/i })).toBeEnabled())
  escribir(document.querySelector<HTMLInputElement>('input')!, "1.500")
  tocar(/emitir nc/i)
  expect((await enviado()).monto).toBe(1500)
})

describe("orden de compra", () => {
  const cargarCosto = (texto: string) => {
    render(<OrdenCompraForm onClose={() => {}} onCreated={() => {}} initialItems={[{ tempId: "t1", descripcion: "Pantalla", cantidadPedida: 2, precioUnitario: 0 }]} />)
    const campos = [...document.querySelectorAll<HTMLInputElement>("table input")]
    escribir(campos[campos.length - 1], texto)
    tocar(/crear oc/i)
  }

  it("costo con punto de miles", async () => {
    cargarCosto("1.500")
    expect((await enviado()).items[0].precioUnitario).toBe(1500)
  })

  it("con un costo mal escrito no la crea en cero", async () => {
    cargarCosto("1.2.3")
    await waitFor(() => expect(showError).toHaveBeenCalledWith(expect.stringMatching(/mal escrito/)))
    expect(enviados).toHaveLength(0)
  })
})

it("precio de referencia del catálogo del proveedor", async () => {
  conSwr(<ProveedorCatalogoTab proveedorId="p1" />)
  tocar(/nuevo/i)
  fireEvent.change(screen.getByLabelText("Nombre *"), { target: { value: "Pantalla" } })
  escribir(await screen.findByLabelText("Precio referencia"), "1.500")
  tocar(/guardar/i)
  expect((await enviado()).precioReferencia).toBe(1500)
})

it("pedido mínimo del proveedor", async () => {
  render(<ProveedorForm proveedor={null} onClose={() => {}} onSuccess={() => {}} />)
  fireEvent.change(screen.getByLabelText("Nombre *"), { target: { value: "Mayorista" } })
  escribir(screen.getByLabelText("Pedido mínimo ($)"), "10.000")
  fireEvent.submit(document.querySelector("form")!)
  expect((await enviado()).pedidoMinimo).toBe(10000)
})

describe("ajuste de precios del proveedor", () => {
  const abrir = async () => {
    conSwr(<AjustePreciosProveedor proveedorId="p1" />)
    await screen.findByText("Funda")
    return [...document.querySelectorAll<HTMLInputElement>("table input")]
  }

  it("costo y venta escritos a mano", async () => {
    const [costo, precioVenta] = await abrir()
    escribir(costo, "1.500")
    escribir(precioVenta, "2.500")
    tocar(/aplicar/i)
    expect((await enviado()).updates).toEqual([{ id: "i1", precioCompraNuevo: 1500, precioVentaNuevo: 2500 }])
  })

  it("un precio mal escrito no se reemplaza por el del porcentaje", async () => {
    const [costo] = await abrir()
    fireEvent.change(screen.getByLabelText("% ajuste costo"), { target: { value: "10" } })
    escribir(costo, "1.2.3")
    tocar(/aplicar/i)
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/mal escritos/)))
    expect(enviados).toHaveLength(0)
  })
})
