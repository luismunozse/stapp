import { describe, it, expect } from "vitest"
import { recotizarLineas, respuestaRecotizar } from "@/lib/currency/recotizar-orden"
import { motivoBloqueoDivisa, type CotizacionLineaNueva } from "@/components/ordenes/divisa-orden"

describe("recotizarLineas", () => {
  const lineas = [
    { tabla: "repuesto" as const, id: "r1", nombre: "Pantalla", cantidad: 2, precioOrigen: 10, precioLocal: 17000 },
    { tabla: "servicio" as const, id: "s1", nombre: "MO", cantidad: 1, precioOrigen: 20.5, precioLocal: 34850 },
  ]

  it("recalcula desde el precio de origen, nunca desde el local anterior", () => {
    const v = recotizarLineas(lineas, 1800, 10)
    expect(v.lineas.map((l) => l.precioLocalNuevo)).toEqual([18000, 36900])
    expect(v.subtotalDivisaAnterior).toBe(68850)
    expect(v.subtotalDivisaNuevo).toBe(72900)
    expect(v.diferencia).toBe(4050)
  })

  it("con la misma cotización no cambia nada", () => {
    const v = recotizarLineas(lineas, 1700, 10)
    expect(v.diferencia).toBe(0)
  })

  it("los errores de validación son 400; el resto, 409; no encontrada, 404", () => {
    expect(respuestaRecotizar("MOTIVO").status).toBe(400)
    expect(respuestaRecotizar("LINEAS_CAMBIARON").status).toBe(409)
    expect(respuestaRecotizar("COBRADA").status).toBe(409)
    expect(respuestaRecotizar("NO_ENCONTRADA").status).toBe(404)
  })
})

describe("motivoBloqueoDivisa", () => {
  const ok: CotizacionLineaNueva = { habilitada: true, monedaExtranjera: "USD", tipoCambio: 1700, deLaOrden: false, unidad: 10 }

  it("moneda local nunca se bloquea", () => {
    expect(motivoBloqueoDivisa(null, { ...ok, habilitada: false })).toBeNull()
  })
  it("función apagada, otra divisa y sin cotización", () => {
    expect(motivoBloqueoDivisa("USD", { ...ok, habilitada: false })).toBe("DESHABILITADA")
    expect(motivoBloqueoDivisa("EUR", ok)).toBe("OTRA_DIVISA")
    expect(motivoBloqueoDivisa("USD", { ...ok, tipoCambio: null })).toBe("SIN_COTIZACION")
    expect(motivoBloqueoDivisa("USD", ok)).toBeNull()
  })
})
