import { describe, it, expect } from "vitest"
import { ventanaSaludoAnioNuevo } from "@/lib/anio-nuevo"

const iso = (ms: number) => new Date(ms).toISOString()

describe("ventanaSaludoAnioNuevo (31/12 00:00 al 6/1 23:59 en la hora de cada taller)", () => {
  it.each([
    ["America/Argentina/Buenos_Aires", "2026-12-31T03:00:00.000Z", "2027-01-07T03:00:00.000Z"],
    ["America/Mexico_City", "2026-12-31T06:00:00.000Z", "2027-01-07T06:00:00.000Z"],
    ["America/La_Paz", "2026-12-31T04:00:00.000Z", "2027-01-07T04:00:00.000Z"],
    ["America/Lima", "2026-12-31T05:00:00.000Z", "2027-01-07T05:00:00.000Z"],
    ["Europe/Madrid", "2026-12-30T23:00:00.000Z", "2027-01-06T23:00:00.000Z"],
  ])("%s", (zona, inicio, fin) => {
    const ventana = ventanaSaludoAnioNuevo(zona)
    expect([iso(ventana.inicio), iso(ventana.fin)]).toEqual([inicio, fin])
  })

  it.each([undefined, null, "", "Zona/Inventada"])("sin zona válida (%s) usa la argentina y no rompe", (zona) => {
    expect(ventanaSaludoAnioNuevo(zona)).toEqual(ventanaSaludoAnioNuevo("America/Argentina/Buenos_Aires"))
  })
})
