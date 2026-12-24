import { describe, it, expect } from "vitest"
import {
  mesActual,
  mesAnterior,
  ultimosDias,
  esteAnio,
  detectPreset,
  nombreMesCivil,
  rangoDeComparacion,
  etiquetaRango,
  type PeriodRange,
} from "@/lib/finanzas-period"

// 15 de julio de 2026 (getMonth() === 6)
const now = new Date(2026, 6, 15)

describe("finanzas-period", () => {
  it("mesActual → primer y último día del mes en curso", () => {
    expect(mesActual(now)).toEqual({ desde: "2026-07-01", hasta: "2026-07-31" })
  })

  it("mesAnterior → mes previo completo", () => {
    expect(mesAnterior(now)).toEqual({ desde: "2026-06-01", hasta: "2026-06-30" })
  })

  it("ultimosDias(30) → ventana inclusiva de 30 días hasta hoy", () => {
    expect(ultimosDias(30, now)).toEqual({ desde: "2026-06-16", hasta: "2026-07-15" })
  })

  it("esteAnio → 1 ene a 31 dic del año en curso", () => {
    expect(esteAnio(now)).toEqual({ desde: "2026-01-01", hasta: "2026-12-31" })
  })

  it("detectPreset reconoce el preset activo y cae en personalizado", () => {
    expect(detectPreset(mesActual(now), now)).toBe("mes-actual")
    expect(detectPreset(mesAnterior(now), now)).toBe("mes-anterior")
    expect(detectPreset(ultimosDias(30, now), now)).toBe("ultimos-30")
    expect(detectPreset(esteAnio(now), now)).toBe("este-anio")
    const custom: PeriodRange = { desde: "2020-03-01", hasta: "2020-03-10" }
    expect(detectPreset(custom, now)).toBe("personalizado")
  })
})

describe("nombreMesCivil", () => {
  const tz = "America/Argentina/Buenos_Aires"

  // Regresión: en un server UTC (Vercel/CI) el label se corría al mes anterior
  // porque el marcador caía a medianoche UTC y se formateaba en tz negativa.
  it("no se corre al mes anterior aunque el server corra en UTC (offset negativo)", () => {
    expect(nombreMesCivil(2026, 7, tz).completo).toBe("julio de 2026")
    expect(nombreMesCivil(2026, 7, tz).corto).toBe("jul")
  })

  it("respeta el cruce de año en enero", () => {
    expect(nombreMesCivil(2026, 1, tz).completo).toBe("enero de 2026")
    expect(nombreMesCivil(2026, 12, tz).completo).toBe("diciembre de 2026")
  })
})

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
