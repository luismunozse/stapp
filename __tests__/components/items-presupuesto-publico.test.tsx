import { describe, it, expect } from "vitest"
import { render, screen, within } from "@testing-library/react"
import { ItemsPresupuestoPublico } from "@/components/cotizaciones/items-presupuesto-publico"

const items = [
  { id: "1", descripcion: "Módulo", cantidad: 2, precioUnitario: 100, subtotal: 180, descuentoTipo: "porcentaje", descuentoValor: 10, tipoRepuesto: "ALTERNATIVO" },
  { id: "2", descripcion: "Mano de obra", cantidad: 1, precioUnitario: 50, subtotal: 50, tipoRepuesto: "NO_APLICA" },
]

describe("ItemsPresupuestoPublico", () => {
  it("en la lista del celular: descripción, tipo de repuesto, cantidad × precio y total", () => {
    render(<ItemsPresupuestoPublico items={items} moneda="USD" />)
    const [modulo, mano] = within(screen.getByRole("list")).getAllByRole("listitem")
    expect(modulo).toHaveTextContent("Módulo")
    expect(modulo).toHaveTextContent("Repuesto alternativo")
    expect(modulo).toHaveTextContent(/2 × US\$\s100,00 \(-10%\)/)
    expect(modulo).toHaveTextContent(/US\$\s180,00/)
    expect(mano).not.toHaveTextContent("Repuesto")
  })

  it("la columna de descuento sólo aparece si algún ítem lo tiene", () => {
    const { rerender } = render(<ItemsPresupuestoPublico items={items} moneda="ARS" />)
    expect(screen.getByRole("columnheader", { name: "Dto." })).toBeInTheDocument()
    rerender(<ItemsPresupuestoPublico items={[items[1]]} moneda="ARS" />)
    expect(screen.queryByRole("columnheader", { name: "Dto." })).not.toBeInTheDocument()
  })
})
