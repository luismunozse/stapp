import { describe, it, expect } from "vitest"
import { sumarMeses } from "@/lib/subscriptions/periodo"

// Auditoría 2026-12-09 (bajos): `setMonth(+1)` desbordaba a fin de mes.
const mas = (iso: string, meses: number) => sumarMeses(new Date(iso), meses).toISOString()

describe("sumarMeses", () => {
  it("un día cualquiera cae en el mismo día del mes siguiente", () => {
    expect(mas("2027-03-15T10:30:00.000Z", 1)).toBe("2027-04-15T10:30:00.000Z")
  })

  it("31 de enero + 1 mes = último día de febrero, no 3 de marzo", () => {
    expect(mas("2027-01-31T10:00:00.000Z", 1)).toBe("2027-02-28T10:00:00.000Z")
  })

  it("en año bisiesto, 29 de febrero", () => {
    expect(mas("2028-01-31T10:00:00.000Z", 1)).toBe("2028-02-29T10:00:00.000Z")
  })

  it("31 de agosto + 1 mes = 30 de septiembre", () => {
    expect(mas("2027-08-31T00:00:00.000Z", 1)).toBe("2027-09-30T00:00:00.000Z")
  })

  it("plan anual desde un 29 de febrero vence el 28", () => {
    expect(mas("2028-02-29T12:00:00.000Z", 12)).toBe("2029-02-28T12:00:00.000Z")
  })

  it("cruza de año", () => {
    expect(mas("2026-12-09T08:00:00.000Z", 1)).toBe("2027-01-09T08:00:00.000Z")
  })

  it("no modifica la fecha que recibe", () => {
    const desde = new Date("2027-01-31T10:00:00.000Z")
    sumarMeses(desde, 1)
    expect(desde.toISOString()).toBe("2027-01-31T10:00:00.000Z")
  })
})
