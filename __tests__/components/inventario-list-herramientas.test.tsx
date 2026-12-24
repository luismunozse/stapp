import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, fireEvent } from "@testing-library/react"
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
  useModal: () => ({ confirm: vi.fn(), showError: vi.fn(), alert: vi.fn() }),
}))
vi.mock("@/hooks/use-tipos-dispositivo", () => ({
  useTiposDispositivo: () => ({ tipos: [], loading: false }),
}))
vi.mock("@/components/inventario/inventario-stats", () => ({
  InventarioStats: () => null,
}))
vi.mock("@/components/inventario/inventario-proveedor-stats", () => ({
  InventarioProveedorStats: () => null,
}))

function item(id: string, nombre: string, precioCompra: number, precioVenta: number) {
  return {
    id, codigo: id, nombre, descripcion: null, categoria: "Pantallas", tipoDispositivo: "CELULAR",
    stock: 3, stockReservado: 0, stockMinimo: 1, precioCompra, precioVenta,
    imagenUrl: null, deletedAt: null, proveedor: null, ubicacion: null,
  }
}

describe("InventarioList — herramientas y stock mínimo", () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    localStorage.setItem("inventario-view-mode", "list")
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        const href = String(url)
        if (href.startsWith("/api/inventario?")) {
          return Promise.resolve({ ok: true, json: async () => ({ data: [item("a", "Cargador", 1500, 5000)], total: 1 }) } as Response)
        }
        if (href.startsWith("/api/inventario/stock-minimo")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              dias: 90,
              umbralGeneral: 5,
              items: [
                { id: "a", codigo: "A", nombre: "Bateria", stock: 3, stockMinimo: null, consumo: 40, leadTimeDias: 7, sugerido: 4 },
                { id: "b", codigo: "B", nombre: "Modulo", stock: 2, stockMinimo: null, consumo: 0, leadTimeDias: 7, sugerido: 0 },
              ],
            }),
          } as Response)
        }
        if (href.startsWith("/api/proveedores")) return Promise.resolve({ ok: true, json: async () => [] } as Response)
        if (href.startsWith("/api/inventario/categorias")) return Promise.resolve({ ok: true, json: async () => ({ grupos: [] }) } as Response)
        return Promise.resolve({ ok: true, json: async () => ({}) } as Response)
      }),
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  function renderList() {
    return render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <InventarioList allowImport />
      </SWRConfig>,
    )
  }

  it("importar, exportar, ajustes y herramientas van en el menú Más, no como botones sueltos", async () => {
    renderList()
    await waitFor(() => expect(screen.getAllByText("Cargador").length).toBeGreaterThan(0))
    const enElMenu = [
      "Carga en lista", "Importar productos", "Actualizar precios y stock", "Ajustar precios", "Stock mínimo sugerido",
      "Conteos", "Reposición", "Análisis ABC", "Lotes", "Series", "Kits", "Exportar", "Vaciar inventario",
    ]
    for (const nombre of enElMenu) expect(screen.queryByText(nombre)).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Más opciones" }))
    for (const nombre of enElMenu) expect(await screen.findByText(nombre)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /Conteos/ })).toHaveAttribute("href", "/inventario/conteos")
  })

  it("elegir una opción del menú la abre y cierra el menú", async () => {
    renderList()
    fireEvent.click(await screen.findByRole("button", { name: "Más opciones" }))
    fireEvent.click(await screen.findByRole("button", { name: /Stock mínimo sugerido/ }))
    expect(await screen.findByRole("dialog", { name: "Stock mínimo sugerido" })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText("Carga en lista")).toBeNull())
  })

  it("quien no administra el inventario no ve importar ni los ajustes en masa", async () => {
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <InventarioList allowImport={false} />
      </SWRConfig>,
    )
    fireEvent.click(await screen.findByRole("button", { name: "Más opciones" }))
    expect(await screen.findByText("Conteos")).toBeInTheDocument()
    for (const nombre of ["Importar productos", "Actualizar precios y stock", "Ajustar precios", "Stock mínimo sugerido"]) {
      expect(screen.queryByText(nombre)).toBeNull()
    }
  })

  it("con el filtro de bajo stock ofrece ajustar mínimos y muestra la vista previa", async () => {
    renderList()
    fireEvent.click(await screen.findByRole("button", { name: /Bajo stock/ }))
    fireEvent.click(await screen.findByRole("button", { name: /Ajustar mínimos/ }))
    // Bateria 3<=5 y Modulo 2<=5 hoy; con los sugeridos solo Bateria (3<=4).
    await screen.findByText("Stock mínimo sugerido")
    await waitFor(() => expect(screen.getByRole("button", { name: "Aplicar a 2 ítems" })).toBeTruthy())
    const resumen = screen.getByText(/pasa de/).textContent
    expect(resumen).toContain("pasa de 2 a 1")
  })
})
