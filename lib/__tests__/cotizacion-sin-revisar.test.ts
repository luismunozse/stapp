import { describe, it, expect } from "vitest"
import { detalleSinRevisar, equipoConArticulo, etiquetaCasillaSinRevisar } from "../cotizacion-sin-revisar"

describe("presupuesto sin revisar", () => {
  it("concuerda el artículo con el término de la org", () => {
    expect(equipoConArticulo("Vehículo")).toBe("El vehículo")
    expect(equipoConArticulo("Moto")).toBe("La moto")
    expect(equipoConArticulo("Equipo")).toBe("El equipo")
    expect(equipoConArticulo("TV")).toBe("El TV")
    expect(equipoConArticulo("")).toBe("El equipo")
  })

  it("arma la etiqueta y la aclaración", () => {
    expect(etiquetaCasillaSinRevisar("Vehículo")).toBe("El vehículo no ingresó al taller")
    expect(detalleSinRevisar("Rodado")).toBe(
      "El rodado no ingresó al taller. Los valores son estimativos y pueden cambiar cuando se revise.",
    )
  })
})
