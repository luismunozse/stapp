import { describe, it, expect } from "vitest"
import { formatEstado } from "@/lib/notifications/whatsapp-message"
import { generateEmailContent } from "@/lib/notifications/send-direct"
import { ESTADO_LABELS } from "@/lib/orden-state-machine"
import { ESTADOS_ORDEN } from "@/lib/estado-orden-ui"

// Auditoría 2026-12-09: los avisos mostraban "ENTREGADO_SIN_COBRO" tal cual.
describe("formatEstado", () => {
  it.each([...ESTADOS_ORDEN])("%s tiene etiqueta legible (la de ESTADO_LABELS)", (estado) => {
    expect(formatEstado(estado)).toBe(ESTADO_LABELS[estado])
    expect(formatEstado(estado)).not.toMatch(/_/)
  })

  it("un estado desconocido sale tal cual, sin romper", () => {
    expect(formatEstado("ALGO_NUEVO")).toBe("ALGO_NUEVO")
    expect(formatEstado("")).toBe("")
  })

  it("el mail de cambio de estado usa la etiqueta", () => {
    const { html } = generateEmailContent("CAMBIO_ESTADO", {
      organizationName: "Taller",
      cliente: { id: "c1", nombre: "Ana", telefono: "1" },
      orden: { id: "o1", numeroOrden: 1, dispositivo: "iPhone", estado: "ENTREGADO_SIN_REPARACION" },
    })
    expect(html).not.toContain("ENTREGADO_SIN_REPARACION")
    expect(html).toContain(ESTADO_LABELS.ENTREGADO_SIN_REPARACION)
  })
})
