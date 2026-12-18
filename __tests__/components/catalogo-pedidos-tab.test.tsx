/**
 * Pestaña "Pedidos" del catálogo: confirmar avisa por WhatsApp, cobrar lleva al
 * POS, cancelar devuelve el stock.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render as rtlRender, screen, fireEvent, waitFor, within } from "@testing-library/react"
import { SWRConfig } from "swr"
import type { ReactElement } from "react"

const { toastMock } = vi.hoisted(() => ({
  toastMock: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("sonner", () => ({ toast: toastMock }))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({
    formatPrice: (n: number) => `$${n}`,
    organizationName: "GuruTech",
    pais: "AR",
  }),
}))

import { CatalogoPedidosTab } from "@/components/catalogo/catalogo-pedidos-tab"

// Caché de SWR nueva por test: si no, un test ve los pedidos del anterior.
const render = (ui: ReactElement) =>
  rtlRender(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{ui}</SWRConfig>)

const pedido = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  numero: "COT-0063",
  estado: "nuevo",
  total: 1500,
  notas: null,
  creadoAt: new Date().toISOString(),
  confirmadoAt: null,
  reservaVenceAt: new Date(Date.now() + 5 * 3600_000).toISOString(),
  publicToken: "tok",
  cuponCodigo: null,
  cliente: { id: "cl1", nombre: "Ana", telefono: "3511234567", email: null },
  items: [{ id: "i1", descripcion: "Funda", cantidad: 2, precioUnitario: 750, inventarioId: "inv1", catalogoItemId: "cat1", varianteEtiqueta: null }],
  venta: null,
  ...over,
})

describe("CatalogoPedidosTab", () => {
  let fetchMock: ReturnType<typeof vi.fn>
  let lista: unknown[]
  let vencidosLista: unknown[]
  let aprobarOk: boolean
  let ventana: { location: { href: string }; close: ReturnType<typeof vi.fn> }

  beforeEach(() => {
    lista = [pedido()]
    vencidosLista = []
    aprobarOk = true
    toastMock.success.mockClear()
    toastMock.error.mockClear()
    ventana = { location: { href: "" }, close: vi.fn() }
    vi.spyOn(window, "open").mockReturnValue(ventana as any)
    fetchMock = vi.fn((url: unknown, init?: RequestInit) => {
      const href = String(url)
      if (href.startsWith("/api/catalogo/pedidos")) {
        const filtro = new URL(href, "http://x").searchParams.get("filtro")
        const pedidos = filtro === "vencidos" ? vencidosLista : lista
        return Promise.resolve({ ok: true, json: async () => ({ pedidos, nuevos: lista.length, vencidos: vencidosLista.length }) } as Response)
      }
      if (href.endsWith("/aprobar")) {
        return Promise.resolve({
          ok: aprobarOk,
          json: async () => (aprobarOk ? {} : { error: "Solo se pueden aprobar cotizaciones enviadas" }),
        } as Response)
      }
      if (init?.method === "PUT") return Promise.resolve({ ok: true, json: async () => ({ estado: "RECHAZADA" }) } as Response)
      return Promise.resolve({ ok: true, json: async () => ({}) } as Response)
    })
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("muestra el pedido nuevo con la reserva y avisa el contador", async () => {
    const onNuevos = vi.fn()
    render(<CatalogoPedidosTab onNuevos={onNuevos} />)
    const card = await screen.findByTestId("pedido-COT-0063")
    expect(within(card).getByText("Nuevo")).toBeTruthy()
    expect(within(card).getByText(/Reserva: vence en 5 h/)).toBeTruthy()
    expect(onNuevos).toHaveBeenCalledWith(1)
  })

  it("Confirmar y avisar acepta el pedido y abre WhatsApp al cliente con el mensaje", async () => {
    render(<CatalogoPedidosTab />)
    fireEvent.click(await screen.findByRole("button", { name: /Confirmar y avisar/ }))

    await waitFor(() => expect(ventana.location.href).toContain("https://wa.me/"))
    expect(fetchMock).toHaveBeenCalledWith("/api/cotizaciones/c1/aprobar", expect.objectContaining({ method: "POST" }))
    const texto = decodeURIComponent(ventana.location.href.split("text=")[1])
    expect(texto).toContain("Ana")
    expect(texto).toContain("COT-0063")
    expect(texto).toContain("• 2× Funda")
    expect(texto).toContain("GuruTech")
  })

  it("si el servidor rechaza la confirmación, cierra la ventana y avisa el error", async () => {
    aprobarOk = false
    render(<CatalogoPedidosTab />)
    fireEvent.click(await screen.findByRole("button", { name: /Confirmar y avisar/ }))
    await waitFor(() => expect(ventana.close).toHaveBeenCalled())
    expect(toastMock.error).toHaveBeenCalledWith("Solo se pueden aprobar cotizaciones enviadas")
  })

  it("Cobrar lleva al POS con el pedido, sin aceptarlo antes", async () => {
    render(<CatalogoPedidosTab />)
    const link = await screen.findByRole("link", { name: /Cobrar en el POS/ })
    expect(link.getAttribute("href")).toBe("/pos?pedido=c1")
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/aprobar"))).toBe(false)
  })

  it("Cancelar pide confirmación y rechaza el pedido", async () => {
    render(<CatalogoPedidosTab />)
    fireEvent.click(await screen.findByRole("button", { name: /^Cancelar$/ }))
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar pedido" }))
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/cotizaciones/c1",
        expect.objectContaining({ method: "PUT", body: JSON.stringify({ estado: "RECHAZADA" }) }),
      ),
    )
  })
})

describe("CatalogoPedidosTab — vencidos y sin precio", () => {
  let fetchMock: ReturnType<typeof vi.fn>
  let lista: unknown[]
  let vencidosLista: unknown[]

  beforeEach(() => {
    lista = [pedido()]
    vencidosLista = [
      pedido({ id: "v1", numero: "COT-0038", estado: "vencido", reservaVenceAt: null }),
      pedido({ id: "v2", numero: "COT-0039", estado: "vencido", reservaVenceAt: null }),
    ]
    toastMock.success.mockClear()
    toastMock.error.mockClear()
    fetchMock = vi.fn((url: unknown, init?: RequestInit) => {
      const href = String(url)
      if (href.startsWith("/api/catalogo/pedidos")) {
        const filtro = new URL(href, "http://x").searchParams.get("filtro")
        const pedidos = filtro === "vencidos" ? vencidosLista : lista
        return Promise.resolve({ ok: true, json: async () => ({ pedidos, nuevos: lista.length, vencidos: vencidosLista.length }) } as Response)
      }
      if (init?.method === "PUT") return Promise.resolve({ ok: true, json: async () => ({ estado: "RECHAZADA" }) } as Response)
      return Promise.resolve({ ok: true, json: async () => ({}) } as Response)
    })
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("el filtro Vencidos muestra cuántos hay y Cancelar todos los rechaza uno por uno", async () => {
    render(<CatalogoPedidosTab />)
    const boton = await screen.findByRole("button", { name: /^Vencidos/ })
    await waitFor(() => expect(boton).toHaveTextContent("Vencidos (2)"))
    fireEvent.click(boton)
    await screen.findByTestId("pedido-COT-0038")
    fireEvent.click(screen.getByRole("button", { name: "Cancelar todos" }))
    const dialogo = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"))
    expect(dialogo).toHaveTextContent("¿Cancelar 2 pedidos vencidos?")
    fireEvent.click(within(dialogo).getByRole("button", { name: "Cancelar todos" }))
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("2 pedidos vencidos cancelados."))
    const puts = fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "PUT").map(([u]) => u)
    expect(puts).toEqual(["/api/cotizaciones/v1", "/api/cotizaciones/v2"])
  })

  it("un producto sin precio se marca y avisa que hay que cargarlo en el POS", async () => {
    lista = [
      pedido({
        total: 0,
        items: [{ id: "i1", descripcion: "Módulo iPhone 16", cantidad: 1, precioUnitario: 0, inventarioId: "inv1", catalogoItemId: "cat1", varianteEtiqueta: null }],
      }),
    ]
    render(<CatalogoPedidosTab />)
    const card = await screen.findByTestId("pedido-COT-0063")
    expect(within(card).getByText("Sin precio")).toBeTruthy()
    expect(within(card).getByTestId("pedido-sin-precio")).toHaveTextContent(/cargalo en el POS/)
  })
})
