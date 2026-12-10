import { describe, it, expect } from "vitest"
import { cuponDiaAFin, cuponDiaAInicio, cuponFechaADia } from "@/lib/catalogo/cupon-fechas"

const AR = "America/Argentina/Buenos_Aires"

describe("fechas de cupones — día de la organización", () => {
  it("guardar y volver a abrir deja el mismo día (antes el fin se corría uno por edición)", () => {
    let fin = "2026-12-10"
    let inicio = "2026-12-01"
    for (let i = 0; i < 5; i++) {
      fin = cuponFechaADia(cuponDiaAFin(fin, AR), AR)
      inicio = cuponFechaADia(cuponDiaAInicio(inicio, AR), AR)
    }
    expect(fin).toBe("2026-12-10")
    expect(inicio).toBe("2026-12-01")
  })

  it("el inicio es las 00:00 locales y el fin el último instante del día local", () => {
    expect(cuponDiaAInicio("2026-12-01", AR)).toBe("2026-12-01T03:00:00.000Z")
    expect(cuponDiaAFin("2026-12-10", AR)).toBe("2026-12-11T02:59:59.999Z")
  })

  it("lee bien lo que guardó la versión anterior", () => {
    // Fin viejo: 23:59:59 del navegador en Argentina → ya es el día siguiente en UTC.
    expect(cuponFechaADia("2026-12-11T02:59:59.000Z", AR)).toBe("2026-12-10")
    expect(cuponFechaADia("2026-12-11T02:59:59+00:00", AR)).toBe("2026-12-10")
    // Inicio viejo: medianoche UTC del día escrito (se mostraba el día anterior).
    expect(cuponFechaADia("2026-12-01T00:00:00.000Z", AR)).toBe("2026-12-01")
    expect(cuponFechaADia("2026-12-01T00:00:00+00:00", AR)).toBe("2026-12-01")
  })

  it("sin fecha o con basura devuelve vacío / null", () => {
    expect(cuponFechaADia(null, AR)).toBe("")
    expect(cuponFechaADia("no-es-fecha", AR)).toBe("")
    expect(cuponDiaAInicio("", AR)).toBeNull()
    expect(cuponDiaAFin("", AR)).toBeNull()
  })
})
