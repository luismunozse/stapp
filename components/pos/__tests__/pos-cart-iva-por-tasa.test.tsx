// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { PosCart } from "@/components/pos/pos-cart"
import type { PosCartItem } from "@/components/pos/pos-types"

function item(lineId: string, ivaTasa: number | null): PosCartItem {
  return {
    lineId, inventarioId: lineId, nombre: `Prod ${lineId}`, codigo: "",
    precioUnitario: 1000, cantidad: 1, stockDisponible: 10,
    diasGarantia: 0, descuento: 0, tipoDescuento: "MONTO",
    porcentajeDescuento: 0, trackeaSeries: false, serieIds: [], ivaTasa,
  }
}

const noop = vi.fn()
function props(items: PosCartItem[]) {
  return {
    items,
    cliente: { id: null, nombre: "", telefono: "" },
    onUpdateQuantity: noop, onRemoveItem: noop, onSetPrecio: noop, onSetGarantia: noop,
    onSetItemDescuento: noop, onSetSerieIds: noop, onSetCliente: noop, onCheckout: noop,
    onHoldSale: noop, onRecallSale: noop, onClearCart: noop, heldCount: 0,
    showClienteSearch: false, onToggleClienteSearch: noop,
    descuentoGlobal: null, descuentoMotivo: "", onSetDescuentoGlobal: noop, onSetDescuentoMotivo: noop,
    fiscal: { regimen: "ADITIVO" as const, tasa: 21, redondeoEfectivo: 0 },
  }
}

describe("PosCart - IVA por tasa", () => {
  it("con una sola tasa muestra la fila de siempre", () => {
    render(<PosCart {...(props([item("a", null)]) as any)} />)
    expect(screen.getByText("IVA (21%)")).toBeTruthy()
    expect(screen.queryByText("IVA (10,5%)")).toBeNull()
  })

  it("con dos tasas muestra una fila por tasa", () => {
    render(<PosCart {...(props([item("a", null), item("b", 10.5)]) as any)} />)
    expect(screen.getByText("IVA (21%)")).toBeTruthy()
    expect(screen.getByText("IVA (10,5%)")).toBeTruthy()
  })
})
