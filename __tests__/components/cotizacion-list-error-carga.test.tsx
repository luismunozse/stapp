// Con un 401/500 la respuesta de error quedaba como si fuera la lista y la
// pestaña se rompía en `cotizaciones.some`. Usa el SWR real a propósito.
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen } from "@testing-library/react"
import { SWRConfig } from "swr"
import { ModalProvider } from "@/contexts/modal-context"
import { CotizacionList } from "@/components/cotizaciones/cotizacion-list"

vi.mock("@/hooks/use-subscription", () => ({ useHasFeature: () => ({ hasFeature: true, loading: false }) }))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, formatDate: (d: string) => String(d), pais: "AR" }),
  useTerminologia: () => (key: string) => key,
}))

afterEach(() => vi.unstubAllGlobals())

describe("CotizacionList: la carga falla", () => {
  it("avisa del error en vez de romperse o decir que no hay presupuestos", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      (String(url).startsWith("/api/cotizaciones")
        ? { ok: false, status: 500, json: async () => ({ error: "Error" }) }
        : { ok: true, status: 200, json: async () => ({}) }) as Response
    ))
    render(
      <SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false }}>
        <ModalProvider><CotizacionList ordenId="orden-1" /></ModalProvider>
      </SWRConfig>
    )
    expect(await screen.findByText("No se pudieron cargar los presupuestos")).toBeInTheDocument()
    expect(screen.queryByText(/No hay presupuestos/)).not.toBeInTheDocument()
  })
})
