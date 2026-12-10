import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { CobrarOrdenDialog } from "@/components/ordenes/cobrar-orden-dialog"

vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { role: "ADMIN" } } }),
}))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}` }),
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ showError: vi.fn(), showSuccess: vi.fn() }),
}))
vi.mock("@/contexts/offline-context", () => ({
  useOffline: () => ({ offlineFetch: vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }) }),
}))

const orden = {
  id: "o1",
  numeroOrden: 1,
  costoFinal: 1000,
  totalCobrado: 200,
  estadoCobro: "PARCIAL",
  descuentoCobro: 0,
  clienteId: null,
}

// Auditoría 2026-12-09, 3.41: el diálogo ignoraba las NC aplicadas a la deuda.
describe("CobrarOrdenDialog — notas de crédito aplicadas", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }))
  })

  it("el pendiente descuenta lo que bajaron las NC activas (1000 - 200 - 300 = 500)", () => {
    render(
      <CobrarOrdenDialog open onOpenChange={() => {}} orden={{ ...orden, aplicadoNotasCredito: 300 }} onSuccess={() => {}} />
    )
    expect(screen.getByText("Notas de crédito aplicadas: $300")).toBeInTheDocument()
    expect(screen.getByText("Pendiente").nextElementSibling?.textContent).toBe("$500")
  })

  it("el descuento se suma a lo que bajaron las NC", () => {
    render(
      <CobrarOrdenDialog open onOpenChange={() => {}} orden={{ ...orden, aplicadoNotasCredito: 300 }} onSuccess={() => {}} />
    )
    fireEvent.click(screen.getByText("+ Aplicar descuento"))
    const inputs = screen.getAllByPlaceholderText("0.00")
    fireEvent.change(inputs[inputs.length - 1], { target: { value: "100" } })
    expect(screen.getByText(/Nuevo pendiente/).textContent).toContain("$400")
  })

  it("si las NC cubren todo lo que faltaba, la orden figura cobrada", () => {
    render(
      <CobrarOrdenDialog open onOpenChange={() => {}} orden={{ ...orden, aplicadoNotasCredito: 800 }} onSuccess={() => {}} />
    )
    expect(screen.getByText(/Cobros de la orden/)).toBeInTheDocument()
    expect(screen.queryByText(/^Cobrar orden/)).not.toBeInTheDocument()
  })

  it("sin NC el pendiente es el de siempre", () => {
    render(<CobrarOrdenDialog open onOpenChange={() => {}} orden={orden} onSuccess={() => {}} />)
    expect(screen.getByText("Pendiente").nextElementSibling?.textContent).toBe("$800")
    expect(screen.queryByText(/Notas de crédito aplicadas/)).not.toBeInTheDocument()
  })
})
