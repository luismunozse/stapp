import { describe, it, expect } from "vitest"
import { siguienteCodigo, siguientesCodigos, formatearDuracion } from "../codigo-y-duracion"

describe("siguienteCodigo", () => {
  it("propone SRV-001 en un catálogo vacío o sin números", () => {
    expect(siguienteCodigo([])).toBe("SRV-001")
    expect(siguienteCodigo(["LIMPIEZA", "FORMATEO"])).toBe("SRV-001")
  })

  it("sigue el mayor número y conserva el ancho", () => {
    expect(siguienteCodigo(["SRV-001", "SRV-007", "SRV-003"])).toBe("SRV-008")
    expect(siguienteCodigo(["S9"])).toBe("S10")
    expect(siguienteCodigo(["SRV-099"])).toBe("SRV-100")
  })

  it("usa el prefijo más común", () => {
    expect(siguienteCodigo(["A-1", "SRV-01", "SRV-02", "A-50"].concat(["SRV-05"]))).toBe("SRV-06")
  })

  it("no repite un código existente escrito con otro ancho", () => {
    expect(siguienteCodigo(["SRV-007", "SRV-8"])).toBe("SRV-009")
  })
})

describe("formatearDuracion", () => {
  it("muestra horas y minutos", () => {
    expect(formatearDuracion(45)).toBe("45 min")
    expect(formatearDuracion(60)).toBe("1 h")
    expect(formatearDuracion(90)).toBe("1 h 30 min")
    expect(formatearDuracion(150)).toBe("2 h 30 min")
  })
})

describe("siguientesCodigos", () => {
  it("genera códigos consecutivos", () => {
    expect(siguientesCodigos(["SRV-004"], 3)).toEqual(["SRV-005", "SRV-006", "SRV-007"])
    expect(siguientesCodigos([], 2)).toEqual(["SRV-001", "SRV-002"])
  })
})
