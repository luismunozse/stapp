import { describe, it, expect } from "vitest"
import { render } from "@testing-library/react"
import TerminosPage from "@/app/legal/terminos/page"

// Los Términos no pueden contradecir lo que hace el sistema: al cancelar, la
// cuenta pasa al plan Free y los datos se siguen pudiendo exportar.
describe("Términos de Servicio: cancelar y exportar", () => {
  const texto = () => {
    const { container } = render(<TerminosPage />)
    return (container.textContent ?? "").replace(/\s+/g, " ")
  }

  it("cancelar la suscripción pasa la cuenta a Free y no corta la exportación", () => {
    expect(texto()).toContain(
      "Si cancelás la suscripción, tu cuenta pasa al plan Free y podés seguir exportando tus datos."
    )
    expect(texto()).not.toContain("antes de la cancelación")
  })

  it("eliminar la cuenta sí obliga a descargar antes", () => {
    expect(texto()).toContain(
      "Si eliminás la cuenta, descargalos antes: pasados los 30 días, el borrado es definitivo."
    )
  })
})
