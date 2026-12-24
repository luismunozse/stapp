/**
 * Auditoría 2026-12-09 §2.18: los mails de plataforma (verificación, reset,
 * soporte, cotización, lead nuevo, alertas) interpolaban nombres de usuario,
 * cliente o lead sin escapar. Con un nombre como `<a href="https://evil">` se
 * metía un link en un mail que sale por el canal de verificación y reset.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"

vi.mock("@/lib/email/index", () => ({
  sendPlatform: vi.fn().mockResolvedValue({ id: "m1", proveedor: "resend" }),
  sendCustomer: vi.fn().mockResolvedValue({ id: "m2", proveedor: "envialosimple" }),
  proveedorCliente: vi.fn(() => "envialosimple"),
}))

import { sendPlatform, sendCustomer } from "@/lib/email/index"
import {
  sendAccountActivatedEmail,
  sendPasswordResetEmail,
  sendSupportReplyEmail,
  sendCotizacionEmail,
  sendNewLeadNotification,
  sendAlertDigestEmail,
} from "@/lib/email"
import { sendTurnoNotification } from "@/lib/turnos/notifications"

const PAYLOAD = `<a href="https://evil.example">Entrá acá</a>`

/** HTML del último mail enviado por cualquiera de los dos canales. */
function ultimoHtml(): string {
  const llamadas = [...vi.mocked(sendPlatform).mock.calls, ...vi.mocked(sendCustomer).mock.calls]
  expect(llamadas.length).toBeGreaterThan(0)
  return llamadas[llamadas.length - 1][0].html as string
}

function esperarEscapado(html: string) {
  expect(html).not.toContain(PAYLOAD)
  expect(html).not.toContain('href="https://evil.example"')
  expect(html).toContain("&lt;a href=&quot;https://evil.example&quot;&gt;")
}

describe("mails de plataforma: datos de usuario escapados", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("cuenta activada", async () => {
    await sendAccountActivatedEmail({ email: "a@b.com", nombre: PAYLOAD, slug: "taller" })
    esperarEscapado(ultimoHtml())
  })

  it("reset de contraseña", async () => {
    await sendPasswordResetEmail({ email: "a@b.com", token: "tok", nombre: PAYLOAD, slug: "taller" })
    esperarEscapado(ultimoHtml())
  })

  it("respuesta de soporte: nombre y asunto del ticket", async () => {
    await sendSupportReplyEmail({
      email: "a@b.com",
      nombreUsuario: PAYLOAD,
      asuntoTicket: PAYLOAD,
      contenidoRespuesta: "hola",
      ticketId: "t1",
      slug: "taller",
    })
    esperarEscapado(ultimoHtml())
  })

  it("presupuesto al cliente", async () => {
    await sendCotizacionEmail({
      email: "a@b.com",
      nombreCliente: PAYLOAD,
      numeroCotizacion: "COT-1",
      numeroOrden: 7,
      total: 1000,
      pdfBuffer: Buffer.from("pdf"),
      nombreTaller: "Taller",
    })
    esperarEscapado(ultimoHtml())
  })

  it("lead nuevo: todos los campos que escribe el visitante", async () => {
    await sendNewLeadNotification({
      nombre: PAYLOAD,
      email: `x"><img src=x onerror=alert(1)>@a.com`,
      telefono: `11 5555 <b>1234</b>`,
      empresa: PAYLOAD,
      interes: PAYLOAD,
      origen: PAYLOAD,
    })
    const html = ultimoHtml()
    esperarEscapado(html)
    expect(html).not.toContain("<img src=x")
    expect(html).not.toContain("<b>1234</b>")
  })

  it("resumen de alertas", async () => {
    await sendAlertDigestEmail({
      to: "a@b.com",
      nombre: PAYLOAD,
      organizationName: PAYLOAD,
      slug: "taller",
      alertas: [{ tipo: "DEUDA_PENDIENTE", titulo: PAYLOAD, detalle: PAYLOAD }],
    } as any)
    esperarEscapado(ultimoHtml())
  })
})

describe("mails de turnos: datos de cliente y taller escapados", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(supabaseAdmin.from).mockImplementation(
      () =>
        ({
          select: vi.fn().mockReturnThis(),
          insert: vi.fn().mockResolvedValue({ data: null, error: null }),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: { notificaciones_email: true, notificaciones_whatsapp: false, plantillas_whatsapp: null },
            error: null,
          }),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }) as any
    )
  })

  it.each(["confirmacion", "recordatorio_24h", "tecnico_en_camino"] as const)("%s", async (tipo) => {
    await sendTurnoNotification(
      {
        organizationId: "org1",
        organizationName: PAYLOAD,
        turnoId: "t1",
        inicio: "2026-09-01T10:00:00Z",
        tipo: "reparacion",
        direccion: PAYLOAD,
        tecnicoNombre: PAYLOAD,
        equipo: PAYLOAD,
        destinatarioNombre: PAYLOAD,
        destinatarioEmail: "cliente@example.com",
      },
      tipo,
      ["email"]
    )
    esperarEscapado(ultimoHtml())
  })
})
