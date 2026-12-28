import { describe, expect, it } from "vitest"
import { apagaAvisosDePlan, avisoGeneralVisible } from "@/lib/aviso-general"

const aviso = (severity: string, message = "Ya podés instalar la app de Android", active = true) => ({ active, message, severity })

describe("aviso general del superadmin", () => {
  it("se muestra solo si está activo y tiene texto", () => {
    expect(avisoGeneralVisible(aviso("INFO"))).toBe(true)
    expect(avisoGeneralVisible(aviso("INFO", "Hola", false))).toBe(false)
    expect(avisoGeneralVisible(aviso("CRITICAL", "   "))).toBe(false)
    expect(avisoGeneralVisible(null)).toBe(false)
  })

  it("no se muestra uno informativo que dice que todo funciona", () => {
    expect(avisoGeneralVisible(aviso("INFO", "Sistema operativo"))).toBe(false)
    expect(avisoGeneralVisible(aviso("WARNING", "Problema resuelto a medias"))).toBe(true)
  })

  // El de la beta de Android, informativo, dejó sin avisos de suscripción a
  // todos los talleres mientras estuvo activo.
  it("uno informativo no apaga los avisos de plan", () => {
    expect(apagaAvisosDePlan(aviso("INFO"))).toBe(false)
  })

  it("uno de mantenimiento o crítico sí los apaga, solo mientras se muestra", () => {
    expect(apagaAvisosDePlan(aviso("WARNING"))).toBe(true)
    expect(apagaAvisosDePlan(aviso("CRITICAL"))).toBe(true)
    expect(apagaAvisosDePlan(aviso("CRITICAL", "Caída", false))).toBe(false)
    expect(apagaAvisosDePlan(null)).toBe(false)
  })
})
