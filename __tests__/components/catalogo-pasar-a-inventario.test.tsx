/**
 * "Pasar a inventario" de un producto cargado directo en el catálogo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"

const { formProps, toastMock } = vi.hoisted(() => ({
  formProps: { current: null as any },
  toastMock: { success: vi.fn(), error: vi.fn() },
}))

// El alta de inventario se prueba aparte: acá importa qué recibe y qué pasa al guardar.
vi.mock("@/components/inventario/inventario-form", () => ({
  InventarioForm: (props: any) => {
    formProps.current = props
    return <div data-testid="inventario-form">{props.prefill?.nombre}</div>
  },
}))
vi.mock("sonner", () => ({ toast: toastMock }))

import { CatalogoPasarAInventarioDialog } from "@/components/catalogo/catalogo-pasar-a-inventario-dialog"

const ITEM = {
  id: "cat-1",
  tipo: "PRODUCTO",
  nombre: "Funda iPhone",
  precio: "15000",
  stock: 4,
  inventario_id: null,
} as any

describe("CatalogoPasarAInventarioDialog", () => {
  let fetchMock: ReturnType<typeof vi.fn>
  let variantes: unknown[]
  let putOk: boolean[]

  beforeEach(() => {
    formProps.current = null
    variantes = []
    putOk = [true]
    toastMock.success.mockClear()
    fetchMock = vi.fn((url: unknown, init?: RequestInit) => {
      const href = String(url)
      if (href.endsWith("/variantes")) {
        return Promise.resolve({ ok: true, json: async () => ({ variantes }) } as Response)
      }
      if (init?.method === "PUT") {
        const ok = putOk.length > 1 ? putOk.shift()! : putOk[0]
        return Promise.resolve({
          ok,
          json: async () => (ok ? { item: {} } : { error: "Item no encontrado" }),
        } as Response)
      }
      return Promise.resolve({ ok: true, json: async () => ({}) } as Response)
    })
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => vi.unstubAllGlobals())

  it("abre el alta de inventario con el nombre, el precio y el stock del catálogo y vincula al guardar", async () => {
    const onDone = vi.fn()
    render(<CatalogoPasarAInventarioDialog item={ITEM} onClose={vi.fn()} onDone={onDone} />)
    await screen.findByTestId("inventario-form")
    expect(formProps.current.prefill).toEqual({ nombre: "Funda iPhone", precioVenta: 15000, stock: 4 })

    formProps.current.onSuccess({ id: "inv-9", codigo: "ACC-001", nombre: "Funda iPhone" })
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    const put = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "PUT")!
    expect(put[0]).toBe("/api/catalogo/items/cat-1")
    expect(JSON.parse((put[1] as RequestInit).body as string)).toEqual({ inventario_id: "inv-9" })
    expect(toastMock.success).toHaveBeenCalledWith(expect.stringMatching(/POS/))
  })

  it("con el alta abierta no suma la X de la ventana: el formulario trae la suya", async () => {
    render(<CatalogoPasarAInventarioDialog item={ITEM} onClose={vi.fn()} onDone={vi.fn()} />)
    await screen.findByTestId("inventario-form")
    expect(screen.queryByRole("button", { name: "Cerrar" })).toBeNull()
  })

  it("arranca en 0 un producto sin precio ni control de stock", async () => {
    render(
      <CatalogoPasarAInventarioDialog item={{ ...ITEM, precio: null, stock: null }} onClose={vi.fn()} onDone={vi.fn()} />
    )
    await screen.findByTestId("inventario-form")
    expect(formProps.current.prefill).toEqual({ nombre: "Funda iPhone", precioVenta: 0, stock: 0 })
  })

  it("no pasa un producto con variantes", async () => {
    variantes = [{ id: "v1", activo: true }, { id: "v2", activo: true }, { id: "v3", activo: false }]
    render(<CatalogoPasarAInventarioDialog item={ITEM} onClose={vi.fn()} onDone={vi.fn()} />)
    expect(await screen.findByText("Este producto tiene variantes")).toBeInTheDocument()
    expect(screen.getByText(/tiene 2 variantes/)).toBeInTheDocument()
    expect(screen.queryByTestId("inventario-form")).toBeNull()
  })

  it("si el vínculo falla, deja reintentar solo el vínculo", async () => {
    putOk = [false, true]
    const onDone = vi.fn()
    render(<CatalogoPasarAInventarioDialog item={ITEM} onClose={vi.fn()} onDone={onDone} />)
    await screen.findByTestId("inventario-form")
    formProps.current.onSuccess({ id: "inv-9", codigo: "ACC-001", nombre: "Funda iPhone" })

    expect(await screen.findByText("Falta vincularlo al catálogo")).toBeInTheDocument()
    expect(screen.getByText(/ACC-001/)).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    const puts = fetchMock.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === "PUT")
    expect(puts).toHaveLength(2)
  })
})
