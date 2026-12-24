import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { BudgetApproval } from "@/components/seguimiento/budget-approval"

describe("BudgetApproval", () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue(new Response(JSON.stringify({ estado: "APROBADO" }), { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("se puede aprobar sin firmar y lo dice", async () => {
    render(<BudgetApproval token="tok" presupuesto={150} moneda="USD" dispositivo="A52" />)
    fireEvent.click(screen.getByRole("button", { name: /Aprobar presupuesto/ }))
    expect(screen.getByText(/la\s+firma es opcional/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /Confirmar aprobación/ }))
    expect(await screen.findByText("Presupuesto aprobado")).toBeInTheDocument()
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ firma: null })
  })
})
