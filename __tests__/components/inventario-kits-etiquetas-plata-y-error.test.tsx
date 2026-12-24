// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, formatDate: (d: string) => d }),
}))
vi.mock("@/components/ui/page-shell", () => ({
  PageShell: ({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) => (
    <div>
      {actions}
      {children}
    </div>
  ),
}))
vi.mock("@/components/moneda/precio-en-moneda", () => ({
  PrecioEnMoneda: ({ monto }: { monto: number }) => <span>${monto}</span>,
}))
vi.mock("sonner", () => ({ toast: { warning: vi.fn(), error: vi.fn(), success: vi.fn() } }))

import KitsPage from "@/app/(dashboard)/inventario/kits/page"
import { KitDialog } from "@/components/inventario/kit-dialog"
import { LabelsPrintDialog } from "@/components/inventario/labels-print-dialog"

const respuesta = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status })

const KIT = {
  kit: {
    id: "k1", codigo: "K1", nombre: "Combo", stock: 0, stockReservado: 0,
    precioCompra: 0, precioVenta: 0, esKit: true, tipoKit: "ENSAMBLADO", imagenUrl: null,
  },
  componentes: [],
  costoCalculado: 0,
  explosionado: null,
}

function conSwr(ui: React.ReactElement) {
  return render(<SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false }}>{ui}</SWRConfig>)
}

describe("Kits y etiquetas: importes y errores de carga", () => {
  beforeEach(() => {
    localStorage.clear()
    Element.prototype.scrollIntoView = vi.fn()
    Element.prototype.hasPointerCapture = vi.fn(() => false)
  })
  afterEach(() => vi.unstubAllGlobals())

  async function crearKit(precio: string) {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === "POST") return Promise.resolve(respuesta({ id: "k9", nombre: "Combo" }))
      if (init?.method === "PATCH") return Promise.resolve(respuesta({ ok: true }))
      if (url.includes("/api/inventario/kits")) return Promise.resolve(respuesta({ data: [], total: 0 }))
      if (url.includes("/kit")) return Promise.resolve(respuesta(KIT))
      return Promise.resolve(respuesta({ data: [] }))
    })
    vi.stubGlobal("fetch", fetchMock)
    conSwr(<KitsPage />)
    fireEvent.click(screen.getByRole("button", { name: /Nuevo kit/ }))
    fireEvent.change(await screen.findByLabelText("Código *"), { target: { value: "K9" } })
    fireEvent.change(screen.getByLabelText("Nombre *"), { target: { value: "Combo" } })
    fireEvent.change(screen.getByLabelText("Precio de venta"), { target: { value: precio } })
    fireEvent.click(screen.getByRole("button", { name: "Crear kit" }))
    return () => fetchMock.mock.calls.find(([, init]) => init?.method === "POST")
  }

  it("nuevo kit: 15.000 es quince mil", async () => {
    const post = await crearKit("15.000")
    await waitFor(() => expect(post()).toBeTruthy())
    expect(JSON.parse(String(post()![1]!.body)).precioVenta).toBe(15000)
  })

  it("nuevo kit: un precio que no se entiende no se guarda como 0", async () => {
    const post = await crearKit("1.2.3")
    expect(await screen.findByText("Revisá el precio de venta: no se entiende el importe")).toBeInTheDocument()
    expect(post()).toBeUndefined()
  })

  it("kit: si la búsqueda de componentes falla no dice que no hay resultados", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string) =>
      Promise.resolve(
        url.includes("search=") ? respuesta({ error: "x" }, 500) : url.includes("/kit") ? respuesta(KIT) : respuesta({ data: [] })
      )
    ))
    render(<KitDialog open onOpenChange={() => {}} inventarioId="k1" inventarioNombre="Combo" />)
    fireEvent.change(await screen.findByLabelText("Agregar componente"), { target: { value: "pantalla" } })
    expect(await screen.findByText(/No pudimos cargar los ítems/, {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.queryByText("No hay ítems que coincidan")).not.toBeInTheDocument()
  })

  it("kit: si no carga, ofrece reintentar", async () => {
    let falla = true
    vi.stubGlobal("fetch", vi.fn((url: string) =>
      Promise.resolve(url.includes("/kit") ? (falla ? respuesta({ error: "x" }, 500) : respuesta(KIT)) : respuesta({ data: [] }))
    ))
    render(<KitDialog open onOpenChange={() => {}} inventarioId="k1" inventarioNombre="Combo" />)
    expect(await screen.findByText("No pudimos cargar el kit")).toBeInTheDocument()
    falla = false
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(await screen.findByLabelText("Agregar componente")).toBeInTheDocument()
  })

  it("etiquetas: si las plantillas fallan no dice que no hay plantillas", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string) =>
      Promise.resolve(url.includes("label-templates") ? respuesta({ error: "x" }, 500) : respuesta({ tamano: null }))
    ))
    conSwr(
      <LabelsPrintDialog open onOpenChange={() => {}} items={[{ id: "1", nombre: "Pantalla", codigo: "ABC", precioVenta: 1 }]} />
    )
    fireEvent.click(screen.getByRole("tab", { name: /ZPL/ }))
    expect(await screen.findByText("No pudimos cargar las plantillas")).toBeInTheDocument()
    expect(screen.queryByText(/No hay plantillas/)).not.toBeInTheDocument()
  })
})
