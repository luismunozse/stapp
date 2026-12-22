/**
 * Tasas de IVA que usa el negocio (migración 452) en Configuración → IVA y ARCA.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"

const ctx = {
  refreshConfig: vi.fn(),
  ivaTasasNegocio: null as number[] | null,
  ivaPorProductoVisible: false,
}
vi.mock("@/contexts/currency-context", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/contexts/currency-context")>()
  return { ...real, useCurrency: () => ({ ...real.useCurrency(), ...ctx }) }
})

const mockFetch = vi.fn()
global.fetch = mockFetch as unknown as typeof fetch

function configResponse(overrides: Record<string, any> = {}) {
  return {
    nombreEmpresa: "Taller Test", pais: "AR", moneda: "ARS",
    zonaHoraria: "America/Argentina/Buenos_Aires",
    ivaRegimen: "INCLUIDO", ivaTasa: 21, redondeoEfectivo: 0,
    ...overrides,
  }
}

async function renderForm() {
  const { ConfiguracionForm } = await import("@/components/configuracion/configuracion-form")
  render(<ModalProvider><ConfiguracionForm initialTab="facturacion" /></ModalProvider>)
}

const casilla = (nombre: string) => screen.findByRole("checkbox", { name: nombre })

function putBody() {
  const putCall = mockFetch.mock.calls.find(([, init]) => init?.method === "PUT")!
  return JSON.parse(putCall[1].body as string)
}

async function guardar() {
  fireEvent.click(screen.getByRole("button", { name: /Guardar Cambios/i }))
  await waitFor(() => {
    expect(mockFetch.mock.calls.find(([, init]) => init?.method === "PUT")).toBeDefined()
  })
}

describe("ConfiguracionForm: tasas de IVA que usa el negocio", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ctx.ivaTasasNegocio = null
    ctx.ivaPorProductoVisible = false
    mockFetch.mockResolvedValue({ ok: true, json: async () => configResponse() })
  })

  it("muestra las tasas del país marcadas según las del negocio", async () => {
    ctx.ivaTasasNegocio = [10.5, 21]
    await renderForm()
    expect(await casilla("21%")).toBeChecked()
    expect(await casilla("10,5%")).toBeChecked()
    expect(await casilla("27%")).not.toBeChecked()
    expect(await casilla("0% (Sin IVA)")).not.toBeChecked()
  })

  it("sin tocar las tasas no las manda", async () => {
    await renderForm()
    await casilla("21%")
    await guardar()
    expect(putBody()).not.toHaveProperty("ivaTasas")
  })

  it("al marcar y desmarcar manda la elección y mantiene la tasa por defecto", async () => {
    ctx.ivaTasasNegocio = [21]
    await renderForm()
    fireEvent.click(await casilla("10,5%"))
    await guardar()
    expect(putBody()).toMatchObject({ ivaTasas: [10.5, 21], ivaTasa: "21" })
  })

  it("al desmarcar la tasa por defecto queda sin elegir, nunca pasa sola a 0%", async () => {
    ctx.ivaTasasNegocio = [0, 10.5, 21]
    await renderForm()
    fireEvent.click(await casilla("21%"))
    expect(screen.getByText("Elegí la tasa por defecto")).toBeInTheDocument()
    await guardar()
    expect(putBody()).toMatchObject({ ivaTasas: [0, 10.5], ivaTasa: "" })
  })

  it("la última tasa marcada no se puede desmarcar", async () => {
    ctx.ivaTasasNegocio = [21]
    await renderForm()
    expect(await casilla("21%")).toBeDisabled()
  })

  it("con Exento se ve si el negocio emite Factura B", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => configResponse({ ivaRegimen: "EXENTO" }) })
    ctx.ivaPorProductoVisible = true
    await renderForm()
    expect(await casilla("21%")).toBeInTheDocument()
  })

  it("con Exento y sin Factura B no se ve", async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => configResponse({ ivaRegimen: "EXENTO" }) })
    await renderForm()
    await screen.findByText("Régimen de IVA")
    expect(screen.queryByRole("checkbox", { name: "21%" })).toBeNull()
  })

  it("muestra el error del servidor si la tasa está en uso", async () => {
    ctx.ivaTasasNegocio = [10.5, 21]
    mockFetch.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "PUT"
        ? { ok: false, json: async () => ({ error: "3 productos usan 10,5%. Cambiales la tasa antes de quitarla." }) }
        : { ok: true, json: async () => configResponse() }
    )
    await renderForm()
    fireEvent.click(await casilla("10,5%"))
    await guardar()
    expect(await screen.findByText(/3 productos usan 10,5%/)).toBeInTheDocument()
  })
})
