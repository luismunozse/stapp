import { describe, it, expect } from "vitest"
import { hoyLocal, rangoRapido, rangoRapidoActivo } from "@/lib/ventas/rangos-rapidos"

describe("rangos rápidos", () => {
  const hoy = "2026-12-16" // miércoles

  it("hoy, esta semana (desde el lunes) y este mes", () => {
    expect(rangoRapido("hoy", hoy)).toEqual({ desde: hoy, hasta: hoy })
    expect(rangoRapido("semana", hoy)).toEqual({ desde: "2026-12-14", hasta: hoy })
    expect(rangoRapido("mes", hoy)).toEqual({ desde: "2026-12-01", hasta: hoy })
  })

  it("reconoce qué atajo está puesto", () => {
    expect(rangoRapidoActivo("2026-12-14", hoy, hoy)).toBe("semana")
    expect(rangoRapidoActivo("2026-12-02", hoy, hoy)).toBeNull()
  })

  it("hoyLocal usa el reloj del navegador", () => {
    expect(hoyLocal(new Date(2026, 0, 5, 23, 30))).toBe("2026-01-05")
  })
})
