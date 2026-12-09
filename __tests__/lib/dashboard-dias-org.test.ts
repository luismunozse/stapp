import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { from: vi.fn() } }))

import { diaDeLaOrg, restarDias, ultimos7Dias } from "@/lib/dashboard/datos"
import { rotuloDiaIngresos } from "@/components/dashboard/ingresos-chart"

const AR = "America/Argentina/Buenos_Aires"

describe("dashboard: días calendario de la organización", () => {
  it("una venta de las 22:00 de Argentina cae en su día local, no en el de UTC", () => {
    // 22:00 del 9/12 en Argentina = 01:00 UTC del 10/12.
    expect(diaDeLaOrg("2026-12-10T01:00:00.000Z", AR)).toBe("2026-12-09")
    expect(diaDeLaOrg("2026-12-09T15:00:00.000Z", AR)).toBe("2026-12-09")
  })

  it("una fecha sin hora se respeta tal cual", () => {
    expect(diaDeLaOrg("2026-12-09", AR)).toBe("2026-12-09")
  })

  it("los últimos 7 días terminan en el hoy local aunque en UTC ya sea mañana", () => {
    const now = new Date("2026-12-10T01:00:00.000Z") // 22:00 AR del 9
    const dias = ultimos7Dias(AR, now)
    expect(dias).toHaveLength(7)
    expect(dias[6]).toBe("2026-12-09")
    expect(dias[0]).toBe("2026-12-03")
  })

  it("restarDias cruza el cambio de mes y de año", () => {
    expect(restarDias("2027-01-02", 6)).toBe("2026-12-27")
  })

  it("el rótulo de la barra es el del mismo día (antes mostraba el anterior)", () => {
    // 9/12/2026 es miércoles.
    const rotulo = rotuloDiaIngresos("2026-12-09")
    expect(rotulo).toMatch(/mi[ée]/i)
    expect(rotulo).toMatch(/\b9\b/)
  })
})
