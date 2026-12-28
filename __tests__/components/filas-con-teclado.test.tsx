import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, within, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"
import { VehiculosList } from "@/components/vehiculos/vehiculos-list"
import { OrdenesCompraList } from "@/components/ordenes-compra/ordenes-compra-list"
import { ClienteOrdenesHistorial } from "@/components/clientes/detalle/cliente-ordenes-historial"
import { ClienteCotizaciones } from "@/components/clientes/detalle/cliente-cotizaciones"
import { CobrosReparacionesList } from "@/components/ventas/cobros-reparaciones-list"
import { VentaMobileCard } from "@/components/ventas/venta-mobile-card"
import { ClientesSegmentacion } from "@/components/clientes/clientes-segmentacion"
import { IconButton } from "@/components/ui/icon-button"
import { CatalogoCategoriasTab } from "@/components/catalogo/catalogo-categorias-tab"
import { PhotoGallery } from "@/components/seguimiento/photo-gallery"

/**
 * Las filas y las tarjetas abrían el detalle solo con el mouse: un <tr onClick>
 * no recibe foco, así que con el teclado o con un lector de pantalla no había
 * forma de entrar a un cliente, un vehículo o una compra. Cada fila tiene que
 * tener un enlace de verdad, que además se puede abrir en otra pestaña.
 */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { role: "ADMIN", organizationId: "o" } }, status: "authenticated" }),
}))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({
    formatPrice: (n: number) => `$${n}`,
    formatDate: (d: string) => d,
    formatDateTime: (d: string) => d,
    pais: "AR",
  }),
  useTerminologia: () => (clave: string) => clave,
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ showError: vi.fn(), showSuccess: vi.fn(), confirm: vi.fn() }),
}))

function montar(ui: React.ReactElement, cuerpo: unknown) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => cuerpo }))
  return render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{ui}</SWRConfig>
  )
}

/** Un enlace en la tabla y otro en la tarjeta: jsdom dibuja las dos vistas. */
async function esperarEnlaces(nombre: RegExp, href: string, cuantos: number) {
  await waitFor(() => expect(screen.getAllByRole("link", { name: nombre })).toHaveLength(cuantos))
  for (const enlace of screen.getAllByRole("link", { name: nombre })) {
    expect(enlace).toHaveAttribute("href", href)
  }
}

describe("cada fila tiene un enlace de verdad al detalle", () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
  })

  it("vehículos", async () => {
    montar(<VehiculosList />, {
      data: [
        { id: "v1", patente: "AB123CD", marca: "Fiat", modelo: "Cronos", anio: 2020, kilometraje: 1000, cliente: { nombre: "Ana" } },
      ],
      total: 1,
    })
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "AB123CD" })).toHaveAttribute("href", "/vehiculos/v1")
    )
    expect(screen.getByRole("link", { name: /Fiat Cronos/ })).toHaveAttribute("href", "/vehiculos/v1")
  })

  it("órdenes de compra", async () => {
    montar(<OrdenesCompraList />, {
      data: [
        { id: "oc1", numeroOC: "OC-0001", estado: "ENVIADA", proveedor: { id: "p", nombre: "Repuestos" }, fechaEmision: "2026-08-01", total: 1, subtotal: 1, createdAt: "2026-08-01" },
      ],
    })
    await esperarEnlaces(/OC-0001/, "/ordenes-compra/oc1", 1)
  })

  it("órdenes del cliente", async () => {
    montar(<ClienteOrdenesHistorial clienteId="c1" />, {
      data: [
        { id: "o1", numeroOrden: 77, dispositivo: "Moto G", estado: "RECIBIDO", fechaIngreso: "2026-08-01", costoFinal: 10 },
      ],
      total: 1,
    })
    await esperarEnlaces(/#77/, "/ordenes/o1", 2)
  })

  it("presupuestos del cliente", async () => {
    montar(<ClienteCotizaciones clienteId="c1" />, {
      data: [{ id: "q1", numeroCotizacion: "COT-0039", estado: "BORRADOR", total: 10, createdAt: "2026-08-01" }],
      total: 1,
    })
    await esperarEnlaces(/COT-0039/, "/cotizaciones/q1", 2)
  })

  it("cobros de reparaciones", async () => {
    montar(<CobrosReparacionesList />, {
      data: [
        { id: "k1", fecha: "2026-08-01", monto: 10, metodoPago: "EFECTIVO", orden: { id: "o1", numeroOrden: 82, codigo: "CEL082", clienteNombre: "Ana", equipo: "Moto G" } },
      ],
      total: 1,
    })
    await esperarEnlaces(/CEL082/, "/ordenes/o1", 2)
  })

  it("la venta en el celular", () => {
    const venta = {
      id: "x1", numeroVenta: 12, clienteNombre: "Ana", items: [], total: 10, createdAt: "2026-08-01",
      estado: "COMPLETADA", metodoPago: "EFECTIVO", estadoPago: "PAGADO", saldoPendiente: 0,
    } as never
    render(<VentaMobileCard venta={venta} />)

    const enlace = screen.getByRole("link", { name: "V0012" })
    expect(enlace).toHaveAttribute("href", "/ventas/x1")
    // El comprobante es otra acción: no puede quedar adentro del enlace.
    expect(within(enlace).queryByRole("button")).toBeNull()
    expect(screen.getByRole("button", { name: "Descargar comprobante" })).toBeInTheDocument()
  })
})

describe("lo que se elige tocando también es un botón", () => {
  it("los segmentos de clientes se eligen con el teclado y dicen cuál está elegido", async () => {
    montar(<ClientesSegmentacion open onOpenChange={vi.fn()} />, {
      segmentacion: { VIP: { count: 3, totalGastado: 100, clientes: [] } },
      topClientes: [], enRiesgo: [], adquisicion: [], frecuencia: [],
    })
    const boton = await screen.findByRole("button", { name: /VIP/ })
    expect(boton).toHaveAttribute("aria-pressed", "false")
    fireEvent.click(boton)
    expect(boton).toHaveAttribute("aria-pressed", "true")
  })
})

describe("ordenar las categorías del catálogo", () => {
  it("se puede sin arrastrar, y guarda el orden nuevo", async () => {
    const categorias = ["Fundas", "Cables", "Vidrios"].map((nombre, i) => ({ id: `c${i}`, nombre, activo: true, orden: i }))
    montar(<CatalogoCategoriasTab />, { categorias })

    expect(await screen.findByRole("button", { name: "Subir Fundas" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Bajar Vidrios" })).toBeDisabled()

    fireEvent.click(screen.getByRole("button", { name: "Subir Vidrios" }))

    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Fundas", "Vidrios", "Cables"])
    const llamada = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith("/categorias/reorder"))!
    expect(JSON.parse(String(llamada[1]!.body))).toEqual({
      orden: [{ id: "c0", orden: 0 }, { id: "c2", orden: 1 }, { id: "c1", orden: 2 }],
    })
  })
})

describe("IconButton con destino", () => {
  it("es un enlace con nombre, sin un botón adentro", () => {
    render(
      <IconButton label="Volver a órdenes" href="/ordenes">
        <svg />
      </IconButton>
    )
    const enlace = screen.getByRole("link", { name: "Volver a órdenes" })
    expect(enlace).toHaveAttribute("href", "/ordenes")
    expect(within(enlace).queryByRole("button")).toBeNull()
    expect(screen.queryByRole("button")).toBeNull()
  })
})

describe("las fotos del seguimiento", () => {
  const foto = { id: "f1", url: "https://x/1.jpg", tipo: "INGRESO", descripcion: "Pantalla rota", created_at: "" }

  it("se abren con el teclado en una ventana que se cierra con Escape", async () => {
    render(<PhotoGallery photos={{ INGRESO: [foto], REPARACION: [], ENTREGA: [] }} />)

    fireEvent.click(screen.getByRole("button", { name: "Ampliar foto: Pantalla rota" }))

    const ventana = screen.getByRole("dialog", { name: "Pantalla rota" })
    expect(within(ventana).getByRole("img", { name: "Pantalla rota" })).toHaveAttribute("src", foto.url)

    fireEvent.keyDown(ventana, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("el antes y el después también", () => {
    const entrega = { ...foto, id: "f2", tipo: "ENTREGA", descripcion: null }
    render(<PhotoGallery photos={{ INGRESO: [foto], REPARACION: [], ENTREGA: [entrega] }} />)

    expect(screen.getByRole("button", { name: "Ampliar foto: Antes de la reparación" })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Ampliar foto: Después de la reparación" }))
    expect(screen.getByRole("dialog", { name: "Entrega" })).toBeInTheDocument()
  })
})
