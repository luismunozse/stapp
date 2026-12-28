/**
 * Revisión 2026-12-23 (tanda 2, punto 4): el correo del presupuesto no nombraba
 * al taller, no traía el enlace para aprobar, decía "Orden #undefined" si no
 * había orden y pedía responder un correo que nadie lee.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const { sendPlatform } = vi.hoisted(() => ({ sendPlatform: vi.fn() }))
vi.mock("@/lib/email/index", () => ({ sendPlatform, sendCustomer: vi.fn() }))

import { sendCotizacionEmail } from "@/lib/email"

const TOKEN = "a".repeat(32)
const base = {
  email: "ana@ejemplo.com",
  nombreCliente: "Ana",
  numeroCotizacion: "P-0002",
  total: 1000,
  pdfBuffer: Buffer.from("pdf"),
  nombreTaller: "Taller Centro",
  slug: "centro",
  publicToken: TOKEN,
}
const enviado = () => sendPlatform.mock.calls[0][0]

describe("correo del presupuesto", () => {
  beforeEach(() => {
    sendPlatform.mockReset().mockResolvedValue({ id: "m1", proveedor: "envialosimple" })
    vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "stapp.com.ar")
  })

  it("nombra al taller y trae el enlace público para aprobar", async () => {
    await sendCotizacionEmail({ ...base, numeroOrden: 7 })
    const { fromName, subject, html } = enviado()
    expect(fromName).toBe("Taller Centro")
    expect(subject).toBe("Presupuesto P-0002 de Taller Centro - Orden #7")
    expect(html).toContain(`href="https://centro.stapp.com.ar/cotizacion/${TOKEN}"`)
    expect(html).toContain("Ver y aprobar el presupuesto")
    expect(html).toContain("Taller Centro")
  })

  it("sin orden no menciona ninguna", async () => {
    await sendCotizacionEmail(base)
    const { subject, html } = enviado()
    expect(subject).toBe("Presupuesto P-0002 de Taller Centro")
    expect(subject + html).not.toContain("undefined")
    expect(html).not.toContain("Orden:")
  })

  it("con correo del taller, la respuesta le llega al taller", async () => {
    await sendCotizacionEmail({ ...base, emailTaller: "hola@centro.com" })
    expect(enviado().replyTo).toBe("hola@centro.com")
    expect(enviado().html).toContain("respondé este correo")
  })

  it("sin correo del taller no invita a responder: da el teléfono", async () => {
    await sendCotizacionEmail({ ...base, telefonoTaller: "11 5555-1234" })
    expect(enviado().replyTo).toBeUndefined()
    expect(enviado().html).not.toMatch(/respond[eé]/i)
    expect(enviado().html).toContain("11 5555-1234")
  })

  it("un informe sin precio no ofrece aprobar", async () => {
    await sendCotizacionEmail({ ...base, esInforme: true })
    expect(enviado().html).not.toMatch(/aprobar|Total del presupuesto/)
    expect(enviado().html).toContain(`/cotizacion/${TOKEN}`)
  })

  it("muestra el diagnóstico, escapado y con sus renglones", async () => {
    await sendCotizacionEmail({ ...base, numeroOrden: 7, diagnostico: "Pantalla rota\nBatería <b>al 60%</b>" })
    expect(enviado().html).toContain("Diagnóstico")
    expect(enviado().html).toContain("Pantalla rota<br>Batería &lt;b&gt;al 60%&lt;/b&gt;")
  })

  it("sin diagnóstico no deja el título suelto", async () => {
    await sendCotizacionEmail({ ...base, diagnostico: null })
    expect(enviado().html).not.toContain("Diagnóstico")
  })

  it("lleva el logo del taller en el encabezado, con el nombre", async () => {
    await sendCotizacionEmail({ ...base, logoUrl: "https://cdn.test/logos/org/logo.png?v=1&x=2" })
    expect(enviado().html).toContain('src="https://cdn.test/logos/org/logo.png?v=1&amp;x=2"')
    expect(enviado().html).toContain("Taller Centro</span>")
  })

  it.each([
    ["sin logo", null],
    ["con el logo en blanco", "  "],
    ["con algo que no es una dirección web", `javascript:alert(1)`],
  ])("%s queda solo el nombre, sin una imagen rota", async (_caso, logoUrl) => {
    await sendCotizacionEmail({ ...base, logoUrl })
    expect(enviado().html).not.toContain("<img")
    expect(enviado().html).toContain("Taller Centro</span>")
  })

  it("escapa el nombre del taller en el HTML y no rompe el remitente", async () => {
    await sendCotizacionEmail({ ...base, nombreTaller: `Taller <b>"Uno"</b>` })
    expect(enviado().html).not.toContain("<b>")
    expect(enviado().fromName).not.toMatch(/[<>"]/)
  })
})
