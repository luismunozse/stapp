// @vitest-environment node
/** Los avisos que el taller le manda a su cliente salían sin ninguna marca: ni logo ni encabezado (2026-12-28). */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { createChainMock, mockSupabaseFrom } from "../api/helpers"

const { sendCustomer } = vi.hoisted(() => ({ sendCustomer: vi.fn() }))
vi.mock("@/lib/email/index", () => ({ sendCustomer, sendPlatform: vi.fn(), proveedorCliente: vi.fn(() => "resend") }))

import { encabezadoTaller } from "@/lib/email/encabezado-taller"
import { generateEmailContent, sendNotificationDirect } from "@/lib/notifications/send-direct"
import { sendTurnoNotification } from "@/lib/turnos/notifications"
import { sendAdminEmail } from "@/lib/email"

const LOGO = "https://cdn.test/logos/org/logo.png"
const IMG = `src="${LOGO}"`
const contexto = {
  organizationName: "Taller Centro", organizationSlug: "centro",
  cliente: { id: "c1", nombre: "Ana", email: "ana@test.com", telefono: "11" },
  orden: { id: "o1", numeroOrden: 7, dispositivo: "A52", estado: "REPARADO", publicToken: "t" },
} as any
const org = (logo_url: string | null) => {
  const cadena = createChainMock({ id: "org-1", notificaciones_email: true, notificaciones_whatsapp: false, plantillas_whatsapp: null, pais: "AR", logo_url })
  mockSupabaseFrom({ organizations: cadena, notification_logs: createChainMock(null), turno_notificaciones: createChainMock(null), clientes: createChainMock({ acepta_whatsapp: false }), users: createChainMock([]) })
  return cadena
}
const html = () => sendCustomer.mock.calls[0][0].html as string

beforeEach(() => {
  vi.clearAllMocks()
  sendCustomer.mockResolvedValue({ id: "m1", proveedor: "resend" })
})

describe("encabezadoTaller", () => {
  it("pone el logo y el nombre, escapados", () => {
    const salida = encabezadoTaller("Taller <b>Uno</b>", `${LOGO}?a=1&b="2`)
    expect(salida).toContain(`src="${LOGO}?a=1&amp;b=&quot;2"`)
    expect(salida).toContain("Taller &lt;b&gt;Uno&lt;/b&gt;")
  })

  it.each([null, undefined, "", "  ", "javascript:alert(1)", "data:image/png;base64,AAAA"])("sin un logo que se pueda mostrar (%s) no agrega nada", (logo) => {
    expect(encabezadoTaller("Taller", logo)).toBe("")
  })
})

describe("avisos automáticos", () => {
  it.each(["CAMBIO_ESTADO", "PRESUPUESTO_DEFINIDO", "GARANTIA_CREADA", "REINGRESO_GARANTIA", "GARANTIA_POR_VENCER", "RECORDATORIO_RETIRO", "OTRO"])("%s lleva el logo antes del texto, una sola vez", (tipo) => {
    const { html } = generateEmailContent(tipo, contexto, LOGO)
    expect(html.split(IMG)).toHaveLength(2)
    expect(html.indexOf(IMG)).toBeLessThan(html.search(/<h2>Hola|<p>Tenés/))
  })

  it("sin logo el correo queda como estaba", () => {
    expect(generateEmailContent("CAMBIO_ESTADO", contexto).html).not.toContain("<img")
  })

  it("al enviar usa el logo del taller", async () => {
    const cadena = org(LOGO)
    await sendNotificationDirect({ organizationId: "org-1", clienteId: "c1", tipo: "CAMBIO_ESTADO", context: contexto } as any)
    expect(cadena.select.mock.calls[0][0]).toContain("logo_url")
    expect(html()).toContain(IMG)
  })
})

describe("avisos de turnos", () => {
  const turno = {
    organizationId: "org-1", organizationName: "Taller Centro", turnoId: "t1", inicio: "2026-12-30T13:00:00Z", tipo: "REPARACION",
    destinatarioNombre: "Ana", destinatarioEmail: "ana@test.com",
  }

  it("lleva el logo del taller", async () => {
    const cadena = org(LOGO)
    await sendTurnoNotification(turno, "confirmacion", ["email"])
    expect(cadena.select.mock.calls[0][0]).toContain("logo_url")
    expect(html()).toContain(IMG)
  })

  it("sin logo queda como estaba", async () => {
    org(null)
    await sendTurnoNotification(turno, "confirmacion", ["email"])
    expect(html()).not.toContain("<img")
  })
})

describe("correo escrito por el taller", () => {
  const correo = { to: "ana@test.com", nombreDestinatario: "Ana", asunto: "Hola", contenido: "x", nombreOrganizacion: "Taller Centro" }

  it("con logo lo firma el taller, no STApp", async () => {
    await sendAdminEmail({ ...correo, logoUrl: LOGO })
    expect(html()).toContain(IMG)
    expect(html()).toContain("Taller Centro</span>")
    expect(html()).not.toContain("icon-192.png")
  })

  it("sin logo queda como estaba", async () => {
    await sendAdminEmail(correo)
    expect(html()).toContain("icon-192.png")
  })
})
