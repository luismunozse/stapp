import { describe, it, expect, vi } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { CierreDialog } from "@/components/caja/cierre-dialog"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}` }),
}))

describe("CierreDialog — arqueo con coma decimal (bug input es-AR)", () => {
  it("interpreta 1500,50 como 1500.5, no como 1500", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ openedAt: "2026-12-22T12:00:00Z", saldoInicial: 1000, totalIngresosEfectivo: 0, totalEgresosEfectivo: 0, totalCostosFinancieros: 0, esperado: 1000 }),
    }) as any
    render(
      <CierreDialog
        open
        onOpenChange={() => {}}
        sesionId="s1"
        onSuccess={() => {}}
      />
    )
    await screen.findByText("Efectivo esperado")

    // Cajero cuenta $1500,50 en efectivo (coma decimal del teclado es-AR).
    fireEvent.change(screen.getByPlaceholderText("0,00"), {
      target: { value: "1500,50" },
    })

    // esperado = 1000 → diferencia = 500,50 (sobrante), NO 500.
    expect(screen.getByText("$500.5")).toBeInTheDocument()
    expect(screen.queryByText("$500")).not.toBeInTheDocument()
  })
})
