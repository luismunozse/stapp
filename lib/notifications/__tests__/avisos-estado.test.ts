import { describe, it, expect } from "vitest"
import { esAvisoDeEstadoOmitido, normalizarOmitidos } from "@/lib/notifications/avisos-estado"

describe("avisos por estado (mig. 447)", () => {
  it("sin lista se avisa en todos los estados", () => {
    expect(esAvisoDeEstadoOmitido("CAMBIO_ESTADO", "EN_DIAGNOSTICO", null)).toBe(false)
    expect(esAvisoDeEstadoOmitido("CAMBIO_ESTADO", "EN_DIAGNOSTICO", [])).toBe(false)
  })

  it("omite solo el aviso de cambio de estado de los estados elegidos", () => {
    const omitidos = ["EN_DIAGNOSTICO", "EN_REPARACION"]
    expect(esAvisoDeEstadoOmitido("CAMBIO_ESTADO", "EN_DIAGNOSTICO", omitidos)).toBe(true)
    expect(esAvisoDeEstadoOmitido("CAMBIO_ESTADO", "REPARADO", omitidos)).toBe(false)
    expect(esAvisoDeEstadoOmitido("PRESUPUESTO_DEFINIDO", "EN_DIAGNOSTICO", omitidos)).toBe(false)
    expect(esAvisoDeEstadoOmitido("CAMBIO_ESTADO", undefined, omitidos)).toBe(false)
  })

  it("normaliza: descarta basura y repetidos", () => {
    expect(normalizarOmitidos(["RECIBIDO", "RECIBIDO", "NO_EXISTE", 3])).toEqual(["RECIBIDO"])
    expect(normalizarOmitidos("RECIBIDO")).toEqual([])
  })
})
