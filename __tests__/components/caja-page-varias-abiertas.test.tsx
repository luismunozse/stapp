/** La pantalla de Caja con más de una caja abierta: cada una con su nombre y su botón de cerrar. */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/caja",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { name: "Tester", role: "ADMIN" } }, status: "authenticated" }),
}))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ timezone: "America/Argentina/Buenos_Aires", currency: "ARS", formatPrice: (n: number) => `$${n}` }),
}))
vi.mock("@/components/caja/apertura-dialog", () => ({ AperturaDialog: () => null }))
vi.mock("@/components/caja/cierre-dialog", () => ({
  CierreDialog: ({ open, sesionId }: { open: boolean; sesionId: string }) => (open ? <div>cerrando {sesionId}</div> : null),
}))
vi.mock("@/components/caja/caja-resumen", () => ({ CajaResumen: () => null }))
vi.mock("@/components/caja/movimiento-manual-form", () => ({ MovimientoManualForm: () => null }))
vi.mock("@/components/caja/movimientos-manuales-list", () => ({ MovimientosManualesList: () => null }))
vi.mock("@/components/caja/historial-cierres", () => ({ HistorialCierres: () => null }))
vi.mock("@/components/caja/export-button", () => ({ ExportButton: () => null }))

import CajaPage from "@/app/(dashboard)/caja/page"

const caja = (id: string, sucursal: string) => ({
  id,
  sucursal,
  saldoInicial: 1000,
  openedAt: "2026-12-27T12:00:00Z",
  usuarioApertura: { id: "u", nombre: "Ana" },
})

function mostrar(sesionesAbiertas: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () => (String(url).startsWith("/api/caja") ? { sesionesAbiertas, movimientos: [] } : {}),
    })),
  )
  render(<CajaPage />)
}

describe("Caja: cajas abiertas", () => {
  beforeEach(() => vi.clearAllMocks())

  it("con dos abiertas muestra las dos y cierra la que se elige", async () => {
    mostrar([caja("s-1", "Centro"), caja("s-2", "Norte")])

    expect(await screen.findByText("Caja abierta en Centro")).toBeInTheDocument()
    expect(screen.getByText("Caja abierta en Norte")).toBeInTheDocument()
    expect(screen.queryByText("Caja cerrada")).not.toBeInTheDocument()

    fireEvent.click(screen.getAllByRole("button", { name: "Cerrar caja" })[1])
    expect(await screen.findByText("cerrando s-2")).toBeInTheDocument()
  })

  it("con una sola no hace falta nombrar la sucursal", async () => {
    mostrar([caja("s-1", "Centro")])
    expect(await screen.findByText("Caja abierta")).toBeInTheDocument()
  })

  it("sin ninguna ofrece abrirla", async () => {
    mostrar([])
    expect(await screen.findByText("Caja cerrada")).toBeInTheDocument()
  })

  it("si no se pudo leer, no dice ni abierta ni cerrada", async () => {
    mostrar(null)
    await waitFor(() => expect(screen.queryByText("Cargando estado de caja...")).not.toBeInTheDocument())
    expect(screen.queryByText("Caja cerrada")).not.toBeInTheDocument()
    expect(screen.queryByText("Caja abierta")).not.toBeInTheDocument()
  })
})
