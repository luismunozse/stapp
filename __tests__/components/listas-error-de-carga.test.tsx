/**
 * `fetch` no falla con un 500: el cuerpo `{ error }` se tomaba por los datos. Unas listas
 * decían que no había nada cargado y otras (remitos, proveedores, técnicos, kits, órdenes
 * pendientes del cliente) rompían la pantalla.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { Suspense, type ReactNode } from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "ADMIN" } }, status: "authenticated" }) }))
vi.mock("@/contexts/currency-context", () => ({
  useTerminologia: () => (k: string) => k,
  useCurrency: () => ({
    formatPrice: (n: number) => `$${n}`, formatDate: (d: string) => d, formatDateTime: (d: string) => d,
    timezone: "America/Argentina/Buenos_Aires", pais: "AR", rubro: "CELULARES",
  }),
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ confirm: vi.fn(), showError: vi.fn(), showSuccess: vi.fn(), showInfo: vi.fn(), showWarning: vi.fn() }),
}))
vi.mock("@/contexts/offline-context", () => ({ useOffline: () => ({ offlineFetch: vi.fn() }) }))
vi.mock("@/hooks/use-subscription", () => ({ useHasFeature: () => ({ hasFeature: true, loading: false }) }))
vi.mock("@/hooks/use-puede-cobrar", () => ({ usePuedeCobrar: () => true }))
vi.mock("@/hooks/use-telefono-cliente-oculto", () => ({ useTelefonoClienteOculto: () => false }))
vi.mock("@/components/export/export-button", () => ({ ExportButton: () => null }))
vi.mock("@/components/ordenes/orden-form", () => ({ OrdenForm: () => null }))
vi.mock("@/components/clientes/cliente-form", () => ({ ClienteForm: () => null }))
vi.mock("@/components/import/import-modal", () => ({ ImportModal: () => null }))
vi.mock("@/components/inventario/kit-dialog", () => ({ KitDialog: () => null }))
vi.mock("@/components/inventario/barcode-scanner", () => ({ BarcodeScanner: () => null }))
vi.mock("@/components/agenda/turno-form-dialog", () => ({ TurnoFormDialog: () => null }))
vi.mock("@/components/agenda/turno-detail-sheet", () => ({ TurnoDetailSheet: () => null }))
vi.mock("@/components/ui/page-shell", () => ({ PageShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }))

import { ClientesList } from "@/components/clientes/clientes-list"
import { OrdenesList } from "@/components/ordenes/ordenes-list"
import { VentasList } from "@/components/ventas/ventas-list"
import { CobrosReparacionesList } from "@/components/ventas/cobros-reparaciones-list"
import { FacturacionList } from "@/components/facturacion/facturacion-list"
import { MovimientosManualesList } from "@/components/caja/movimientos-manuales-list"
import { ClienteOrdenesPendientes } from "@/components/clientes/detalle/cliente-ordenes-pendientes"
import { ProveedoresList } from "@/components/proveedores/proveedores-list"
import { ProveedorDetail } from "@/components/proveedores/proveedor-detail"
import { ProveedorContactosTab } from "@/components/proveedores/proveedor-contactos-tab"
import { ProveedorAdjuntosTab } from "@/components/proveedores/proveedor-adjuntos-tab"
import { ProveedorCatalogoTab } from "@/components/proveedores/proveedor-catalogo-tab"
import { OrdenesCompraList } from "@/components/ordenes-compra/ordenes-compra-list"
import { TecnicosList } from "@/components/tecnicos/tecnicos-list"
import { VendedoresList } from "@/components/vendedores/vendedores-list"
import { AgendaView } from "@/components/agenda/agenda-view"
import KitsPage from "@/app/(dashboard)/inventario/kits/page"
import ConteoDetailPage from "@/app/(dashboard)/inventario/conteos/[id]/page"
import CategoriasGastoPage from "@/app/(dashboard)/configuracion/categorias-gasto/page"

const LISTAS: Array<[string, () => ReactNode]> = [
  ["los clientes", () => <ClientesList />],
  ["las órdenes", () => <OrdenesList />],
  ["las ventas", () => <VentasList />],
  ["los cobros de reparaciones", () => <CobrosReparacionesList />],
  ["los remitos", () => <FacturacionList />],
  ["los movimientos", () => <MovimientosManualesList fecha="2026-12-23" />],
  ["las órdenes pendientes", () => <ClienteOrdenesPendientes clienteId="c1" clienteNombre="Ana" />],
  ["los proveedores", () => <ProveedoresList />],
  ["el proveedor", () => <ProveedorDetail proveedorId="p1" />],
  ["los contactos", () => <ProveedorContactosTab proveedorId="p1" />],
  ["los archivos", () => <ProveedorAdjuntosTab proveedorId="p1" />],
  ["el catálogo", () => <ProveedorCatalogoTab proveedorId="p1" />],
  ["las órdenes de compra", () => <OrdenesCompraList />],
  ["los técnicos", () => <TecnicosList />],
  ["los vendedores", () => <VendedoresList />],
  ["los turnos", () => <AgendaView />],
  ["los kits", () => <KitsPage />],
  ["el conteo", () => <ConteoDetailPage params={Promise.resolve({ id: "c1" })} />],
  ["las categorías", () => <CategoriasGastoPage />],
]

const respuesta = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response

async function mostrar(ui: ReactNode) {
  await act(async () => {
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
        <Suspense fallback={null}>{ui}</Suspense>
      </SWRConfig>
    )
  })
}

let errores: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vi.clearAllMocks()
  errores = vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  errores.mockRestore()
  vi.unstubAllGlobals()
})

describe("una lista que no se pudo leer no parece vacía", () => {
  it.each(LISTAS)("%s", async (que, ui) => {
    vi.stubGlobal("fetch", vi.fn(async () => respuesta(500, { error: "Error interno" })))
    await mostrar(ui())
    expect(await screen.findByText(`No pudimos cargar ${que}`)).toBeInTheDocument()
    expect(screen.queryByText(/^(No hay|Todavía no hay|Empezá a|Sin (movimientos|cobros|ventas|deuda|contactos|adjuntos|items|turnos))/)).toBeNull()
  })

  it("sin conexión lo dice, y Reintentar vuelve a pedir la lista", async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(async () => {
      throw new TypeError("Failed to fetch")
    })
    vi.stubGlobal("fetch", fetchMock)
    await mostrar(<ClientesList />)
    expect(await screen.findByText(/No pudimos conectarnos/)).toBeInTheDocument()

    fetchMock.mockImplementation(async () => respuesta(200, { data: [], total: 0 }))
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    await waitFor(() => expect(screen.queryByText("No pudimos cargar los clientes")).toBeNull())
    expect(screen.getAllByText("No hay clientes registrados").length).toBeGreaterThan(0)
  })

  it("con datos anteriores a la vista, los deja y avisa que pueden no estar al día", async () => {
    let falla = false
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (!String(url).startsWith("/api/ventas/cobros-reparaciones")) return respuesta(200, {})
      if (falla) return respuesta(500, { error: "Error interno" })
      return respuesta(200, {
        data: [{ id: "k1", monto: 500, metodoPago: "EFECTIVO", fecha: "2026-12-20", anulado: false, orden: { id: "o1", numeroOrden: 7, codigoOrden: "CEL007", clienteNombre: "Ana" } }],
        total: 1,
      })
    }))
    await mostrar(<CobrosReparacionesList />)
    expect((await screen.findAllByText("Ana")).length).toBeGreaterThan(0)

    falla = true
    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "beto" } })
    expect(await screen.findByText(/Lo que ves puede no estar al día/)).toBeInTheDocument()
    expect(screen.getAllByText("Ana").length).toBeGreaterThan(0)
  })
})
