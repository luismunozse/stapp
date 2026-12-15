import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, fireEvent } from "@testing-library/react"
import { SWRConfig } from "swr"
import { VentasDashboard } from "@/components/ventas/ventas-dashboard"

vi.mock("@/contexts/currency-context", () => ({ useCurrency: () => ({ formatPrice: (n: number) => `$${n}` }) }))
vi.mock("@/hooks/use-is-mobile-viewport", () => ({ useIsMobileViewport: () => false }))
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: any) => (
    <select aria-label="Período del resumen" value={value} onChange={(e) => onValueChange(e.target.value)}>{children}</select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: any) => <>{children}</>,
  SelectItem: ({ value, children }: any) => <option value={value}>{children}</option>,
}))

function respuesta(over: Record<string, any> = {}) {
  return {
    periodo: { clave: "mes", etiqueta: "Este mes", desde: "2026-12-01", hasta: "2026-12-12", comparaCon: "vs. el mes pasado a esta altura" },
    anterior: { desde: "2026-11-01", hasta: "2026-11-12", count: 4, total: 100000, ticketPromedio: 25000, anuladas: 0 },
    ventasHoy: { count: 0, total: 0 },
    ventasMes: { count: 5, total: 120000 },
    ticketPromedio: 24000,
    topProductos: [],
    topVendedores: [],
    ventasPorMetodoPago: [],
    margenBruto: { porcentaje: null, margen: null },
    descuentosOtorgados: { totalDescuentos: 0, cantidadConDescuento: 0, promedioDescuento: 0 },
    tasaAnulacion: { total: 5, anuladas: 0, porcentaje: 0 },
    ...over,
  }
}

describe("VentasDashboard — período", () => {
  let fetchMock: ReturnType<typeof vi.fn>
  let cuerpo: any

  beforeEach(() => {
    cuerpo = respuesta()
    fetchMock = vi.fn(() => Promise.resolve({ ok: true, json: async () => cuerpo } as Response))
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  const renderDash = () =>
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <VentasDashboard />
      </SWRConfig>
    )

  it("muestra el período, lo vendido y la variación contra el anterior", async () => {
    renderDash()
    expect(await screen.findByText("Este mes · 1/12 al 12/12")).toBeTruthy()
    expect(screen.getByText("$120000")).toBeTruthy()
    expect(screen.getByText("+20%")).toBeTruthy() // 120.000 vs 100.000
    expect(screen.getByText("+25%")).toBeTruthy() // 5 ventas vs 4
    expect(screen.getByText(/Variaciones vs. el mes pasado a esta altura \(1\/11 al 12\/11/)).toBeTruthy()
  })

  it("cambiar el período vuelve a pedir el resumen", async () => {
    renderDash()
    await screen.findByText("$120000")
    fireEvent.change(screen.getByLabelText("Período del resumen"), { target: { value: "mes_anterior" } })
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("periodo=mes_anterior"))).toBe(true))
  })

  it("el rango a medida pide fechas y las manda cuando están las dos", async () => {
    renderDash()
    await screen.findByText("$120000")
    fireEvent.change(screen.getByLabelText("Período del resumen"), { target: { value: "rango" } })
    expect(await screen.findByText(/Elegí las dos fechas/)).toBeTruthy()
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("desde="))).toBe(false)
  })

  it("sin ventas en el período queda una sola línea, con lo del período anterior", async () => {
    cuerpo = respuesta({
      ventasMes: { count: 0, total: 0 },
      ticketPromedio: 0,
      tasaAnulacion: { total: 0, anuladas: 0, porcentaje: 0 },
      anterior: { desde: "2026-11-01", hasta: "2026-11-12", count: 2, total: 50000, ticketPromedio: 25000, anuladas: 0 },
    })
    renderDash()
    expect(await screen.findByText(/Sin ventas en este mes/)).toBeTruthy()
    expect(screen.getByText(/En el período anterior: 2 ventas por \$50000/)).toBeTruthy()
    expect(screen.queryByText("Top 5 Productos")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Ver últimos 30 días" }))
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("periodo=30d"))).toBe(true))
  })
})
