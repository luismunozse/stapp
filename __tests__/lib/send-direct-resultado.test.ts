/**
 * sendNotificationDirect devuelve qué pasó con cada canal. Los crons lo usan
 * para no dar por avisado a un cliente al que no le llegó nada (auditoría
 * 2026-12-09 §3.27 y §3.28).
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"

vi.mock("@/lib/email/index", () => ({
  sendCustomer: vi.fn(),
  proveedorCliente: vi.fn(() => "envialosimple"),
}))
vi.mock("@/lib/whatsapp/providers", () => ({
  sendWhatsAppText: vi.fn(),
}))
vi.mock("@/lib/whatsapp/resolve-sender", () => ({
  resolveWhatsAppSender: vi.fn().mockResolvedValue({ scope: "central" }),
}))

import { sendCustomer } from "@/lib/email/index"
import { sendWhatsAppText } from "@/lib/whatsapp/providers"
import { sendNotificationDirect, notificacionSalio } from "@/lib/notifications/send-direct"

const inserts: Array<{ table: string; payload: any }> = []

function wire(filas: Record<string, any>) {
  inserts.length = 0
  vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
    const fila = filas[table] ?? null
    const chain: any = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      insert: vi.fn((payload: any) => {
        inserts.push({ table, payload })
        return Promise.resolve({ data: null, error: null })
      }),
      single: vi.fn().mockResolvedValue({ data: fila, error: null }),
      maybeSingle: vi.fn().mockResolvedValue({ data: fila, error: null }),
    }
    // `users` se lee como lista (sin .single()).
    chain.then = (resolve: any, reject?: any) =>
      Promise.resolve({ data: Array.isArray(fila) ? fila : [], error: null }).then(resolve, reject)
    return chain
  })
}

const ORG = { notificaciones_email: true, notificaciones_whatsapp: true, plantillas_whatsapp: null, pais: "AR" }
const WA_OK = { provider: "evolution", is_configured: true, is_verified: true, evolution_connection_state: "open" }
const ADMINS = [{ id: "u1", rol: "ADMIN" }]

const params = (tipo: "RECORDATORIO_RETIRO" | "CAMBIO_ESTADO") => ({
  organizationId: "org1",
  ordenId: "o1",
  clienteId: "c1",
  tipo,
  context: {
    organizationName: "Taller",
    cliente: { id: "c1", nombre: "Ana", email: "ana@example.com", telefono: "3515551234" },
    orden: { id: "o1", numeroOrden: 1, dispositivo: "iPhone", estado: "REPARADO" },
  },
})

const avisosInApp = () => inserts.filter((i) => i.table === "user_notifications")

describe("sendNotificationDirect: resultado por canal", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(sendCustomer).mockResolvedValue({ id: "m1", proveedor: "envialosimple" } as any)
    vi.mocked(sendWhatsAppText).mockResolvedValue({ success: true, messageId: "wa1", provider: "evolution", llegoAlProveedor: true })
  })

  it("los dos canales salieron", async () => {
    wire({ organizations: ORG, clientes: { acepta_whatsapp: true }, whatsapp_config: WA_OK, users: ADMINS })
    const r = await sendNotificationDirect(params("RECORDATORIO_RETIRO"))
    expect(r).toEqual({ email: "ENVIADO", whatsapp: "ENVIADO" })
    expect(notificacionSalio(r)).toBe(true)
    expect(avisosInApp()).toHaveLength(1)
  })

  it("los dos fallaron: no hay aviso in-app de un recordatorio que no salió", async () => {
    vi.mocked(sendCustomer).mockRejectedValue(new Error("smtp caído"))
    vi.mocked(sendWhatsAppText).mockResolvedValue({ success: false, error: "Bad Request", provider: "evolution", llegoAlProveedor: true })
    wire({ organizations: ORG, clientes: { acepta_whatsapp: true }, whatsapp_config: WA_OK, users: ADMINS })

    const r = await sendNotificationDirect(params("RECORDATORIO_RETIRO"))

    expect(r).toEqual({ email: "FALLIDO", whatsapp: "FALLIDO" })
    expect(notificacionSalio(r)).toBe(false)
    expect(avisosInApp()).toHaveLength(0)
    // Los logs FALLIDO sí quedan: son el rastro del intento.
    expect(inserts.filter((i) => i.table === "notification_logs").map((i) => i.payload.estado)).toEqual(["FALLIDO", "FALLIDO"])
  })

  it("el log de WhatsApp guarda si el intento llegó al proveedor y por qué instancia", async () => {
    vi.mocked(sendWhatsAppText).mockResolvedValue({ success: false, error: "Falta el código de área", provider: "evolution" })
    wire({ organizations: { ...ORG, notificaciones_email: false }, clientes: { acepta_whatsapp: true }, whatsapp_config: WA_OK, users: ADMINS })

    await sendNotificationDirect(params("RECORDATORIO_RETIRO"))

    const log = inserts.find((i) => i.table === "notification_logs")!
    expect(JSON.parse(log.payload.metadata)).toMatchObject({ senderScope: "central", llegoAlProveedor: false })
  })

  it("ningún canal se intentó (cliente sin consentimiento, email apagado): no salió", async () => {
    wire({ organizations: { ...ORG, notificaciones_email: false }, clientes: { acepta_whatsapp: false }, users: ADMINS })
    const r = await sendNotificationDirect(params("RECORDATORIO_RETIRO"))
    expect(r).toEqual({ email: null, whatsapp: null })
    expect(avisosInApp()).toHaveLength(0)
  })

  it("WhatsApp sin API conectada queda PENDIENTE y avisa al equipo para mandarlo a mano", async () => {
    wire({
      organizations: { ...ORG, notificaciones_email: false },
      clientes: { acepta_whatsapp: true },
      whatsapp_config: { ...WA_OK, is_configured: false },
      users: ADMINS,
    })
    const r = await sendNotificationDirect(params("RECORDATORIO_RETIRO"))
    expect(r).toEqual({ email: null, whatsapp: "PENDIENTE" })
    expect(notificacionSalio(r)).toBe(true)
    expect(avisosInApp()).toHaveLength(1)
    // No puede decir "Recordatorio de retiro" a secas: al cliente todavía no le llegó nada.
    expect(avisosInApp()[0].payload[0].title).toBe("Falta enviar el recordatorio de retiro - Orden #1")
  })

  it("si el correo salió, el WhatsApp pendiente no cambia el aviso al equipo", async () => {
    wire({
      organizations: ORG,
      clientes: { acepta_whatsapp: true },
      whatsapp_config: { ...WA_OK, is_configured: false },
      users: ADMINS,
    })
    await sendNotificationDirect(params("RECORDATORIO_RETIRO"))
    expect(avisosInApp()[0].payload[0].title).toBe("Recordatorio de retiro - Orden #1")
  })

  it("un cambio de estado avisa al equipo aunque el envío al cliente falle", async () => {
    vi.mocked(sendCustomer).mockRejectedValue(new Error("smtp caído"))
    wire({ organizations: { ...ORG, notificaciones_whatsapp: false }, clientes: { acepta_whatsapp: true }, users: ADMINS })
    const r = await sendNotificationDirect(params("CAMBIO_ESTADO"))
    expect(r.email).toBe("FALLIDO")
    expect(avisosInApp()).toHaveLength(1)
  })

  it("estado que la org eligió no avisar: no sale ni email ni WhatsApp, el equipo se entera igual", async () => {
    wire({
      organizations: { ...ORG, avisos_estado_omitidos: ["REPARADO"] },
      clientes: { acepta_whatsapp: true },
      whatsapp_config: WA_OK,
      users: ADMINS,
    })
    const r = await sendNotificationDirect(params("CAMBIO_ESTADO"))
    expect(r).toEqual({ email: null, whatsapp: null })
    expect(sendCustomer).not.toHaveBeenCalled()
    expect(sendWhatsAppText).not.toHaveBeenCalled()
    expect(avisosInApp()).toHaveLength(1)
  })

  it("los estados omitidos no frenan otros avisos ni otros estados", async () => {
    wire({
      organizations: { ...ORG, avisos_estado_omitidos: ["EN_DIAGNOSTICO"] },
      clientes: { acepta_whatsapp: true },
      whatsapp_config: WA_OK,
      users: ADMINS,
    })
    expect(await sendNotificationDirect(params("CAMBIO_ESTADO"))).toEqual({ email: "ENVIADO", whatsapp: "ENVIADO" })

    wire({
      organizations: { ...ORG, avisos_estado_omitidos: ["REPARADO"] },
      clientes: { acepta_whatsapp: true },
      whatsapp_config: WA_OK,
      users: ADMINS,
    })
    expect(await sendNotificationDirect(params("RECORDATORIO_RETIRO"))).toEqual({ email: "ENVIADO", whatsapp: "ENVIADO" })
  })

  it("org inexistente: resultado vacío, sin romper a quien no lo mira", async () => {
    wire({})
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    const r = await sendNotificationDirect(params("CAMBIO_ESTADO"))
    spy.mockRestore()
    expect(r).toEqual({ email: null, whatsapp: null })
  })
})
