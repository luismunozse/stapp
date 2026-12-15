import { describe, it, expect } from "vitest"
import { resolverPeriodo, variacion, diasEntre } from "@/lib/ventas/periodo-resumen"

describe("resolverPeriodo", () => {
  const hoy = "2026-12-12" // sábado

  it("sin período es el mes en curso, contra el mes pasado hasta el mismo día", () => {
    const r = resolverPeriodo({}, hoy)
    expect(r.periodo).toBe("mes")
    expect(r.actual).toEqual({ desde: "2026-12-01", hasta: "2026-12-12" })
    expect(r.anterior).toEqual({ desde: "2026-11-01", hasta: "2026-11-12" })
  })

  it("el 31 de marzo compara con febrero entero, no se pasa a marzo", () => {
    const r = resolverPeriodo({ periodo: "mes" }, "2026-03-31")
    expect(r.anterior).toEqual({ desde: "2026-02-01", hasta: "2026-02-28" })
  })

  it("hoy contra ayer", () => {
    const r = resolverPeriodo({ periodo: "hoy" }, "2026-01-01")
    expect(r.actual).toEqual({ desde: "2026-01-01", hasta: "2026-01-01" })
    expect(r.anterior).toEqual({ desde: "2025-12-31", hasta: "2025-12-31" })
  })

  it("la semana arranca el lunes y se compara con los mismos días de la anterior", () => {
    const r = resolverPeriodo({ periodo: "semana" }, hoy)
    expect(r.actual).toEqual({ desde: "2026-12-07", hasta: "2026-12-12" })
    expect(r.anterior).toEqual({ desde: "2026-11-30", hasta: "2026-12-05" })
    // un domingo sigue siendo de la semana que arrancó el lunes anterior
    expect(resolverPeriodo({ periodo: "semana" }, "2026-12-13").actual.desde).toBe("2026-12-07")
  })

  it("mes anterior completo, contra el mes previo completo (cruzando el año)", () => {
    const r = resolverPeriodo({ periodo: "mes_anterior" }, "2026-01-15")
    expect(r.actual).toEqual({ desde: "2025-12-01", hasta: "2025-12-31" })
    expect(r.anterior).toEqual({ desde: "2025-11-01", hasta: "2025-11-30" })
  })

  it("últimos 30 días contra los 30 previos", () => {
    const r = resolverPeriodo({ periodo: "30d" }, hoy)
    expect(diasEntre(r.actual.desde, r.actual.hasta)).toBe(30)
    expect(r.anterior.hasta).toBe("2026-11-12")
    expect(diasEntre(r.anterior.desde, r.anterior.hasta)).toBe(30)
  })

  it("un rango a medida se compara con el mismo largo inmediatamente antes", () => {
    const r = resolverPeriodo({ periodo: "rango", desde: "2026-10-10", hasta: "2026-10-19" }, hoy)
    expect(r.actual).toEqual({ desde: "2026-10-10", hasta: "2026-10-19" })
    expect(r.anterior).toEqual({ desde: "2026-09-30", hasta: "2026-10-09" })
  })

  it.each([
    [{ desde: "2026-10-19", hasta: "2026-10-10" }],
    [{ desde: "2026-02-30", hasta: "2026-03-10" }],
    [{ desde: "2024-01-01", hasta: "2026-01-01" }],
    [{ desde: "ayer", hasta: "hoy" }],
    [{}],
  ])("un rango inválido (%o) cae en el mes en curso", (fechas) => {
    expect(resolverPeriodo({ periodo: "rango", ...fechas }, hoy).periodo).toBe("mes")
  })

  it("un período desconocido cae en el mes en curso", () => {
    expect(resolverPeriodo({ periodo: "trimestre" }, hoy).periodo).toBe("mes")
  })
})

describe("variacion", () => {
  it("porcentaje contra el anterior; null si antes no hubo nada", () => {
    expect(variacion(120, 100)).toBe(20)
    expect(variacion(50, 100)).toBe(-50)
    expect(variacion(10, 0)).toBeNull()
  })
})
