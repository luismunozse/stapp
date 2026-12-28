import { describe, expect, it } from "vitest"
import { proximaDesde, siguienteFecha, textoFrecuencia } from "@/lib/mantenimientos/fechas"

describe("siguienteFecha", () => {
  it("avanza los meses de la frecuencia y cruza el año", () => {
    expect(siguienteFecha("2027-01-05", 5, 1)).toBe("2027-02-05")
    expect(siguienteFecha("2027-11-05", 5, 3)).toBe("2028-02-05")
    expect(siguienteFecha("2027-12-05", 5, 12)).toBe("2028-12-05")
  })

  it("si el mes no tiene ese día usa el último, y después vuelve al elegido", () => {
    expect(siguienteFecha("2027-01-31", 31, 1)).toBe("2027-02-28")
    expect(siguienteFecha("2027-02-28", 31, 1)).toBe("2027-03-31")
    expect(siguienteFecha("2028-01-30", 30, 1)).toBe("2028-02-29")
  })
})

describe("proximaDesde", () => {
  it("deja la fecha si todavía no pasó", () => {
    expect(proximaDesde("2027-01-05", "2027-01-05", 5, 1)).toBe("2027-01-05")
    expect(proximaDesde("2027-01-05", "2027-03-05", 5, 1)).toBe("2027-03-05")
  })

  it("con varios meses de atraso salta a la primera que no pasó, sin cambiar los meses que tocan", () => {
    expect(proximaDesde("2027-05-10", "2027-01-05", 5, 1)).toBe("2027-06-05")
    expect(proximaDesde("2027-05-10", "2027-01-05", 5, 6)).toBe("2027-07-05")
  })

  it("no arrastra el día recortado de un mes corto", () => {
    expect(proximaDesde("2027-03-01", "2027-01-31", 31, 1)).toBe("2027-03-31")
  })
})

describe("textoFrecuencia", () => {
  it("dice cada cuánto toca", () => {
    expect(textoFrecuencia(5, 1)).toBe("Día 5 de cada mes")
    expect(textoFrecuencia(5, 3)).toBe("Día 5, cada 3 meses")
    expect(textoFrecuencia(5, 12)).toBe("Día 5, una vez por año")
  })
})
