/**
 * El formulario de contacto esperaba 1,5 s y decía "enviado" sin mandar nada.
 * Ahora sale por el canal de plataforma y sólo responde OK si el proveedor lo
 * aceptó.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const { sendPlatform, rateLimitMock } = vi.hoisted(() => ({ sendPlatform: vi.fn(), rateLimitMock: vi.fn() }))
vi.mock("@/lib/email/index", () => ({ sendPlatform, sendCustomer: vi.fn() }))
vi.mock("@/lib/rate-limit-db", () => ({ rateLimitDb: (...args: unknown[]) => rateLimitMock(...args) }))
vi.mock("next/headers", () => ({ headers: async () => ({ get: () => "1.2.3.4" }) }))

import { POST } from "@/app/api/public/contacto/route"
import { CONTACT_EMAIL } from "@/lib/contact"

const VALIDO = {
  nombre: "Juan Pérez",
  email: "juan@ejemplo.com",
  telefono: "11 1234-5678",
  asunto: "Precio",
  mensaje: "Hola,\nquiero saber más.",
  sitio: "",
}

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/public/contacto", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  )

describe("POST /api/public/contacto", () => {
  beforeEach(() => {
    sendPlatform.mockReset().mockResolvedValue({ id: "m1", proveedor: "envialosimple" })
    rateLimitMock.mockReset().mockResolvedValue(true)
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  it("lo manda a la casilla de STApp y la respuesta va a quien escribió", async () => {
    const res = await post(VALIDO)
    expect(res.status).toBe(200)
    expect(sendPlatform).toHaveBeenCalledTimes(1)
    const msg = sendPlatform.mock.calls[0][0]
    expect(msg.to).toBe(CONTACT_EMAIL)
    expect(msg.replyTo).toBe("juan@ejemplo.com")
    expect(msg.subject).toContain("Precio")
    expect(msg.html).toContain("Hola,<br>quiero saber más.")
  })

  it("si el proveedor no lo acepta no dice que se envió", async () => {
    sendPlatform.mockRejectedValue(new Error("401 API key is invalid"))
    const res = await post(VALIDO)
    expect(res.status).toBe(502)
    const body = await res.json()
    expect(body.success).toBeUndefined()
    expect(body.error).toMatch(/no pudimos enviar/i)
    expect(body.error).not.toContain("API key")
  })

  it("escapa todo lo que escribió la persona", async () => {
    const payload = `<img src=x onerror=alert(1)>`
    await post({ ...VALIDO, nombre: payload, telefono: payload, asunto: payload, mensaje: payload })
    const { html, subject } = sendPlatform.mock.calls[0][0]
    expect(html).not.toContain("<img src=x")
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;")
    expect(subject).not.toMatch(/[\r\n]/)
  })

  it("el asunto queda en una sola línea", async () => {
    await post({ ...VALIDO, asunto: "Hola\r\nBcc: otro@ejemplo.com" })
    expect(sendPlatform.mock.calls[0][0].subject).not.toMatch(/[\r\n]/)
  })

  it("campo trampa completo: responde OK y no manda nada", async () => {
    const res = await post({ ...VALIDO, sitio: "https://spam.example" })
    expect(res.status).toBe(200)
    expect(sendPlatform).not.toHaveBeenCalled()
  })

  it("valida en el servidor", async () => {
    expect((await post({ ...VALIDO, email: "no-es-un-correo" })).status).toBe(400)
    expect((await post({ ...VALIDO, mensaje: "   " })).status).toBe(400)
    expect((await post({ ...VALIDO, mensaje: "a".repeat(5001) })).status).toBe(400)
    expect((await post("esto no es json")).status).toBe(400)
    expect(sendPlatform).not.toHaveBeenCalled()
  })

  it("limita los envíos por IP", async () => {
    rateLimitMock.mockResolvedValue(false)
    const res = await post(VALIDO)
    expect(res.status).toBe(429)
    expect(sendPlatform).not.toHaveBeenCalled()
    expect(rateLimitMock.mock.calls[0][0]).toContain("1.2.3.4")
  })
})
