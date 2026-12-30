import { describe, it, expect } from "vitest"
import { esNavidad } from "@/lib/navidad"

describe("esNavidad (8/12 al 6/1 inclusive, hora argentina)", () => {
  it.each([
    ["7/12 23:59", "2026-12-07T23:59:00-03:00", false],
    ["8/12 00:00", "2026-12-08T00:00:00-03:00", true],
    ["25/12", "2026-12-25T12:00:00-03:00", true],
    ["1/1", "2027-01-01T00:00:00-03:00", true],
    ["6/1 23:59", "2027-01-06T23:59:00-03:00", true],
    ["7/1 00:00", "2027-01-07T00:00:00-03:00", false],
    ["julio", "2027-07-09T12:00:00-03:00", false],
  ])("%s", (_nombre, fecha, esperado) => {
    expect(esNavidad(new Date(fecha))).toBe(esperado)
  })
})
