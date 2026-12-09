import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { Suspense } from "react"
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react"
import { SWRConfig } from "swr"

const toastError = vi.hoisted(() => vi.fn())
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn() } }))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => "/inventario/conteos/c1",
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ timezone: "America/Argentina/Buenos_Aires", formatPrice: (n: number) => `$${n}` }),
}))

// El escáner real usa la cámara: acá un botón que "lee" el artículo inv-1.
vi.mock("@/components/inventario/barcode-scanner", () => ({
  BarcodeScanner: ({ onResult }: { onResult: (r: unknown) => void }) => (
    <button type="button" onClick={() => onResult({ found: true, code: "779", item: { id: "inv-1" } })}>
      escanear
    </button>
  ),
}))

import ConteoDetailPage from "@/app/(dashboard)/inventario/conteos/[id]/page"

const conteo = {
  id: "c1", nombre: "Conteo diciembre", estado: "EN_PROGRESO", depositoId: null, depositoNombre: null,
  tipo: "TOTAL", aplicarAjustes: true, totalItems: 1, itemsContados: 1, itemsDiferencia: 0, itemsAjustados: 0,
  iniciadoAt: "2026-12-09T12:00:00Z", finalizadoAt: null, notas: null,
}
const itemContado = {
  id: "ci-1", stockSistema: 5, stockContado: 1, diferencia: -4, observaciones: null, contadoAt: "2026-12-09T12:05:00Z",
  inventario: { id: "inv-1", codigo: "CAB-1", nombre: "Cable USB", categoria: "Cables", barcode: "779", imagenUrl: null, ubicacion: null },
}

function mockFetch(enConteo: boolean) {
  const patches: Array<{ url: string; body: any }> = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url)
      if (init?.method === "PATCH") {
        patches.push({ url: u, body: JSON.parse(String(init.body)) })
        return { ok: true, json: async () => ({}) }
      }
      if (u.includes("/items?")) {
        const qs = new URL(u, "http://localhost").searchParams
        // Búsqueda del escáner: todo el conteo.
        if (qs.get("inventarioId")) return { ok: true, json: async () => ({ data: enConteo ? [itemContado] : [] }) }
        // Lista en pantalla: como si el filtro "Pendientes" dejara afuera el artículo ya contado.
        return { ok: true, json: async () => ({ data: [] }) }
      }
      return { ok: true, json: async () => conteo }
    }),
  )
  return patches
}

async function renderPage() {
  await act(async () => {
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <Suspense fallback={null}>
          <ConteoDetailPage params={Promise.resolve({ id: "c1" })} />
        </Suspense>
      </SWRConfig>,
    )
  })
  return screen.findByRole("button", { name: "escanear" })
}

describe("Conteo — el escáner resuelve contra todo el conteo", () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => vi.unstubAllGlobals())

  it("la segunda unidad de un artículo que el filtro oculta suma 1 (antes: 'no está en el conteo')", async () => {
    const patches = mockFetch(true)
    fireEvent.click(await renderPage())

    await waitFor(() => expect(patches).toHaveLength(1))
    expect(patches[0].url).toBe("/api/conteos/c1/items/ci-1")
    expect(patches[0].body).toEqual({ stockContado: 2 })
    expect(toastError).not.toHaveBeenCalled()
  })

  it("si de verdad no está en el conteo, avisa y no guarda nada", async () => {
    const patches = mockFetch(false)
    fireEvent.click(await renderPage())

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Este artículo no está en el conteo", expect.anything()),
    )
    expect(patches).toHaveLength(0)
  })
})
