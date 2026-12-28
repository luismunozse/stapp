/** Carga en lista: los precios se leen como los escribe la gente y la ventana es un diálogo de verdad. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { SWRConfig } from "swr"
import { ModalProvider } from "@/contexts/modal-context"
import { InventarioBulkForm } from "@/components/inventario/inventario-bulk-form"

vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: { user: { id: "user-1", organizationId: "org-1", role: "ADMIN" } },
    status: "authenticated",
  }),
}))
vi.mock("@/hooks/use-tipos-dispositivo", () => ({
  useTiposDispositivo: () => ({
    tipos: [{ id: "t1", codigo: "CELULAR", nombre: "Celular", config: null }],
    loading: false,
  }),
}))

const KEY = "draft:v3:inventario-bulk-form:org-1:user-1:new"
const fila = (nombre: string, precioCompra = "", precioVenta = "") => ({ nombre, stock: "1", precioCompra, precioVenta, barcode: "" })

let proveedores: () => Response
const enviado = vi.fn()

function sembrar(rows: ReturnType<typeof fila>[]) {
  window.localStorage.setItem(KEY, JSON.stringify({
    version: 3,
    savedAt: Date.now(),
    data: {
      tipoDispositivo: "CELULAR", categoria: "Fundas", proveedorId: "",
      defaultStock: "1", defaultPrecioCompra: "", defaultPrecioVenta: "", rows,
    },
  }))
}

describe("InventarioBulkForm: plata y diálogo", () => {
  beforeEach(() => {
    window.localStorage.clear()
    enviado.mockReset()
    proveedores = () => ({ ok: true, status: 200, json: async () => [] }) as unknown as Response
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("bulk-create")) {
        enviado(JSON.parse(String(init!.body)).items)
        return { ok: true, status: 200, json: async () => ({ createdCount: 1, errors: [] }) } as Response
      }
      if (String(url).startsWith("/api/proveedores")) return proveedores()
      return { ok: true, status: 200, json: async () => ({ matches: [] }) } as unknown as Response
    }))
  })
  afterEach(() => vi.unstubAllGlobals())

  function abrir(onClose = vi.fn()) {
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
        <button type="button">abrir</button>
        <ModalProvider>
          <InventarioBulkForm onClose={onClose} onSuccess={vi.fn()} />
        </ModalProvider>
      </SWRConfig>,
    )
    return onClose
  }

  it("15.000 en una fila se crea como quince mil", async () => {
    sembrar([fila("Funda A")])
    abrir()
    await screen.findByDisplayValue("Funda A")
    fireEvent.change(screen.getByLabelText("Precio de compra del producto 1"), { target: { value: "1.500,50" } })
    fireEvent.change(screen.getByLabelText("Precio de venta del producto 1"), { target: { value: "15.000" } })
    fireEvent.click(screen.getByRole("button", { name: /Crear 1 producto$/ }))
    await waitFor(() => expect(enviado).toHaveBeenCalled())
    expect(enviado.mock.calls[0][0][0]).toMatchObject({ precioCompra: 1500.5, precioVenta: 15000 })
  })

  it("el precio por defecto con punto de miles llega igual a las filas", async () => {
    sembrar([fila("Funda A"), fila("Funda B", "", "900")])
    abrir()
    await screen.findByDisplayValue("Funda A")
    const porDefecto = screen.getByLabelText("Precio venta por defecto")
    for (const value of ["1", "15", "15.", "15.0", "15.00", "15.000"]) fireEvent.change(porDefecto, { target: { value } })
    expect(screen.getByLabelText("Precio de venta del producto 1")).toHaveValue("15.000")
    fireEvent.click(screen.getByRole("button", { name: /Crear 2 productos/ }))
    await waitFor(() => expect(enviado).toHaveBeenCalled())
    expect(enviado.mock.calls[0][0].map((i: { precioVenta: number }) => i.precioVenta)).toEqual([15000, 900])
  })

  it("un precio que no se entiende frena la carga en vez de guardarse en cero", async () => {
    sembrar([fila("Funda A")])
    abrir()
    await screen.findByDisplayValue("Funda A")
    fireEvent.change(screen.getByLabelText("Precio de venta del producto 1"), { target: { value: "1.2.3" } })
    fireEvent.click(screen.getByRole("button", { name: /Crear 1 producto$/ }))
    expect(await screen.findByText("Revisá los errores en las filas")).toBeInTheDocument()
    expect(enviado).not.toHaveBeenCalled()
  })

  it("es un diálogo con nombre, toma el foco y se cierra con Escape", async () => {
    const onClose = abrir()
    const dialogo = await screen.findByRole("dialog", { name: "Carga en lista" })
    await waitFor(() => expect(dialogo.contains(document.activeElement)).toBe(true))
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("el aviso de duplicados es otro diálogo: Escape lo cierra sin cerrar la carga", async () => {
    sembrar([fila("Funda A"), fila("Funda A")])
    const onClose = abrir()
    await screen.findAllByDisplayValue("Funda A")
    fireEvent.click(screen.getByRole("button", { name: /Crear 2 productos/ }))
    const aviso = await screen.findByRole("dialog", { name: "Posibles duplicados detectados" })
    expect(within(aviso).getAllByText("Funda A")).toHaveLength(2)
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Posibles duplicados detectados" })).toBeNull())
    expect(onClose).not.toHaveBeenCalled()
    expect(enviado).not.toHaveBeenCalled()
  })

  it("si los proveedores no cargan, lo dice", async () => {
    proveedores = () => ({ ok: false, status: 500, json: async () => ({ error: "x" }) }) as unknown as Response
    abrir()
    expect(await screen.findByText(/No pudimos cargar los proveedores/)).toBeInTheDocument()
  })
})
