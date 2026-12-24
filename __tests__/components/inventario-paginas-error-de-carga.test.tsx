// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { SWRConfig } from "swr"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { warning: vi.fn(), error: vi.fn(), success: vi.fn() } }))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({
    formatPrice: (n: number) => `$${n}`,
    formatDate: (d: string) => d,
    timezone: "America/Argentina/Cordoba",
    rubro: null,
  }),
}))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ confirm: vi.fn() }) }))
vi.mock("@/hooks/use-textos-equipo", () => ({ useTextosEquipo: () => ({ equipo: "equipo" }) }))

import ReposicionPage from "@/app/(dashboard)/inventario/reposicion/page"
import LotesPage from "@/app/(dashboard)/inventario/lotes/page"
import ConteosPage from "@/app/(dashboard)/inventario/conteos/page"
import AnalisisAbcPage from "@/app/(dashboard)/inventario/analisis-abc/page"
import SeriesGlobalPage from "@/app/(dashboard)/inventario/series/page"

const respuesta = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status })

/** Una lista que no cargó no es una lista vacía: "Nada que reponer" hacía dejar de comprar. */
describe("Páginas de inventario: error de carga", () => {
  afterEach(() => vi.unstubAllGlobals())

  const casos = [
    ["reposición", ReposicionPage, "No pudimos cargar la reposición sugerida", /Nada que reponer/],
    ["lotes", LotesPage, "No pudimos cargar los lotes", /No hay lotes próximos a vencer/],
    ["conteos", ConteosPage, "No pudimos cargar los conteos", /Sin conteos todavía/],
    ["análisis ABC", AnalisisAbcPage, "No pudimos cargar el análisis", /Sin [ií]tems con los filtros/],
  ] as const

  it.each(casos)("%s: avisa y reintenta", async (_nombre, Pagina, titulo, vacio) => {
    const fetchMock = vi.fn((_url: string) => Promise.resolve(respuesta({ error: "x" }, 500)))
    vi.stubGlobal("fetch", fetchMock)
    render(
      <SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false, dedupingInterval: 0 }}>
        <Pagina />
      </SWRConfig>
    )

    expect(await screen.findByText(titulo)).toBeInTheDocument()
    expect(screen.queryByText(vacio)).not.toBeInTheDocument()

    const antes = fetchMock.mock.calls.length
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    await vi.waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(antes))
  })

  it("series: si la búsqueda falla no dice que no hay resultados", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(respuesta({ error: "x" }, 500))))
    render(<SeriesGlobalPage />)
    fireEvent.change(screen.getByLabelText("Número de serie"), { target: { value: "SN123" } })

    expect(await screen.findByText("No pudimos cargar las series")).toBeInTheDocument()
    expect(screen.queryByText(/Sin resultados/)).not.toBeInTheDocument()
  })
})
