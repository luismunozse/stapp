import { describe, it, expect, vi } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { CierreDialog } from "@/components/caja/cierre-dialog"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}` }),
}))

// El servidor manda el esperado ya redondeado; acá se cuida la resta contra lo contado.
async function renderDialog(props: { esperado: number }) {
  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ openedAt: "2026-12-22T12:00:00Z", saldoInicial: 0, totalIngresosEfectivo: props.esperado, totalEgresosEfectivo: 0, totalCostosFinancieros: 0, esperado: props.esperado }),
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
}

describe("CierreDialog — redondeo del arqueo (ruido de float)", () => {
  it("esperado 0.1 + 0.2 sin redondear y contado 0,3 → Caja cuadrada, no Faltante", async () => {
    await renderDialog({ esperado: 0.1 + 0.2 })
    fireEvent.change(screen.getByPlaceholderText("0,00"), { target: { value: "0,3" } })

    expect(screen.getByText("Caja cuadrada")).toBeInTheDocument()
    expect(screen.queryByText("Faltante")).not.toBeInTheDocument()
    expect(screen.queryByText("Sobrante")).not.toBeInTheDocument()
  })

  it("una diferencia real de un centavo sigue mostrándose como Faltante", async () => {
    await renderDialog({ esperado: 0.1 + 0.2 })
    fireEvent.change(screen.getByPlaceholderText("0,00"), { target: { value: "0,29" } })

    expect(screen.getByText("Faltante")).toBeInTheDocument()
    expect(screen.getByText("$0.01")).toBeInTheDocument()
  })
})
