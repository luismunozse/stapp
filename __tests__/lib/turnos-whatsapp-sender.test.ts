/**
 * Auditoría 2026-12-09: los WhatsApp de turnos ignoraban `acepta_whatsapp` y
 * salían siempre por el número central, aunque la sucursal tuviera el suyo.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"

vi.mock("@/lib/whatsapp/providers", () => ({
  sendWhatsAppText: vi.fn().mockResolvedValue({ success: true, messageId: "wa-1" }),
}))
vi.mock("@/lib/whatsapp/resolve-sender", () => ({
  resolveWhatsAppSender: vi.fn().mockResolvedValue({ scope: "central" }),
}))
vi.mock("@/lib/email/index", () => ({
  sendCustomer: vi.fn().mockResolvedValue({ id: "m1", proveedor: "envialosimple" }),
}))

import { sendWhatsAppText } from "@/lib/whatsapp/providers"
import { resolveWhatsAppSender } from "@/lib/whatsapp/resolve-sender"
import { notifyTurno, sendTurnoNotification } from "@/lib/turnos/notifications"

const inserts: any[] = []

function wire(filas: Record<string, any>) {
  inserts.length = 0
  vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
    const fila = filas[table] ?? null
    return {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      insert: vi.fn((payload: any) => {
        inserts.push({ table, payload })
        return Promise.resolve({ data: null, error: null })
      }),
      single: vi.fn().mockResolvedValue({ data: fila, error: null }),
      maybeSingle: vi.fn().mockResolvedValue({ data: fila, error: null }),
    } as any
  })
}

const ORG = { notificaciones_email: false, notificaciones_whatsapp: true, plantillas_whatsapp: null, nombre: "Taller" }
const WA_CENTRAL_OK = { provider: "evolution", is_configured: true, is_verified: true, evolution_connection_state: "open" }
const WA_CENTRAL_CAIDO = { ...WA_CENTRAL_OK, is_configured: false, evolution_connection_state: "close" }

const ctx = {
  organizationId: "org1",
  organizationName: "Taller",
  sucursalId: "suc1",
  turnoId: "t1",
  inicio: "2026-09-01T10:00:00Z",
  tipo: "reparacion",
  destinatarioNombre: "Ana",
  destinatarioTelefono: "3515551234",
}

describe("WhatsApp de turnos", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(resolveWhatsAppSender).mockResolvedValue({ scope: "central" })
    vi.mocked(sendWhatsAppText).mockResolvedValue({ success: true, messageId: "wa-1" } as any)
  })

  it("no le escribe al cliente que no acepta WhatsApp", async () => {
    wire({ organizations: ORG, whatsapp_config: WA_CENTRAL_OK })

    const r = await sendTurnoNotification({ ...ctx, aceptaWhatsapp: false }, "recordatorio_24h", ["whatsapp"])

    expect(sendWhatsAppText).not.toHaveBeenCalled()
    expect(r.whatsapp).toBeUndefined()
    expect(inserts).toHaveLength(0)
  })

  it("sin dato de consentimiento (turno sin cliente cargado) envía como antes", async () => {
    wire({ organizations: ORG, whatsapp_config: WA_CENTRAL_OK })

    const r = await sendTurnoNotification(ctx, "recordatorio_24h", ["whatsapp"])

    expect(r.whatsapp).toEqual({ sent: true })
    expect(resolveWhatsAppSender).toHaveBeenCalledWith("org1", "suc1")
    expect(vi.mocked(sendWhatsAppText).mock.calls[0][3]).toBeUndefined()
  })

  it("sale por el número de la sucursal cuando tiene WhatsApp propio, aunque el central esté caído", async () => {
    vi.mocked(resolveWhatsAppSender).mockResolvedValue({ scope: "sucursal", instanceName: "stapp-org-org1-suc-suc1" })
    wire({ organizations: ORG, whatsapp_config: WA_CENTRAL_CAIDO })

    const r = await sendTurnoNotification({ ...ctx, aceptaWhatsapp: true }, "confirmacion", ["whatsapp"])

    expect(r.whatsapp).toEqual({ sent: true })
    expect(vi.mocked(sendWhatsAppText).mock.calls[0][3]).toEqual({ instanceNameOverride: "stapp-org-org1-suc-suc1" })
  })

  it("notifyTurno lee la sucursal del turno y el consentimiento del cliente", async () => {
    wire({
      turnos: {
        id: "t1",
        organization_id: "org1",
        sucursal_id: "suc9",
        inicio: "2026-09-01T10:00:00Z",
        fin: null,
        tipo: "reparacion",
        direccion: null,
        cliente_snapshot: null,
        clientes: { id: "c1", nombre: "Ana", email: null, telefono: "3515551234", acepta_whatsapp: false },
        users: null,
      },
      organizations: ORG,
      whatsapp_config: WA_CENTRAL_OK,
    })

    await notifyTurno("t1", "recordatorio_24h")

    expect(sendWhatsAppText).not.toHaveBeenCalled()
  })
})
