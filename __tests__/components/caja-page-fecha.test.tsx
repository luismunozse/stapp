import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/caja",
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { name: "Tester", role: "ADMIN" } }, status: "authenticated" }),
}))

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ timezone: "America/Argentina/Buenos_Aires", currency: "ARS" }),
}))

vi.mock("@/components/caja/caja-session-banner", () => ({ CajaSessionBanner: () => null }))
vi.mock("@/components/caja/apertura-dialog", () => ({ AperturaDialog: () => null }))
vi.mock("@/components/caja/cierre-dialog", () => ({ CierreDialog: () => null }))
vi.mock("@/components/caja/caja-resumen", () => ({
  CajaResumen: ({ data }: { data: { marca: string } }) => <div data-testid="resumen">{data.marca}</div>,
}))
vi.mock("@/components/caja/movimiento-manual-form", () => ({ MovimientoManualForm: () => null }))
vi.mock("@/components/caja/movimientos-manuales-list", () => ({ MovimientosManualesList: () => null }))
vi.mock("@/components/caja/historial-cierres", () => ({ HistorialCierres: () => null }))
vi.mock("@/components/caja/export-button", () => ({ ExportButton: () => null }))

import CajaPage from "@/app/(dashboard)/caja/page"

type Respuesta = { ok: boolean; json: () => Promise<unknown> }

function fechaDe(url: string) {
  return new URL(url, "http://localhost").searchParams.get("fecha")
}

describe("Pantalla de caja — fecha", () => {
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

  it("después de las 21 h 'hoy' sigue siendo el día local: no ofrece el botón Hoy ni avanzar", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) =>
      Promise.resolve({ ok: true, json: async () => ({ marca: `datos ${fechaDe(String(url))}` }) }),
    )
    vi.stubGlobal("fetch", fetchMock)

    render(<CajaPage />)

    await waitFor(() => expect(screen.getByTestId("resumen").textContent).toBe("datos 2026-12-09"))
    expect(screen.queryByRole("button", { name: "Hoy" })).toBeNull()
    expect(screen.getByRole("button", { name: "Día siguiente" })).toBeDisabled()

    // Un día para atrás: aparece "Hoy" y vuelve al 9, no al 10.
    fireEvent.click(screen.getByRole("button", { name: "Día anterior" }))
    await waitFor(() => expect(screen.getByTestId("resumen").textContent).toBe("datos 2026-12-08"))
    fireEvent.click(screen.getByRole("button", { name: "Hoy" }))
    await waitFor(() => expect(screen.getByTestId("resumen").textContent).toBe("datos 2026-12-09"))
  })

  it("una respuesta lenta de un día anterior no pisa la del día elegido", async () => {
    const pendientes = new Map<string, (r: Respuesta) => void>()
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        (url: string) =>
          new Promise<Respuesta>((resolve) => {
            pendientes.set(fechaDe(String(url))!, resolve)
          }),
      ),
    )

    render(<CajaPage />)
    await waitFor(() => expect(pendientes.has("2026-12-09")).toBe(true))
    fireEvent.click(screen.getByRole("button", { name: "Día anterior" }))
    await waitFor(() => expect(pendientes.has("2026-12-08")).toBe(true))

    // Llega primero la del día elegido (8) y después, tarde, la del 9.
    await act(async () => {
      pendientes.get("2026-12-08")!({ ok: true, json: async () => ({ marca: "datos 2026-12-08" }) })
    })
    await waitFor(() => expect(screen.getByTestId("resumen").textContent).toBe("datos 2026-12-08"))
    await act(async () => {
      pendientes.get("2026-12-09")!({ ok: true, json: async () => ({ marca: "datos 2026-12-09" }) })
    })
    expect(screen.getByTestId("resumen").textContent).toBe("datos 2026-12-08")
  })

  it("si el día elegido falla no deja en pantalla los datos del día anterior", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        const fecha = fechaDe(String(url))
        if (fecha === "2026-12-08") return Promise.resolve({ ok: false, json: async () => ({}) })
        return Promise.resolve({ ok: true, json: async () => ({ marca: `datos ${fecha}` }) })
      }),
    )

    render(<CajaPage />)
    await waitFor(() => expect(screen.getByTestId("resumen").textContent).toBe("datos 2026-12-09"))

    fireEvent.click(screen.getByRole("button", { name: "Día anterior" }))

    await waitFor(() => expect(screen.getByText("Error al cargar datos")).toBeTruthy())
    expect(screen.queryByTestId("resumen")).toBeNull()
  })
})
