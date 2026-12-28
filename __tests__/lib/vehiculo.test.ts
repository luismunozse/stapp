import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { nombreVehiculo, normalizarPatente, rubroConVehiculos } from "@/lib/vehiculos/vehiculo"

describe("vehículos", () => {
  it.each([["ab 123-cd", "AB123CD"], ["ABC123", "ABC123"], ["s/n", null], ["no tiene", null], ["", null], [null, null], ["123456789012345", null]])(
    "normaliza %s", (entrada, esperado) => expect(normalizarPatente(entrada)).toBe(esperado))

  it("solo aplica al rubro automotor", () => {
    expect(rubroConVehiculos("automotor")).toBe(true)
    expect(rubroConVehiculos("motos-bicicletas")).toBe(false)
    expect(rubroConVehiculos(null)).toBe(false)
  })

  it("nombra con lo que haya", () => {
    expect(nombreVehiculo({ patente: "AB123CD", marca: "Ford", modelo: "Fiesta", anio: null })).toBe("Ford Fiesta")
    expect(nombreVehiculo({ patente: "AB123CD", marca: null, modelo: null, anio: null })).toBe("AB123CD")
  })
})

describe("migración 454", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/454_vehiculos.sql"), "utf8")
  it("cierra la tabla y no puede impedir que se guarde una orden", () => {
    expect(sql).toContain("REVOKE ALL ON public.vehiculos FROM PUBLIC, anon, authenticated;")
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY")
    expect(sql).toMatch(/EXCEPTION WHEN OTHERS THEN[\s\S]*RETURN NEW/)
  })
  it("borrar un cliente o un vehículo no borra lo demás", () => {
    expect(sql).toMatch(/REFERENCES public\.clientes\(id\) ON DELETE SET NULL/)
    expect(sql).toMatch(/REFERENCES public\.vehiculos\(id\) ON DELETE SET NULL/)
  })
})
