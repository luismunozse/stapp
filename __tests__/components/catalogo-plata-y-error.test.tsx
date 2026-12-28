// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"
import type { ReactElement } from "react"

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn() }))
vi.mock("sonner", () => ({ toast: toastMock }))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({
    formatPrice: (n: number) => `$${n}`,
    timezone: "America/Argentina/Buenos_Aires",
    organizationName: "Taller",
    pais: "AR",
  }),
}))
vi.mock("@/hooks/use-subscription", () => ({ useHasFeature: () => ({ hasFeature: true, loading: false }) }))
vi.mock("@/components/inventario/inventario-form", () => ({ InventarioForm: () => <div>Alta de inventario</div> }))

import { CatalogoItemDialog } from "@/components/catalogo/catalogo-item-dialog"
import { CatalogoVariantesEditor } from "@/components/catalogo/catalogo-variantes-editor"
import { CatalogoCuponesTab } from "@/components/catalogo/catalogo-cupones-tab"
import { CatalogoItemsTab } from "@/components/catalogo/catalogo-items-tab"
import { CatalogoCategoriasTab } from "@/components/catalogo/catalogo-categorias-tab"
import { CatalogoCarritosAbandonadosTab } from "@/components/catalogo/catalogo-carritos-abandonados-tab"
import { CatalogoPedidosTab } from "@/components/catalogo/catalogo-pedidos-tab"
import { CatalogoStatsCard } from "@/components/catalogo/catalogo-stats-card"
import { CatalogoCompartirTab } from "@/components/catalogo/catalogo-compartir-tab"
import { CatalogoImportInventarioDialog } from "@/components/catalogo/catalogo-import-inventario-dialog"
import { CatalogoPasarAInventarioDialog } from "@/components/catalogo/catalogo-pasar-a-inventario-dialog"

const ITEM = {
  id: "i1",
  tipo: "PRODUCTO",
  nombre: "Funda",
  descripcion: null,
  precio: 100,
  precio_hasta: null,
  precio_lista: null,
  imagen_url: null,
  imagenes: [],
  etiquetas: [],
  stock: 5,
  inventario_id: null,
  categoria_id: null,
  destacado: false,
  activo: true,
} as any

const responder = (cuerpo: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(cuerpo), { status }))

function stubFetch(leer: (url: string) => unknown = () => ({})) {
  const f = vi.fn((url: string, init?: RequestInit) => responder(init?.method ? { item: {} } : leer(String(url))))
  vi.stubGlobal("fetch", f)
  return () => {
    const llamada = f.mock.calls.find(([, init]) => init?.method === "PUT" || init?.method === "POST")
    return llamada ? JSON.parse(String(llamada[1]!.body)) : null
  }
}

const escribir = (campo: HTMLElement, texto: string) => fireEvent.change(campo, { target: { value: texto } })

describe("Catálogo: importes con punto de miles", () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => vi.unstubAllGlobals())

  it("producto: 15.000 es quince mil", async () => {
    const enviado = stubFetch()
    render(<CatalogoItemDialog item={ITEM} categorias={[]} open onClose={vi.fn()} onSaved={vi.fn()} />)
    escribir(screen.getByLabelText("Precio"), "15.000")
    fireEvent.click(screen.getByRole("button", { name: /Más opciones/ }))
    escribir(screen.getByLabelText("Precio anterior"), "20.000")
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }))
    await waitFor(() => expect(enviado()).toMatchObject({ precio: 15000, precio_lista: 20000, precio_hasta: null }))
  })

  it("producto: un precio que no se entiende no se guarda", async () => {
    const enviado = stubFetch()
    render(<CatalogoItemDialog item={ITEM} categorias={[]} open onClose={vi.fn()} onSaved={vi.fn()} />)
    escribir(screen.getByLabelText("Precio"), "1.2.3")
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }))
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith(expect.stringMatching(/precio/i)))
    expect(enviado()).toBeNull()
  })

  it("variante: 15.000 es quince mil", async () => {
    const enviado = stubFetch(() => ({ variantes: [] }))
    render(<CatalogoVariantesEditor itemId="i1" />)
    fireEvent.click(screen.getByRole("button", { name: "Agregar" }))
    escribir(screen.getByLabelText(/^Etiqueta/), "Negro")
    escribir(screen.getByLabelText(/^Precio/), "15.000")
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(enviado()).toMatchObject({ precio: 15000 }))
  })

  it("cupón de monto fijo: valor y compra mínima en miles", async () => {
    const enviado = stubFetch(() => ({ cupones: [] }))
    render(<CatalogoCuponesTab />)
    fireEvent.click(screen.getByRole("button", { name: "Nuevo cupón" }))
    escribir(screen.getByLabelText(/^Código/), "VERANO")
    escribir(screen.getByLabelText(/^Tipo/), "monto")
    escribir(screen.getByLabelText(/^Valor/), "5.000")
    escribir(screen.getByLabelText(/^Compra mínima/), "20.000")
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(enviado()).toMatchObject({ tipo: "monto", valor: 5000, min_compra: 20000 }))
  })

  it("precio editado en la lista: 15.000 es quince mil", async () => {
    const enviado = stubFetch((url) =>
      url.startsWith("/api/catalogo/items?") ? { items: [ITEM], total: 1, totalPages: 1 } : { categorias: [] },
    )
    render(<CatalogoItemsTab />)
    fireEvent.click(await screen.findByRole("button", { name: "Vista lista" }))
    fireEvent.click(screen.getByRole("button", { name: "Editar precio de Funda" }))
    const campo = screen.getByLabelText("Editar precio de Funda")
    escribir(campo, "15.000")
    fireEvent.keyDown(campo, { key: "Enter" })
    await waitFor(() => expect(enviado()).toEqual({ precio: 15000 }))
  })
})

describe("Catálogo: selección", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("al buscar se suelta lo marcado, para no eliminar lo que no se ve", async () => {
    stubFetch((url) =>
      url.startsWith("/api/catalogo/items?") ? { items: [ITEM], total: 1, totalPages: 1 } : { categorias: [] },
    )
    render(<CatalogoItemsTab />)
    fireEvent.click(await screen.findByRole("button", { name: /^Seleccionar 1 visible/ }))
    expect(screen.getByText("1 seleccionado")).toBeInTheDocument()
    escribir(screen.getByPlaceholderText(/Buscar producto/), "vidrio")
    await waitFor(() => expect(screen.queryByText("1 seleccionado")).not.toBeInTheDocument())
  })
})

describe("Catálogo: un error de carga no se muestra como vacío", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal("fetch", vi.fn(() => responder({ error: "Error interno" }, 500)))
  })
  afterEach(() => vi.unstubAllGlobals())

  const sinCache = (ui: ReactElement) => (
    <SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false }}>{ui}</SWRConfig>
  )

  const casos: Array<[string, ReactElement, string, RegExp]> = [
    ["productos", <CatalogoItemsTab key="i" />, "los productos del catálogo", /Tu catálogo está vacío/],
    ["categorías", <CatalogoCategoriasTab key="c" />, "las categorías", /Sin categorías/],
    ["cupones", <CatalogoCuponesTab key="q" />, "los cupones", /Sin cupones/],
    ["carritos", <CatalogoCarritosAbandonadosTab key="a" urlPublica="https://stapp.com.ar/catalogo/taller" />, "los carritos abandonados", /No hay carritos/],
    ["pedidos", <CatalogoPedidosTab key="p" />, "los pedidos", /No hay pedidos/],
    ["estadísticas", <CatalogoStatsCard key="s" />, "las estadísticas", /No hay datos disponibles/],
    ["variantes", <CatalogoVariantesEditor key="v" itemId="i1" />, "las variantes", /Sin variantes/],
    ["mi tienda", <CatalogoCompartirTab key="t" />, "los datos de tu tienda", /Catálogo desactivado/],
    [
      "traer del inventario",
      <CatalogoImportInventarioDialog key="m" open onClose={vi.fn()} onImported={vi.fn()} categorias={[]} />,
      "el inventario",
      /Sin (items|ítems) en (el )?inventario|Todavía no hay/,
    ],
    [
      "pasar a inventario",
      <CatalogoPasarAInventarioDialog key="r" item={ITEM} onClose={vi.fn()} onDone={vi.fn()} />,
      "las variantes del producto",
      /Alta de inventario/,
    ],
  ]

  it.each(casos)("%s", async (_nombre, ui, que, vacio) => {
    render(sinCache(ui))
    expect((await screen.findAllByText(`No pudimos cargar ${que}`)).length).toBeGreaterThan(0)
    expect(screen.queryByText(vacio)).not.toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: "Reintentar" }).length).toBeGreaterThan(0)
  })
})
