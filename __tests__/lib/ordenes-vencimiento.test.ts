import { describe, it, expect } from "vitest"
import {
  diasParaVencer,
  ordenVencida,
  ordenVenceHoy,
  limitesHoyUtc,
  ESTADOS_SIN_VENCIMIENTO,
} from "@/lib/ordenes/vencimiento"

const AR = "America/Argentina/Buenos_Aires"
// fecha_prometida se guarda anclada al mediodía UTC = 9:00 de Argentina.
const PROMETIDA_10 = "2026-12-10T12:00:00.000Z"

describe("vencimiento de órdenes por día de la organización", () => {
  it("no está vencida a las 9:01 del día prometido (antes daba Vencida)", () => {
    const now = new Date("2026-12-10T12:01:00.000Z") // 09:01 AR
    expect(ordenVencida(PROMETIDA_10, "EN_REPARACION", AR, now)).toBe(false)
    expect(ordenVenceHoy(PROMETIDA_10, "EN_REPARACION", AR, now)).toBe(true)
    expect(diasParaVencer(PROMETIDA_10, "EN_REPARACION", AR, now)).toBe(0)
  })

  it("sigue sin vencer a las 23:30 locales del día prometido (ya es mañana en UTC)", () => {
    const now = new Date("2026-12-11T02:30:00.000Z") // 23:30 AR del 10
    expect(ordenVencida(PROMETIDA_10, "RECIBIDO", AR, now)).toBe(false)
    expect(ordenVenceHoy(PROMETIDA_10, "RECIBIDO", AR, now)).toBe(true)
  })

  it("vence recién al día siguiente local", () => {
    const now = new Date("2026-12-11T03:00:00.000Z") // 00:00 AR del 11
    expect(ordenVencida(PROMETIDA_10, "RECIBIDO", AR, now)).toBe(true)
    expect(diasParaVencer(PROMETIDA_10, "RECIBIDO", AR, now)).toBe(-1)
  })

  it("cuenta días calendario, no bloques de 24 h", () => {
    const now = new Date("2026-12-09T02:00:00.000Z") // 23:00 AR del 8
    expect(diasParaVencer(PROMETIDA_10, "RECIBIDO", AR, now)).toBe(2)
    const tarde = new Date("2026-12-09T23:00:00.000Z") // 20:00 AR del 9
    expect(diasParaVencer(PROMETIDA_10, "RECIBIDO", AR, tarde)).toBe(1)
  })

  it("los estados cerrados no vencen, incluidos ENTREGADO_SIN_COBRO y SIN_FALLA_DETECTADA", () => {
    const now = new Date("2026-12-20T15:00:00.000Z")
    for (const estado of ESTADOS_SIN_VENCIMIENTO) {
      expect(ordenVencida(PROMETIDA_10, estado, AR, now)).toBe(false)
      expect(diasParaVencer(PROMETIDA_10, estado, AR, now)).toBeNull()
    }
    expect(ESTADOS_SIN_VENCIMIENTO).toContain("ENTREGADO_SIN_COBRO")
    expect(ESTADOS_SIN_VENCIMIENTO).toContain("SIN_FALLA_DETECTADA")
    expect(ordenVencida(PROMETIDA_10, "REPARADO", AR, now)).toBe(true)
  })

  it("sin fecha prometida no hay vencimiento", () => {
    expect(diasParaVencer(null, "RECIBIDO", AR)).toBeNull()
    expect(ordenVencida(undefined, "RECIBIDO", AR)).toBe(false)
    expect(ordenVencida("no-es-fecha", "RECIBIDO", AR)).toBe(false)
  })

  it("limitesHoyUtc acota el día local: el mediodía UTC de hoy cae adentro", () => {
    const now = new Date("2026-12-11T01:00:00.000Z") // 22:00 AR del 10
    const { desde, hasta } = limitesHoyUtc(AR, now)
    expect(desde).toBe("2026-12-10T03:00:00.000Z")
    expect(hasta).toBe("2026-12-11T02:59:59.999Z")
    expect(PROMETIDA_10 >= desde && PROMETIDA_10 <= hasta).toBe(true)
  })
})
