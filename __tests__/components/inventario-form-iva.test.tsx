/**
 * Tasa de IVA por producto en el formulario: el select aparece solo si el negocio lo usa
 * (ivaPorProductoVisible) y, oculto, un guardado no pisa la tasa que el producto ya tiene.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react"
import { SWRConfig } from "swr"
import { InventarioForm } from "@/components/inventario/inventario-form"
import type { Inventario } from "@/types"

const { useMonedaMock, useCurrencyMock, confirmMock, showErrorMock, showWarningMock } = vi.hoisted(() => ({
  useMonedaMock: vi.fn(),
  useCurrencyMock: vi.fn(),
  confirmMock: vi.fn(),
  showErrorMock: vi.fn(),
  showWarningMock: vi.fn(),
}))

vi.mock("@/hooks/use-moneda", () => ({ useMoneda: useMonedaMock }))
vi.mock("@/contexts/currency-context", () => ({ useCurrency: useCurrencyMock }))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({
    confirm: confirmMock,
    alert: vi.fn().mockResolvedValue(undefined),
    showSuccess: vi.fn().mockResolvedValue(undefined),
    showError: showErrorMock,
    showWarning: showWarningMock,
    showInfo: vi.fn().mockResolvedValue(undefined),
  }),
}))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "user-1", organizationId: "org-1", role: "ADMIN" } }, status: "authenticated" }),
}))
vi.mock("@/hooks/use-tipos-dispositivo", () => ({
  useTiposDispositivo: () => ({
    tipos: [{ id: "t1", codigo: "CELULAR", nombre: "Celular", config: null }],
    loading: false,
    error: null,
    refetch: vi.fn(),
  }),
}))

const CONFIG = {
  monedaLocal: "ARS",
  monedaExtranjera: "USD",
  habilitada: false,
  fuentesDisponibles: ["MANUAL"],
  fuente: "MANUAL",
  tipoCambioManual: null,
  tipoCambioReferencia: null,
  referenciaEn: null,
  redondeoConversion: 10,
  aceptaUsdEfectivo: false,
  vueltoMonedaDefault: "LOCAL",
}

function setContexto(over: Record<string, unknown> = {}) {
  useCurrencyMock.mockReturnValue({
    formatPrice: (n: number) => `ARS ${n}`,
    pais: "AR",
    ivaPorProductoVisible: true,
    ivaTasaNegocio: 21,
    ...over,
  })
}

const item = (over: Record<string, unknown> = {}) =>
  ({
    id: "i1",
    codigo: "CEL-0001",
    nombre: "Pantalla",
    categoria: "Pantallas",
    tipoDispositivo: "CELULAR",
    stock: 4,
    stockReservado: 0,
    precioCompra: 36000,
    precioVenta: 60000,
    proveedorId: null,
    moneda: null,
    ...over,
  }) as unknown as Inventario

interface Llamada {
  url: string
  method: string
  body: any
}

describe("InventarioForm: tasa de IVA del producto", () => {
  let llamadas: Llamada[]
  const onSuccess = vi.fn()

  const json = (status: number, body: unknown) =>
    Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body } as Response)
  const envio = (method: string, prefijo: string) => llamadas.find((l) => l.method === method && l.url.startsWith(prefijo))

  beforeEach(() => {
    vi.clearAllMocks()
    // jsdom no implementa estos métodos y el listado de Radix los usa al abrirse.
    Element.prototype.scrollIntoView = vi.fn()
    Element.prototype.hasPointerCapture = vi.fn(() => false)
    Element.prototype.releasePointerCapture = vi.fn()
    window.localStorage.clear()
    useMonedaMock.mockReturnValue({ config: CONFIG, tipoCambio: { disponible: false }, itemsEnDivisa: null, isLoading: false, mutate: vi.fn() })
    setContexto()
    llamadas = []
    confirmMock.mockResolvedValue(true)
    vi.stubGlobal(
      "fetch",
      vi.fn((url: unknown, init?: RequestInit) => {
        const href = String(url)
        const method = init?.method ?? "GET"
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body
        llamadas.push({ url: href, method, body })
        if (href.includes("/api/inventario/next-code")) return json(200, { codigo: "CEL-0009" })
        if (href.includes("/api/depositos")) return json(200, { data: [] })
        if (href.includes("/api/inventario/check-duplicate")) return json(200, { matches: [] })
        if (href === "/api/inventario" && method === "POST") return json(200, { id: "nuevo", codigo: "CEL-0009", nombre: "Pantalla" })
        if (href.startsWith("/api/inventario/") && method === "PUT") return json(200, { id: "i1" })
        return json(200, [])
      })
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function renderForm(props: Partial<React.ComponentProps<typeof InventarioForm>> = {}) {
    return render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <InventarioForm onClose={vi.fn()} onSuccess={onSuccess} {...props} />
      </SWRConfig>
    )
  }

  const guardar = () => screen.getByRole("button", { name: "Guardar" })

  it("con ivaPorProductoVisible muestra el select con la tasa del negocio y las del país", async () => {
    renderForm({ item: item() })
    const trigger = screen.getByLabelText("IVA")
    expect(trigger).toHaveTextContent("Usa la del negocio (21%)")

    fireEvent.keyDown(trigger, { key: "Enter" })
    const lista = await screen.findByRole("listbox")
    expect(within(lista).getByRole("option", { name: "0% (Sin IVA)" })).toBeInTheDocument()
    expect(within(lista).getByRole("option", { name: "10,5%" })).toBeInTheDocument()
    expect(within(lista).getByRole("option", { name: "21%" })).toBeInTheDocument()
    expect(within(lista).getByRole("option", { name: "27%" })).toBeInTheDocument()
  })

  it("el texto de la tasa del negocio usa coma decimal", () => {
    setContexto({ ivaTasaNegocio: 10.5 })
    renderForm({ item: item() })
    expect(screen.getByLabelText("IVA")).toHaveTextContent("Usa la del negocio (10,5%)")
  })

  it("sin ivaPorProductoVisible no muestra el select", () => {
    setContexto({ ivaPorProductoVisible: false })
    renderForm({ item: item({ ivaTasa: 10.5 }) })
    expect(screen.queryByLabelText("IVA")).not.toBeInTheDocument()
  })

  it("oculto, un PUT no manda la tasa y no pisa la guardada", async () => {
    setContexto({ ivaPorProductoVisible: false })
    renderForm({ item: item({ ivaTasa: 10.5 }) })
    await waitFor(() => expect(guardar()).not.toBeDisabled())
    fireEvent.click(guardar())
    await waitFor(() => expect(envio("PUT", "/api/inventario/i1")).toBeDefined())
    expect(envio("PUT", "/api/inventario/i1")!.body).not.toHaveProperty("ivaTasa")
  })

  it("visible pero sin tocar, el PUT tampoco manda la tasa", async () => {
    renderForm({ item: item({ ivaTasa: 10.5 }) })
    expect(screen.getByLabelText("IVA")).toHaveTextContent("10,5%")
    await waitFor(() => expect(guardar()).not.toBeDisabled())
    fireEvent.click(guardar())
    await waitFor(() => expect(envio("PUT", "/api/inventario/i1")).toBeDefined())
    expect(envio("PUT", "/api/inventario/i1")!.body).not.toHaveProperty("ivaTasa")
  })

  it("al elegir una tasa el PUT la manda", async () => {
    renderForm({ item: item() })
    fireEvent.keyDown(screen.getByLabelText("IVA"), { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name: "10,5%" }))
    await waitFor(() => expect(screen.getByLabelText("IVA")).toHaveTextContent("10,5%"))
    await waitFor(() => expect(guardar()).not.toBeDisabled())
    fireEvent.click(guardar())
    await waitFor(() => expect(envio("PUT", "/api/inventario/i1")).toBeDefined())
    expect(envio("PUT", "/api/inventario/i1")!.body.ivaTasa).toBe(10.5)
  })

  it("volver a Usa la del negocio manda null", async () => {
    renderForm({ item: item({ ivaTasa: 10.5 }) })
    fireEvent.keyDown(screen.getByLabelText("IVA"), { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name: "Usa la del negocio (21%)" }))
    await waitFor(() => expect(guardar()).not.toBeDisabled())
    fireEvent.click(guardar())
    await waitFor(() => expect(envio("PUT", "/api/inventario/i1")).toBeDefined())
    expect(envio("PUT", "/api/inventario/i1")!.body.ivaTasa).toBeNull()
  })
})
