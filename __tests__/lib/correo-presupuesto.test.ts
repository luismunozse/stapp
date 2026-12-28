// @vitest-environment node
/** El correo automático de presupuesto pedía confirmar sin decir dónde y escribía "$150,000". */
import { describe, it, expect } from "vitest"
import { generateEmailContent } from "@/lib/notifications/send-direct"

const correo = (orden: Record<string, unknown> = {}, moneda = "ARS", slug: string | null = "taller") =>
  generateEmailContent("PRESUPUESTO_DEFINIDO", {
    organizationName: "Taller Demo",
    organizationSlug: slug,
    moneda,
    cliente: { id: "c1", nombre: "Ana", telefono: "3515551234" },
    orden: { id: "o1", numeroOrden: 7, dispositivo: "iPhone", estado: "PRESUPUESTADO", presupuesto: 150000, publicToken: "tok-1", ...orden },
  }).html.replace(/\s+/g, " ")

describe("correo de presupuesto", () => {
  it("lleva al cliente a la página donde se aprueba", () => {
    const html = correo()
    expect(html).toMatch(/href="https:\/\/taller\.[^"]+\/seguimiento\/tok-1"/)
    expect(html).toMatch(/aprobarlo o rechazarlo/)
  })

  // La página de seguimiento solo deja aprobar una orden en estado Presupuestado.
  it("si la orden no espera aprobación, no promete que se puede aprobar ahí", () => {
    const html = correo({ estado: "EN_DIAGNOSTICO" })
    expect(html).toContain("/seguimiento/tok-1")
    expect(html).not.toMatch(/aprobarlo/)
    expect(html).toMatch(/comunicate con Taller Demo/)
  })

  it("sin enlace público dice con quién hablar", () => {
    const html = correo({ publicToken: null })
    expect(html).not.toContain("/seguimiento/")
    expect(html).toMatch(/comunicate con Taller Demo/)
  })

  it("escribe el monto como en la Argentina, y en dólares si el taller trabaja en dólares", () => {
    expect(correo()).toMatch(/\$ ?150\.000,00/)
    expect(correo()).not.toContain("150,000")
    expect(correo({}, "USD")).toMatch(/US\$\s?150\.000,00/)
  })
})
