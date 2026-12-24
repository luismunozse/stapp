import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, fireEvent } from "@testing-library/react"

const toastError = vi.hoisted(() => vi.fn())
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn() } }))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => "/configuracion/gastos-recurrentes",
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, timezone: "America/Argentina/Buenos_Aires" }),
}))

import GastosRecurrentesPage from "@/app/(dashboard)/configuracion/gastos-recurrentes/page"

const gasto = (over: Record<string, unknown> = {}) => ({
  id: "g-1",
  categoriaGastoId: null,
  categoria: null,
  concepto: "Alquiler",
  monto: 1000,
  metodoPago: "EFECTIVO",
  frecuencia: "MENSUAL",
  diaDelMes: 10,
  proximoVencimiento: "2026-12-10",
  observaciones: null,
  activo: true,
  ...over,
})

function mockFetch(deleteOk: boolean) {
  const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
    const u = String(url)
    if (init?.method === "DELETE") {
      return Promise.resolve({ ok: deleteOk, json: async () => (deleteOk ? {} : { error: "No se pudo borrar" }) })
    }
    if (u.startsWith("/api/categorias-gasto")) return Promise.resolve({ ok: true, json: async () => ({ categorias: [] }) })
    return Promise.resolve({ ok: true, json: async () => ({ gastos: [gasto()] }) })
  })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

describe("Gastos recurrentes — 'hoy' de la organización y borrado", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ["Date"] })
    // 22:00 del 9/12 en Argentina = 01:00 UTC del 10/12.
    vi.setSystemTime(new Date("2026-12-10T01:00:00.000Z"))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("un gasto que vence mañana no figura Vencido aunque en UTC ya sea ese día", async () => {
    mockFetch(true)
    render(<GastosRecurrentesPage />)

    await waitFor(() => expect(screen.getByText("Alquiler")).toBeTruthy())
    expect(screen.queryByText("Vencido")).toBeNull()
    expect(screen.getByRole("button", { name: /Generar vencidos/ })).toBeDisabled()
  })

  it("si el borrado falla avisa y deja abierta la confirmación", async () => {
    const fetchMock = mockFetch(false)
    render(<GastosRecurrentesPage />)
    await waitFor(() => expect(screen.getByText("Alquiler")).toBeTruthy())
    const lecturasAntes = fetchMock.mock.calls.filter(([u]) => String(u) === "/api/gastos-recurrentes").length

    fireEvent.click(screen.getByRole("button", { name: "Eliminar gasto recurrente" }))
    fireEvent.click(await screen.findByRole("button", { name: "Eliminar" }))

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("No se pudo borrar"))
    // Sigue abierto y no se recargó la lista como si se hubiera borrado.
    expect(screen.getByRole("button", { name: "Eliminar" })).toBeTruthy()
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === "/api/gastos-recurrentes").length).toBe(lecturasAntes)
  })

  it("el monto se escribe a la argentina: 1.500 son mil quinientos", async () => {
    const fetchMock = mockFetch(true)
    render(<GastosRecurrentesPage />)
    await screen.findByText("Alquiler")

    fireEvent.click(screen.getByRole("button", { name: "Nuevo" }))
    fireEvent.change(await screen.findByLabelText("Concepto"), { target: { value: "Luz" } })
    fireEvent.change(screen.getByLabelText("Monto"), { target: { value: "1.500" } })
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))

    await waitFor(() => expect(fetchMock.mock.calls.some(([, i]) => i?.method === "POST")).toBe(true))
    const post = fetchMock.mock.calls.find(([, i]) => i?.method === "POST")!
    expect(JSON.parse(post[1].body)).toMatchObject({ concepto: "Luz", monto: 1500 })
  })

  it("si la lista no se pudo leer lo dice, sin invitar a crear el primero", async () => {
    const fallo = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: "x" }) })
    vi.stubGlobal("fetch", fallo)
    render(<GastosRecurrentesPage />)

    expect(await screen.findByText("No pudimos cargar los gastos recurrentes")).toBeTruthy()
    expect(screen.queryByText(/Crear el primero/)).toBeNull()

    mockFetch(true)
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(await screen.findByText("Alquiler")).toBeTruthy()
  })
})
