/** Eliminar una orden desde la lista: qué avisa antes, y qué muestra cuando el servidor se niega. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"
import { OrdenesList } from "@/components/ordenes/ordenes-list"
import { silenceSkeletonNoise } from "./silence-skeleton-noise"

const confirm = vi.fn()
const alert = vi.fn()

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/ordenes",
}))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "ADMIN" } } }) }))
vi.mock("@/contexts/currency-context", () => ({
  useTerminologia: () => (k: string) => k,
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, formatDate: (d: string) => d }),
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ showError: vi.fn(), showSuccess: vi.fn(), confirm, alert }),
}))
vi.mock("@/components/ordenes/orden-form", () => ({ OrdenForm: () => null }))

const ORDEN = {
  id: "o-1",
  numeroOrden: 1,
  codigoOrden: "HEL0001",
  estado: "REPARADO",
  dispositivo: "Gafa HGF-357",
  tipoDispositivo: "HELADERA",
  fechaIngreso: "2026-10-11",
  cliente: { id: "cli-1", nombre: "Ana Pérez", telefono: "" },
}

function montar(respuesta: { ok: boolean; status: number; body: unknown }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") return { ok: respuesta.ok, status: respuesta.status, json: async () => respuesta.body }
      if (url.startsWith("/api/ordenes?")) return { ok: true, status: 200, json: async () => ({ data: [ORDEN], total: 1 }) }
      return { ok: true, status: 200, json: async () => [] }
    }),
  )
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <OrdenesList />
    </SWRConfig>,
  )
}

describe("OrdenesList: eliminar una orden", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    silenceSkeletonNoise()
    confirm.mockResolvedValue(true)
  })
  afterEach(() => vi.restoreAllMocks())

  it("antes de confirmar dice qué se va con la orden", async () => {
    montar({ ok: true, status: 200, body: {} })
    fireEvent.click((await screen.findAllByRole("button", { name: "Eliminar" }))[0])

    await waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(confirm.mock.calls[0][0].description).toMatch(/fotos.*presupuestos.*garantía/)
  })

  it("si el servidor se niega, dice que no se puede y por qué", async () => {
    montar({ ok: false, status: 409, body: { error: "La orden tiene cobros registrados." } })
    fireEvent.click((await screen.findAllByRole("button", { name: "Eliminar" }))[0])

    await waitFor(() =>
      expect(alert).toHaveBeenCalledWith(
        expect.objectContaining({ title: "No se puede eliminar", description: "La orden tiene cobros registrados." }),
      ),
    )
  })
})
