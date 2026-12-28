import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { resolverConfigMoneda } from "@/lib/currency/config-moneda"

// Auditoría 2026-12-09, 3.15: la orden de compra va en moneda local. Al
// vincular un artículo cuyo costo está en USD se precargaba el número en
// divisa: USD 10 entraba como $10.

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, formatDate: (d: string) => d }),
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showWarning: vi.fn(), confirm: vi.fn() }),
}))
vi.mock("@/components/inventario/inventario-form", () => ({ InventarioForm: () => null }))

const useMonedaMock = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/use-moneda", () => ({ useMoneda: useMonedaMock }))

import { OrdenCompraForm } from "@/components/ordenes-compra/orden-compra-form"

const CONFIG = {
  ...resolverConfigMoneda({ multimoneda_habilitada: true, moneda_extranjera: "USD" } as any, "AR"),
  habilitada: true,
  redondeoConversion: 0,
}
const TC_OK = { disponible: true, valor: 1200, fuente: "MANUAL", estado: "manual" }

function mockFetch(resultado: Record<string, unknown>) {
  const fn = vi.fn(async (url: string) => {
    if (url.startsWith("/api/proveedores")) return { ok: true, status: 200, json: async () => ({ data: [] }) }
    if (url.startsWith("/api/inventario/search")) return { ok: true, status: 200, json: async () => [resultado] }
    if (url.startsWith("/api/ordenes-compra")) return { ok: true, status: 201, json: async () => ({ id: "oc1" }) }
    return { ok: true, status: 200, json: async () => ({}) }
  })
  vi.stubGlobal("fetch", fn)
  return fn
}

const EN_USD = { id: "i1", codigo: "PAN001", nombre: "Pantalla importada", stock: 1, precioCompra: 10, moneda: "USD" }

async function vincular(nombre: string) {
  fireEvent.click(screen.getAllByText(/agregar ítem/i)[0])
  const input = await screen.findByPlaceholderText(/buscar o escribir/i)
  fireEvent.change(input, { target: { value: "pantalla" } })
  fireEvent.mouseDown(await screen.findByText(nombre, {}, { timeout: 2000 }))
  expect(await screen.findByText(/PAN001/)).toBeInTheDocument()
}

async function precioEnviado(fetchFn: ReturnType<typeof mockFetch>): Promise<number> {
  fireEvent.click(screen.getByText(/crear oc/i))
  let precio = Number.NaN
  await waitFor(() => {
    const post = fetchFn.mock.calls.find(
      ([u, init]: any[]) => String(u).startsWith("/api/ordenes-compra") && init?.method === "POST"
    ) as any[] | undefined
    expect(post).toBeTruthy()
    precio = JSON.parse(post![1].body as string).items[0].precioUnitario
  })
  return precio
}

describe("OrdenCompraForm — artículo con costo en divisa", () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    useMonedaMock.mockReset()
  })

  it("precarga el costo pasado a moneda local: USD 10 a 1200 = 12000", async () => {
    useMonedaMock.mockReturnValue({ config: CONFIG, tipoCambio: TC_OK })
    const fetchFn = mockFetch(EN_USD)
    render(<OrdenCompraForm onClose={vi.fn()} onCreated={vi.fn()} />)

    await vincular("Pantalla importada")

    await waitFor(() => expect(screen.getByDisplayValue("12.000")).toBeInTheDocument())
    expect(await precioEnviado(fetchFn)).toBe(12000)
  })

  it("sin cotización no precarga el número en divisa: el precio queda para completar", async () => {
    useMonedaMock.mockReturnValue({ config: CONFIG, tipoCambio: { disponible: false, motivo: "sin_cotizacion" } })
    const fetchFn = mockFetch(EN_USD)
    render(<OrdenCompraForm onClose={vi.fn()} onCreated={vi.fn()} />)

    await vincular("Pantalla importada")

    expect(screen.queryByDisplayValue("10")).not.toBeInTheDocument()
    expect(await precioEnviado(fetchFn)).toBe(0)
  })

  it("un artículo en moneda local se precarga tal cual aunque la cotización no haya cargado", async () => {
    useMonedaMock.mockReturnValue({ config: undefined, tipoCambio: undefined })
    const fetchFn = mockFetch({ ...EN_USD, nombre: "Pantalla nacional", precioCompra: 2000, moneda: null })
    render(<OrdenCompraForm onClose={vi.fn()} onCreated={vi.fn()} />)

    await vincular("Pantalla nacional")

    await waitFor(() => expect(screen.getByDisplayValue("2.000")).toBeInTheDocument())
    expect(await precioEnviado(fetchFn)).toBe(2000)
  })
})
