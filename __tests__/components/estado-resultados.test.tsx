/**
 * Estado de resultados: contra qué se compara, el sentido de cada cambio, la moneda del PDF y qué
 * pasa si no se pudo leer (auditoría impeccable 2026-12-23, 1.10 y 3.1).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"
import { formatCurrencyValue, type CurrencyCode } from "@/lib/currency"

const { moneda, tablas } = vi.hoisted(() => ({ moneda: { code: "USD" }, tablas: [] as any[] }))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({
    currency: moneda.code,
    timezone: "America/Argentina/Buenos_Aires",
    formatPrice: (n: number) => formatCurrencyValue(n, moneda.code as CurrencyCode),
  }),
}))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ showError: vi.fn() }) }))
vi.mock("jspdf", () => ({
  default: class {
    lastAutoTable = { finalY: 0 }
    setFontSize() {}
    setTextColor() {}
    text(t: string) { tablas.push(t) }
    splitTextToSize(t: string) { return [t] }
    save() {}
  },
}))
vi.mock("jspdf-autotable", () => ({ default: (_doc: unknown, opts: unknown) => tablas.push(opts) }))

import { EstadoResultados } from "@/components/reportes/estado-resultados"

const datos = (n: { ingresos: number; gastos: number; sinCosto?: number }) => ({
  periodo: { desde: "", hasta: "" },
  ingresos: { ventas: n.ingresos, servicios: 0, otros: 0, total: n.ingresos },
  costos: { productos: 0, repuestos: 0, total: 0 },
  gananciaBruta: n.ingresos,
  margenBruto: 100,
  gastos: { fijos: n.gastos, variables: 0, total: n.gastos, porCategoria: [] },
  gananciaNeta: n.ingresos - n.gastos,
  margenNeto: 10,
  meta: { ventasCount: 1, ordenesCount: 0, itemsConCostoConocido: 0, itemsSinCostoConocido: n.sinCosto ?? 0, gastosNoComputables: 0 },
})

function servidor(actual: unknown, previo: unknown) {
  const fetchMock = vi.fn(async (url: string) => ({
    ok: true, status: 200, json: async () => (url.includes("desde=2026-12-01") ? actual : previo),
  }))
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

const montar = () =>
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
      <EstadoResultados desde="2026-12-01" hasta="2026-12-31" />
    </SWRConfig>
  )

beforeEach(() => {
  tablas.length = 0
  moneda.code = "USD"
  vi.useFakeTimers({ toFake: ["Date"] })
  // 22:00 del 23/12 en Argentina; en UTC ya es 24.
  vi.setSystemTime(new Date("2026-12-24T01:00:00.000Z"))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("EstadoResultados", () => {
  it("compara el mes en curso con los mismos días del anterior y lo dice", async () => {
    const fetchMock = servidor(datos({ ingresos: 900, gastos: 100 }), datos({ ingresos: 1000, gastos: 100 }))
    montar()

    const baja = await screen.findAllByText(/↓ 10% vs\. 1 al 23 de noviembre/)
    expect(baja[0].className).toContain("text-destructive-text")
    expect(fetchMock).toHaveBeenCalledWith("/api/reportes/estado-resultados?desde=2026-11-01&hasta=2026-11-23")
    expect(screen.queryByText(/mes anterior/)).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/-\d+(,\d+)?%/)
  })

  it("gastar más es flecha arriba en rojo; gastar menos, abajo en verde", async () => {
    servidor(datos({ ingresos: 1000, gastos: 150 }), datos({ ingresos: 1000, gastos: 100 }))
    const { unmount } = montar()
    expect((await screen.findByText(/↑ 50%/)).className).toContain("text-destructive-text")
    unmount()

    servidor(datos({ ingresos: 1000, gastos: 50 }), datos({ ingresos: 1000, gastos: 100 }))
    montar()
    expect((await screen.findByText(/↓ 50%/)).className).toContain("text-success-text")
  })

  it("el PDF sale en la moneda del negocio", async () => {
    servidor(datos({ ingresos: 1234.5, gastos: 0, sinCosto: 2 }), datos({ ingresos: 1, gastos: 0 }))
    montar()
    fireEvent.click(await screen.findByRole("button", { name: /Exportar PDF/ }))
    await waitFor(() => expect(tablas.length).toBeGreaterThan(2))

    const tabla = tablas.find((t) => t.head)
    expect(tabla.body[0]).toEqual(["Ventas de productos", formatCurrencyValue(1234.5, "USD")])
    expect(JSON.stringify(tablas)).not.toMatch(/migraci/)
    expect(document.body.textContent).not.toMatch(/migraci/)
  })

  it("si no se pudo leer lo dice y deja reintentar, sin mostrar $0", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: "x" }) })))
    montar()
    expect(await screen.findByText("No pudimos cargar el estado de resultados")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeInTheDocument()
    expect(screen.queryByText("Ingresos")).not.toBeInTheDocument()
  })
})
