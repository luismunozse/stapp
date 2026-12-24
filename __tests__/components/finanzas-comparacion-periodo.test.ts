import { describe, it, expect } from "vitest"
import { calcularCambio, etiquetaRango, rangoDeComparacion } from "@/components/finanzas/comparacion-periodo"

// Un mes en curso contra el mes anterior entero mostraba siempre una caída falsa
// (auditoría impeccable 2026-12-23, 1.10).
describe("rangoDeComparacion", () => {
  const comparar = (desde: string, hasta: string, hoy: string) => rangoDeComparacion({ desde, hasta }, hoy)

  it("mes en curso → los mismos días del mes anterior", () => {
    expect(comparar("2026-12-01", "2026-12-31", "2026-12-23")).toEqual({ desde: "2026-11-01", hasta: "2026-11-23" })
  })

  it("mes cerrado → el mes anterior completo, tenga los días que tenga", () => {
    expect(comparar("2026-11-01", "2026-11-30", "2026-12-23")).toEqual({ desde: "2026-10-01", hasta: "2026-10-31" })
    expect(comparar("2026-03-01", "2026-03-31", "2026-12-23")).toEqual({ desde: "2026-02-01", hasta: "2026-02-28" })
  })

  it("el día 31 (o 29, 30) contra un mes más corto llega hasta su último día", () => {
    expect(comparar("2026-12-01", "2026-12-31", "2026-12-31")).toEqual({ desde: "2026-11-01", hasta: "2026-11-30" })
    expect(comparar("2026-03-01", "2026-03-31", "2026-03-30")).toEqual({ desde: "2026-02-01", hasta: "2026-02-28" })
    expect(comparar("2028-03-01", "2028-03-31", "2028-03-30")).toEqual({ desde: "2028-02-01", hasta: "2028-02-29" })
  })

  it("enero se compara con diciembre del año anterior", () => {
    expect(comparar("2027-01-01", "2027-01-31", "2027-01-05")).toEqual({ desde: "2026-12-01", hasta: "2026-12-05" })
  })

  it("año en curso → los mismos días del año anterior; año cerrado → el año anterior", () => {
    expect(comparar("2026-01-01", "2026-12-31", "2026-12-23")).toEqual({ desde: "2025-01-01", hasta: "2025-12-23" })
    expect(comparar("2025-01-01", "2025-12-31", "2026-12-23")).toEqual({ desde: "2024-01-01", hasta: "2024-12-31" })
  })

  it("cualquier otro rango → la misma cantidad de días justo antes", () => {
    expect(comparar("2026-11-24", "2026-12-23", "2026-12-23")).toEqual({ desde: "2026-10-25", hasta: "2026-11-23" })
  })

  it("un rango que todavía no empezó no se compara", () => {
    expect(comparar("2027-01-01", "2027-01-31", "2026-12-23")).toBeNull()
  })
})

describe("etiquetaRango", () => {
  it.each([
    [{ desde: "2026-11-01", hasta: "2026-11-23" }, "1 al 23 de noviembre"],
    [{ desde: "2026-10-01", hasta: "2026-10-31" }, "octubre"],
    [{ desde: "2025-12-01", hasta: "2025-12-31" }, "diciembre de 2025"],
    [{ desde: "2026-11-01", hasta: "2026-11-01" }, "1 de noviembre"],
    [{ desde: "2026-10-25", hasta: "2026-11-23" }, "25 de octubre al 23 de noviembre"],
    [{ desde: "2025-01-01", hasta: "2025-12-23" }, "1 de enero al 23 de diciembre de 2025"],
  ])("%o → %s", (rango, texto) => {
    expect(etiquetaRango(rango, "2026-12-23")).toBe(texto)
  })
})

describe("calcularCambio", () => {
  it("el porcentaje va sin signo: el sentido lo da la flecha", () => {
    expect(calcularCambio(80, 100, "octubre")).toMatchObject({ pct: 20, direction: "down" })
    expect(calcularCambio(112.34, 100, "octubre")).toMatchObject({ pct: 12.3, direction: "up" })
    expect(calcularCambio(100, 100, "octubre")).toMatchObject({ pct: 0, direction: "neutral" })
  })

  it("salir de una pérdida es una suba", () => {
    expect(calcularCambio(50, -100, "octubre")).toMatchObject({ pct: 150, direction: "up" })
  })

  it("sin datos del período comparado no inventa un porcentaje", () => {
    expect(calcularCambio(100, 0, "octubre")).toBeNull()
    expect(calcularCambio(100, undefined, "octubre")).toBeUndefined()
    expect(calcularCambio(0, 0, "octubre")).toBeUndefined()
  })
})
