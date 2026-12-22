import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"

const ctx: { pais: string; ivaTasaNegocio: number | null; ivaTasasNegocio: number[] | null } = {
  pais: "AR",
  ivaTasaNegocio: 21,
  ivaTasasNegocio: null,
}
vi.mock("@/contexts/currency-context", () => ({ useCurrency: () => ctx }))

import { SelectorIvaProducto } from "@/components/inventario/selector-iva-producto"

const opciones = () => {
  fireEvent.click(screen.getByRole("combobox"))
  return screen.getAllByRole("option").map((o) => o.textContent)
}

describe("SelectorIvaProducto", () => {
  beforeEach(() => {
    ctx.ivaTasasNegocio = null
  })

  it("sin tasas del negocio ofrece las del país", () => {
    render(<SelectorIvaProducto value={null} onChange={() => {}} />)
    expect(opciones()).toEqual(["Usa la del negocio (21%)", "0% (Sin IVA)", "10,5%", "21%", "27%"])
  })

  it("con tasas del negocio ofrece solo esas", () => {
    ctx.ivaTasasNegocio = [10.5, 21]
    render(<SelectorIvaProducto value={null} onChange={() => {}} />)
    expect(opciones()).toEqual(["Usa la del negocio (21%)", "10,5%", "21%"])
  })

  it("una tasa guardada que el negocio ya no usa sigue visible", () => {
    ctx.ivaTasasNegocio = [21]
    render(<SelectorIvaProducto value={27} onChange={() => {}} />)
    expect(opciones()).toEqual(["Usa la del negocio (21%)", "21%", "27%"])
  })
})
