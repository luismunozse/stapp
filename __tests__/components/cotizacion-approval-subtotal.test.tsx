import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"

vi.mock("@/components/firma/signature-pad", () => ({ SignaturePad: () => null }))

import { CotizacionApproval } from "@/components/seguimiento/cotizacion-approval"
import { formatCurrencyValue } from "@/lib/currency"

// Lo que guarda POST /api/cotizaciones: subtotal = suma de ítems (antes del
// descuento global y del IVA); total = (subtotal − descuento) + iva.
const cotizacion = {
  id: "cot-1",
  numeroCotizacion: "COT-1",
  estado: "ENVIADA",
  fechaVencimiento: null,
  notas: null,
  subtotal: 1000,
  iva: 189, // 21% de 900
  total: 1089,
  createdAt: "2026-12-01T12:00:00Z",
  publicToken: "tok",
  firmaAprobacion: null,
  firmaMime: null,
  fechaAprobacion: null,
  descuentoGlobalTipo: "porcentaje",
  descuentoGlobalValor: 10,
  ivaPorcentaje: 21,
  items: [{ id: "i1", descripcion: "Pantalla", cantidad: 1, precioUnitario: 1000, subtotal: 1000 }],
}

describe("CotizacionApproval — desglose de totales", () => {
  it("Subtotal − Descuento + IVA = Total (antes el Subtotal sumaba IVA y descuento)", () => {
    render(<CotizacionApproval token="tok" cotizacion={cotizacion} dispositivo="iPhone" />)

    // El último "Subtotal" es el del desglose (el otro es el encabezado de los ítems).
    const fila = screen.getAllByText("Subtotal").at(-1)!.parentElement!
    expect(fila.textContent).toContain(formatCurrencyValue(1000, "ARS"))
    expect(fila.textContent).not.toContain(formatCurrencyValue(1289, "ARS"))
  })
})
