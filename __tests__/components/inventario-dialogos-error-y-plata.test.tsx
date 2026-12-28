/**
 * Ventanas del inventario: un pedido que falla se dice (y se puede reintentar) en vez de verse
 * como "no hay nada", y el costo de lotes y series se lee como lo escribe la gente.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"
import { LotesDialog } from "@/components/inventario/lotes-dialog"
import { SeriesDialog } from "@/components/inventario/series-dialog"
import { TransferirStockDialog } from "@/components/inventario/transferir-stock-dialog"
import { AuditHistorial } from "@/components/inventario/audit-historial"
import { MovimientosHistorial } from "@/components/inventario/movimientos-historial"
import { InventarioAnalyticsModal } from "@/components/inventario/inventario-analytics-modal"
import { InventarioAnalytics } from "@/components/inventario/inventario-analytics"
import { GaleriaImagenes } from "@/components/inventario/galeria-imagenes"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({
    formatPrice: (n: number) => `$${n}`,
    formatDate: (d: string) => d,
    formatDateTime: (d: string) => d,
    timezone: "America/Argentina/Buenos_Aires",
  }),
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ confirm: vi.fn(), showError: vi.fn(), showSuccess: vi.fn() }),
}))

const ok = (cuerpo: unknown) => ({ ok: true, status: 200, json: async () => cuerpo }) as Response
const falla = () => ({ ok: false, status: 500, json: async () => ({ error: "Error interno" }) }) as Response

let responder: (url: string, init?: RequestInit) => Response
const props = { open: true, onOpenChange: () => {}, inventarioId: "inv-1", inventarioNombre: "Módulo A12" }

function abrir(ui: React.ReactElement) {
  return render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>{ui}</SWRConfig>,
  )
}

const llamadas = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls

beforeEach(() => {
  responder = () => ok({ data: [] })
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => responder(String(url), init)))
})
afterEach(() => vi.unstubAllGlobals())

describe("ventanas del inventario: error de carga", () => {
  it.each([
    ["lotes", <LotesDialog key="l" {...props} />, "No pudimos cargar los lotes", "Sin lotes registrados"],
    ["series", <SeriesDialog key="s" {...props} />, "No pudimos cargar las series", "Sin series cargadas"],
    ["depósitos", <TransferirStockDialog key="t" {...props} />, "No pudimos cargar los depósitos", /Necesitás al menos 2 depósitos/],
    ["cambios", <AuditHistorial key="a" {...props} />, "No pudimos cargar el historial de cambios", /Sin cambios registrados/],
    ["movimientos", <MovimientosHistorial key="m" {...props} />, "No pudimos cargar los movimientos", "No hay movimientos registrados"],
    ["análisis del ítem", <InventarioAnalyticsModal key="am" {...props} />, "No pudimos cargar el análisis", /Ventas 30/],
    ["análisis general", <InventarioAnalytics key="an" open onOpenChange={() => {}} />, "No pudimos cargar el análisis del inventario", /Sin datos de rotación/],
    ["galería", <GaleriaImagenes key="g" {...props} />, "No pudimos cargar las imágenes", /Sin imágenes/],
  ])("%s: lo dice y al reintentar vuelve a pedir", async (_nombre, ui, aviso, vacio) => {
    responder = falla
    abrir(ui)
    expect(await screen.findByText(aviso)).toBeInTheDocument()
    expect(screen.queryByText(vacio)).toBeNull()

    const antes = llamadas().length
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    await waitFor(() => expect(llamadas().length).toBeGreaterThan(antes))
  })

  it("si solo fallan los depósitos, los lotes se ven igual y se avisa junto al selector", async () => {
    responder = (url) => (url.startsWith("/api/depositos") ? falla() : ok({ data: [] }))
    abrir(<LotesDialog {...props} />)
    expect(await screen.findByText("Sin lotes registrados")).toBeInTheDocument()
    expect(screen.getByText(/No pudimos cargar los depósitos/)).toBeInTheDocument()
  })
})

describe("costo unitario de lotes y series", () => {
  const cuerpoEnviado = () => {
    const post = llamadas().find((c) => c[1]?.method === "POST")
    return post ? JSON.parse(post[1].body) : null
  }

  it("lote: 15.000 se guarda como quince mil", async () => {
    abrir(<LotesDialog {...props} />)
    await screen.findByText("Sin lotes registrados")
    fireEvent.change(screen.getByLabelText("Número de lote"), { target: { value: "L1" } })
    fireEvent.change(screen.getByLabelText("Cantidad"), { target: { value: "2" } })
    fireEvent.change(screen.getByLabelText("Costo unitario"), { target: { value: "15.000" } })
    fireEvent.click(screen.getByRole("button", { name: "Registrar entrada" }))
    await waitFor(() => expect(cuerpoEnviado()).toMatchObject({ cantidad: 2, costoUnitario: 15000 }))
  })

  it("series: 1.500,50 se guarda con sus centavos y un costo que no se entiende no se manda", async () => {
    responder = (_url, init) => (init?.method === "POST" ? ok({ cantidad: 1 }) : ok({ data: [] }))
    abrir(<SeriesDialog {...props} />)
    await screen.findByText("Sin series cargadas")
    fireEvent.change(screen.getByLabelText(/Uno por línea/), { target: { value: "SN001" } })

    fireEvent.change(screen.getByLabelText("Costo unitario"), { target: { value: "1.2.3" } })
    fireEvent.click(screen.getByRole("button", { name: /Registrar/ }))
    expect(await screen.findByText("Revisá el costo unitario: no se entiende el importe")).toBeInTheDocument()
    expect(cuerpoEnviado()).toBeNull()

    fireEvent.change(screen.getByLabelText("Costo unitario"), { target: { value: "1.500,50" } })
    fireEvent.click(screen.getByRole("button", { name: /Registrar/ }))
    await waitFor(() => expect(cuerpoEnviado()).toMatchObject({ numerosSerie: ["SN001"], costoUnitario: 1500.5 }))
  })
})
