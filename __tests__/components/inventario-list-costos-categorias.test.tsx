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

const grupos = [
  {
    clave: "pantalla", etiqueta: "Pantallas", total: 3,
    variantes: [{ nombre: "Pantallas", cantidad: 2 }, { nombre: "Pantalla", cantidad: 1 }],
  },
]

Element.prototype.hasPointerCapture = () => false
Element.prototype.scrollIntoView = () => {}

describe("InventarioList — revisión de costos y categorías agrupadas", () => {
  let fetchMock: ReturnType<typeof vi.fn>
  let gruposActuales: typeof grupos

  beforeEach(() => {
    vi.restoreAllMocks()
    gruposActuales = grupos
    localStorage.clear()
    localStorage.setItem("inventario-view-mode", "list")
    fetchMock = vi.fn((url: string, init?: RequestInit) => {
      const href = String(url)
      if (init?.method === "PUT") return Promise.resolve({ ok: true, json: async () => ({}) } as Response)
      if (href.startsWith("/api/inventario?")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            data: [item("a", "Cargador", 1500, 5000), item("b", "Modulo A12", 100, 72600)],
            total: 2,
          }),
        } as Response)
      }
      if (href.startsWith("/api/inventario/stats")) {
        return Promise.resolve({ ok: true, json: async () => ({ costoPorRevisar: 7 }) } as Response)
      }
      if (href.startsWith("/api/inventario/categorias")) {
        return Promise.resolve({ ok: true, json: async () => ({ grupos: gruposActuales }) } as Response)
      }
      if (href.startsWith("/api/proveedores")) return Promise.resolve({ ok: true, json: async () => [] } as Response)
      return Promise.resolve({ ok: true, json: async () => ({}) } as Response)
    })
    vi.stubGlobal("fetch", fetchMock)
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

  const urlsLista = () =>
    fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/inventario?"))

  it("muestra el margen en porcentaje y marca el margen de un costo de relleno", async () => {
    renderList()
    await waitFor(() => expect(screen.getAllByText("Cargador").length).toBeGreaterThan(0))
    expect(screen.getAllByText("233%").length).toBeGreaterThan(0)
    expect(screen.getAllByTitle("El costo parece no ser real: el margen tampoco").length).toBeGreaterThan(0)
  })

  it("el botón de costo por revisar filtra la lista y deja corregir el costo en la fila", async () => {
    renderList()
    const boton = await screen.findByRole("button", { name: /Costo por revisar \(7\)/ })
    fireEvent.click(boton)
    await waitFor(() => expect(urlsLista().some((u) => u.includes("costo=revisar"))).toBe(true))

    const corregir = await screen.findAllByRole("button", { name: "Corregir el costo" })
    fireEvent.click(corregir[0])
    const input = screen.getByRole("textbox", { name: "Costo" })
    fireEvent.change(input, { target: { value: "45000" } })
    fireEvent.submit(input.closest("form")!)

    await waitFor(() => {
      const put = fetchMock.mock.calls.find((c) => c[1]?.method === "PUT")
      expect(put?.[0]).toBe("/api/inventario/b")
      expect(JSON.parse(put![1].body)).toEqual({ precioCompra: 45000 })
    })
  })

  it.each([
    ["12.000", 12000],
    ["1.500,50", 1500.5],
  ])("lee el costo %s como lo escribe la gente, no mil veces más chico", async (texto, esperado) => {
    renderList()
    fireEvent.click(await screen.findByRole("button", { name: /Costo por revisar \(7\)/ }))
    fireEvent.click((await screen.findAllByRole("button", { name: "Corregir el costo" }))[0])
    const input = screen.getByRole("textbox", { name: "Costo" })
    fireEvent.change(input, { target: { value: texto } })
    fireEvent.submit(input.closest("form")!)

    await waitFor(() => {
      const put = fetchMock.mock.calls.find((c) => c[1]?.method === "PUT")
      expect(put && JSON.parse(put[1].body)).toEqual({ precioCompra: esperado })
    })
  })

  it("suelta el filtro de categoría cuando esa categoría deja de existir", async () => {
    renderList()
    const selector = (await screen.findAllByRole("combobox")).find((c) => c.textContent === "Todas las categorías")!
    fireEvent.keyDown(selector, { key: "ArrowDown" })
    fireEvent.click(await screen.findByRole("option", { name: "Pantallas" }))
    await waitFor(() => expect(urlsLista().at(-1)).toContain("categoria=Pantallas"))
    expect(selector).toHaveTextContent("Pantallas")

    // Se unifica con un nombre nuevo: la clave "pantalla" ya no existe.
    fireEvent.click(screen.getByRole("button", { name: /Unificar categorías \(1\)/ }))
    fireEvent.change(await screen.findByLabelText("Nombre final para Pantallas"), { target: { value: "Módulos" } })
    gruposActuales = [
      { clave: "modulo", etiqueta: "Módulos", total: 3, variantes: [{ nombre: "Módulos", cantidad: 3 }] },
    ]
    fireEvent.click(screen.getByRole("button", { name: "Unificar 3 ítems" }))

    // Sin esto el selector quedaba en blanco y la lista (y "Ajustar precios") tomaba todo el inventario.
    await waitFor(() => expect(selector).toHaveTextContent("Todas las categorías"))
    expect(urlsLista().at(-1)).not.toContain("categoria=")
  })

  it("ofrece unificar las categorías repetidas", async () => {
    renderList()
    expect(await screen.findByRole("button", { name: /Unificar categorías \(1\)/ })).toBeTruthy()
  })
})
