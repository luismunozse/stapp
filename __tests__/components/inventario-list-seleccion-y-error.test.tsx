/**
 * La barra de acciones masivas solo actúa sobre las filas que se ven, y un pedido que falla no
 * se confunde con un inventario vacío.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { SWRConfig } from "swr"
import { InventarioList } from "@/components/inventario/inventario-list"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({
    formatPrice: (n: number) => `$${n}`,
    formatDate: (d: string) => d,
    timezone: "America/Argentina/Buenos_Aires",
  }),
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ confirm: vi.fn(), showError: vi.fn(), showSuccess: vi.fn(), alert: vi.fn() }),
}))
vi.mock("@/hooks/use-tipos-dispositivo", () => ({
  useTiposDispositivo: () => ({ tipos: [], loading: false }),
}))
vi.mock("@/components/inventario/inventario-stats", () => ({ InventarioStats: () => null }))
vi.mock("@/components/inventario/inventario-proveedor-stats", () => ({ InventarioProveedorStats: () => null }))
vi.mock("@/components/inventario/inventario-bulk-bar", () => ({
  InventarioBulkBar: (props: { selectedCount: number; selectedIds: string[]; onSuccess: () => void }) => (
    <div data-testid="barra" data-cuantos={props.selectedCount} data-ids={props.selectedIds.join(",")}>
      <button type="button" onClick={props.onSuccess}>refrescar</button>
    </div>
  ),
}))

Element.prototype.hasPointerCapture = () => false
Element.prototype.scrollIntoView = () => {}

function item(id: string, nombre: string) {
  return {
    id, codigo: id.toUpperCase(), nombre, descripcion: null, categoria: "Pantallas", tipoDispositivo: "CELULAR",
    stock: 3, stockReservado: 0, stockMinimo: 1, precioCompra: 100, precioVenta: 300,
    imagenUrl: null, deletedAt: null, proveedor: null, ubicacion: null,
  }
}

const TODOS = [item("a", "Cargador"), item("b", "Modulo A12")]
const DE_ACME = [item("b", "Modulo A12"), item("c", "Bateria A12")]

let responderLista: (href: string) => Response

const ok = (cuerpo: unknown) => ({ ok: true, status: 200, json: async () => cuerpo }) as Response
const falla = (cuerpo: unknown = { error: "Error al obtener inventario" }) =>
  ({ ok: false, status: 500, json: async () => cuerpo }) as Response

describe("InventarioList: selección y errores", () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem("inventario-view-mode", "list")
    responderLista = (href) => ok(href.includes("proveedorId=acme") ? { data: DE_ACME, total: 2 } : { data: TODOS, total: 2 })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const href = String(url)
        if (href.startsWith("/api/inventario?")) return responderLista(href)
        if (href.startsWith("/api/proveedores")) return ok([{ id: "acme", nombre: "ACME" }])
        if (href.startsWith("/api/inventario/categorias")) return ok({ grupos: [] })
        return ok({})
      }),
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  function renderList() {
    return render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
        <InventarioList allowImport />
      </SWRConfig>,
    )
  }

  const esperar = (nombre: string) => waitFor(() => expect(screen.getAllByText(nombre).length).toBeGreaterThan(0))
  const casillas = () => within(document.querySelector("table")!).getAllByRole("checkbox")

  it("al filtrar por proveedor no queda seleccionado nada que ya no se ve", async () => {
    renderList()
    await esperar("Cargador")
    fireEvent.click(casillas()[1])
    fireEvent.click(casillas()[2])
    expect(screen.getByTestId("barra")).toHaveAttribute("data-ids", "a,b")

    const proveedor = screen.getAllByRole("combobox").find((c) => c.textContent === "Todos los proveedores")!
    fireEvent.keyDown(proveedor, { key: "ArrowDown" })
    fireEvent.click(await screen.findByRole("option", { name: "ACME" }))
    await esperar("Bateria A12")

    expect(screen.queryByTestId("barra")).toBeNull()
  })

  it("si un ítem seleccionado deja de estar en la lista, no cuenta ni viaja en la acción", async () => {
    renderList()
    await esperar("Cargador")
    fireEvent.click(casillas()[1])
    fireEvent.click(casillas()[2])

    // Otra persona archivó el cargador; la lista se vuelve a pedir y ya no lo trae.
    responderLista = () => ok({ data: [TODOS[1]], total: 1 })
    fireEvent.click(screen.getByRole("button", { name: "refrescar" }))
    await waitFor(() => expect(screen.queryByText("Cargador")).toBeNull())

    expect(screen.getByTestId("barra")).toHaveAttribute("data-ids", "b")
    expect(screen.getByTestId("barra")).toHaveAttribute("data-cuantos", "1")
  })

  it("si la lista no se pudo cargar lo dice y deja reintentar, en vez de mostrarse vacía", async () => {
    responderLista = () => falla()
    renderList()

    expect(await screen.findByText("No pudimos cargar el inventario")).toBeInTheDocument()
    expect(screen.queryByText("Todavía no hay productos en el inventario")).toBeNull()

    responderLista = () => ok({ data: TODOS, total: 2 })
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    await esperar("Cargador")
    expect(screen.queryByText("No pudimos cargar el inventario")).toBeNull()
  })

  it("si falla al actualizar, conserva la lista y avisa que puede no estar al día", async () => {
    renderList()
    await esperar("Cargador")
    fireEvent.click(casillas()[1])
    responderLista = () => falla()
    fireEvent.click(screen.getByRole("button", { name: "refrescar" }))

    expect(await screen.findByText(/No pudimos actualizar el inventario/)).toBeInTheDocument()
    expect(screen.getAllByText("Cargador").length).toBeGreaterThan(0)
  })
})
