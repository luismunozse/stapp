import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { CierreDialog } from "@/components/caja/cierre-dialog"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, timezone: "America/Argentina/Buenos_Aires" }),
}))

const ARQUEO = {
  openedAt: "2026-12-22T23:30:00Z", saldoInicial: 1000, totalIngresosEfectivo: 700,
  totalEgresosEfectivo: 200, totalCostosFinancieros: 0, esperado: 1500,
}
const ok = (json: unknown) => ({ ok: true, json: async () => json })
const montar = () => render(<CierreDialog open onOpenChange={() => {}} sesionId="s1" onSuccess={() => {}} />)

describe("CierreDialog — el efectivo es el de la caja, no el del día en pantalla", () => {
  beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}) })

  it("pide el arqueo de la sesión al servidor y compara contra eso", async () => {
    global.fetch = vi.fn().mockResolvedValue(ok(ARQUEO)) as any
    montar()
    expect(await screen.findByText("$1500")).toBeInTheDocument()
    expect(vi.mocked(global.fetch).mock.calls[0][0]).toBe("/api/caja/sesiones/s1/cerrar")
    expect(screen.getByText(/Desde la apertura: 22\/12\/2026/)).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText("0,00"), { target: { value: "1500" } })
    expect(screen.getByText("Caja cuadrada")).toBeInTheDocument()
  })

  it("sin el arqueo no se puede cerrar ni inventa un faltante; reintentar lo trae", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({ ok: false, status: 500 }).mockResolvedValue(ok(ARQUEO)) as any
    montar()
    expect(await screen.findByRole("alert")).toHaveTextContent("No pudimos calcular")
    fireEvent.change(screen.getByPlaceholderText("0,00"), { target: { value: "1500" } })
    expect(screen.queryByText("Sobrante")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Cerrar caja" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    await waitFor(() => expect(screen.getByRole("button", { name: "Cerrar caja" })).toBeEnabled())
    expect(screen.getByText("Caja cuadrada")).toBeInTheDocument()
  })
})
