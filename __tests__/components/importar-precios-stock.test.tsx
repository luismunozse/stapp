/**
 * Columna de stock de "Actualizar precios y stock" (importar-precios/page.tsx).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"
import ImportarPreciosPage from "@/app/(dashboard)/inventario/importar-precios/page"

const { pushMock, toastMock } = vi.hoisted(() => ({
  pushMock: vi.fn(),
  toastMock: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/inventario/importar-precios",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("sonner", () => ({ toast: toastMock }))
vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: { user: { id: "user-1", organizationId: "org-1", role: "ADMIN" } },
    status: "authenticated",
  }),
}))

const KEY = "draft:v3:importar-precios:org-1:user-1:new"
const SHEETS = [
  {
    name: "Lista",
    totalRows: 2,
    rows: [
      ["SKU", "Desc", "Venta", "Cantidad"],
      ["B1", "Producto B", "2", "10"],
    ],
  },
]

const PREVIEW = {
  summary: { totalRows: 1, matched: 1, sinCambios: 0, unmatched: 0, errors: 0, stockBloqueados: 1 },
  updates: [
    {
      id: "inv-1",
      codigo: "B1",
      nombre: "Producto B",
      precioCompraActual: 1,
      precioVentaActual: 2,
      precioCompraNuevo: null,
      precioVentaNuevo: null,
      stockExcel: 10,
      stockActual: 5,
      stockNuevo: 15,
      stockBloqueo: null,
      cambia: true,
    },
    {
      id: "inv-2",
      codigo: "B2",
      nombre: "Celular",
      precioCompraActual: 1,
      precioVentaActual: 2,
      precioCompraNuevo: null,
      precioVentaNuevo: null,
      stockExcel: 3,
      stockActual: 1,
      stockNuevo: null,
      stockBloqueo: "Usa números de serie: el stock se carga con las series",
      cambia: false,
    },
  ],
  unmatched: [],
  errors: [],
}

function seedDraft(overrides: Record<string, unknown>) {
  window.localStorage.setItem(
    KEY,
    JSON.stringify({
      version: 3,
      savedAt: Date.now(),
      data: {
        selectedSheet: "Lista",
        headerRow: 0,
        mapping: { codigo: 0, nombre: 1, stock: 3 },
        onlyIncrease: false,
        motivo: "",
        teniaExclusiones: false,
        ...overrides,
      },
    }),
  )
}

async function llegarAlMapeo() {
  render(
    <ModalProvider>
      <ImportarPreciosPage />
    </ModalProvider>,
  )
  await screen.findByText(/se restauró un borrador no guardado/i)
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  const file = new File(["x"], "stock.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } })
  })
  await screen.findByText("Hoja y fila de encabezados")
  fireEvent.click(screen.getByRole("button", { name: "Continuar" }))
  await screen.findByText("Mapear columnas")
}

describe("ImportarPreciosPage — stock", () => {
  let fetchMock: ReturnType<typeof vi.fn>
  let executeResponse: Record<string, unknown>
  /** Reemplaza la respuesta de execute para simular un corte. */
  let executeCortado: (() => Promise<Response>) | null

  beforeEach(() => {
    window.localStorage.clear()
    pushMock.mockClear()
    Object.values(toastMock).forEach((f) => f.mockClear())
    executeResponse = { updated: 0, stockActualizados: 1, stockErrores: [], stockSaltados: [] }
    executeCortado = null
    fetchMock = vi.fn((url: unknown) => {
      const href = String(url)
      if (href.includes("/precios/parse")) {
        return Promise.resolve({ ok: true, json: async () => ({ sheets: SHEETS }) } as Response)
      }
      if (href.includes("/precios/preview")) {
        return Promise.resolve({ ok: true, json: async () => PREVIEW } as Response)
      }
      if (href.includes("/precios/execute")) {
        if (executeCortado) return executeCortado()
        return Promise.resolve({ ok: true, json: async () => executeResponse } as Response)
      }
      return Promise.resolve({ ok: true, json: async () => ({}) } as unknown as Response)
    })
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function bodyOf(path: string) {
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes(path))
    return call ? JSON.parse((call[1] as RequestInit).body as string) : null
  }

  it("no deja ver los cambios sin elegir si el stock se suma o reemplaza", async () => {
    seedDraft({})
    await llegarAlMapeo()
    expect(screen.getByText(/qué significa el número de stock/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /ver cambios/i }))
    expect(toastMock.error).toHaveBeenCalledWith(expect.stringMatching(/suma o reemplaza/))
    expect(bodyOf("/precios/preview")).toBeNull()
  })

  it("manda el modo, muestra el stock nuevo y aplica la cantidad del Excel", async () => {
    seedDraft({})
    await llegarAlMapeo()
    fireEvent.click(screen.getByRole("radio", { name: /lo que entra/i }))
    fireEvent.click(screen.getByRole("button", { name: /ver cambios/i }))

    await screen.findByRole("columnheader", { name: "Stock nuevo" })
    expect(bodyOf("/precios/preview").options).toEqual({ onlyIncreasePrices: false, stockModo: "sumar" })
    expect(screen.getByText("15")).toBeInTheDocument()
    // El producto con series no entra en la tabla: va al aviso.
    expect(screen.getByText(/stock que no se cambia \(1\)/i)).toBeInTheDocument()
    expect(screen.getByText(/usa números de serie/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /aplicar 1 cambio/i }))
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/inventario"))
    expect(bodyOf("/precios/execute")).toEqual({
      updates: [{ id: "inv-1", precioCompraNuevo: null, precioVentaNuevo: null, stockValor: 10 }],
      stockModo: "sumar",
    })
  })

  it.each<[string, () => Promise<Response>]>([
    ["se corta la conexión", () => Promise.reject(new TypeError("Failed to fetch"))],
    [
      "la respuesta no es JSON (se agotó el tiempo)",
      () => Promise.resolve({ ok: false, status: 504, json: async () => JSON.parse("<html>") } as unknown as Response),
    ],
  ])("al sumar stock, si %s no deja reintentar a ciegas", async (_caso, respuesta) => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    seedDraft({ stockModo: "sumar" })
    await llegarAlMapeo()
    fireEvent.click(screen.getByRole("button", { name: /ver cambios/i }))
    const aplicar = await screen.findByRole("button", { name: /aplicar 1 cambio/i })
    executeCortado = respuesta
    fireEvent.click(aplicar)

    expect(await screen.findByText(/no sabemos si el stock llegó a sumarse/i)).toBeInTheDocument()
    // Otro clic lo sumaría dos veces.
    expect(screen.getByRole("button", { name: /aplicar 1 cambio/i })).toBeDisabled()
    expect(pushMock).not.toHaveBeenCalled()
  })

  it("al reemplazar stock, un corte deja reintentar: repetirlo da lo mismo", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    seedDraft({ stockModo: "reemplazar" })
    await llegarAlMapeo()
    fireEvent.click(screen.getByRole("button", { name: /ver cambios/i }))
    const aplicar = await screen.findByRole("button", { name: /aplicar 1 cambio/i })
    executeCortado = () => Promise.reject(new TypeError("Failed to fetch"))
    fireEvent.click(aplicar)

    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("Error al aplicar cambios"))
    expect(screen.queryByText(/no sabemos si el stock/i)).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: /aplicar 1 cambio/i })).toBeEnabled()
  })

  it("se queda en la pantalla y lista los productos cuyo stock falló", async () => {
    seedDraft({ stockModo: "reemplazar" })
    executeResponse = {
      updated: 0,
      stockActualizados: 0,
      stockSaltados: [],
      stockErrores: [{ id: "inv-1", codigo: "B1", message: "No hay stock suficiente en el depósito de tu sucursal" }],
    }
    await llegarAlMapeo()
    // El modo vuelve con el borrador.
    expect(screen.getByRole("radio", { name: /el stock total/i })).toBeChecked()
    fireEvent.click(screen.getByRole("button", { name: /ver cambios/i }))
    fireEvent.click(await screen.findByRole("button", { name: /aplicar 1 cambio/i }))

    expect(await screen.findByText(/no hay stock suficiente en el depósito/i)).toBeInTheDocument()
    expect(toastMock.warning).toHaveBeenCalled()
    expect(pushMock).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: /aplicar 1 cambio/i })).toBeDisabled()
  })
})
