/**
 * Auditoría 2026-12-23: el aviso interno de una orden le llegaba a todos los
 * usuarios del taller, también a los dados de baja o bloqueados y a los de
 * otra sucursal, que no pueden abrir esa orden.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { montarSupabaseEnMemoria } from "../../../__tests__/helpers/supabase-memoria"
import { sendNotificationDirect } from "../send-direct"

const usuario = (id: string, rol: string, sucursal_id: string | null, over: Record<string, unknown> = {}) => ({
  id,
  rol,
  sucursal_id,
  organization_id: "org1",
  deleted_at: null,
  acceso_bloqueado_at: null,
  ...over,
})

const USUARIOS = [
  usuario("admin", "ADMIN", null),
  usuario("admin-de-baja", "ADMIN", null, { deleted_at: "2026-11-01T00:00:00Z" }),
  usuario("admin-bloqueado", "ADMIN", null, { acceso_bloqueado_at: "2026-11-01T00:00:00Z" }),
  usuario("vendedor-1", "VENDEDOR", "suc-1"),
  usuario("vendedor-2", "VENDEDOR", "suc-2"),
  usuario("tecnico-1", "TECNICO", "suc-1"),
  usuario("tecnico-2", "TECNICO", "suc-2"),
  usuario("asignado-de-otra", "TECNICO", "suc-2"),
]

const ORDEN = { id: "o1", organization_id: "org1", sucursal_id: "suc-1", tecnico_id: "asignado-de-otra" }

async function avisados(tipo: "CAMBIO_ESTADO" | "PRESUPUESTO_DEFINIDO", ordenes: Record<string, unknown>[] = [ORDEN]) {
  const mem = montarSupabaseEnMemoria({
    organizations: [{ id: "org1", notificaciones_email: false, notificaciones_whatsapp: false, plantillas_whatsapp: null, pais: "AR", avisos_estado_omitidos: null, logo_url: null }],
    users: USUARIOS,
    ordenes_servicio: ordenes,
  })
  await sendNotificationDirect({
    organizationId: "org1",
    ordenId: "o1",
    clienteId: "c1",
    tipo,
    context: {
      organizationName: "Taller",
      cliente: { id: "c1", nombre: "Ana", email: null, telefono: null },
      orden: { id: "o1", numeroOrden: 1, dispositivo: "iPhone", estado: "REPARADO", presupuesto: 100 },
    },
  } as never)
  return mem
    .escrituras.filter((e) => e.tabla === "user_notifications")
    .flatMap((e) => e.carga as { user_id: string }[])
    .map((n) => n.user_id)
    .sort()
}

describe("a quién le llega el aviso interno de una orden", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  it("cambio de estado: administradores, los de la sucursal y el técnico asignado aunque sea de otra", async () => {
    expect(await avisados("CAMBIO_ESTADO")).toEqual(["admin", "asignado-de-otra", "tecnico-1", "vendedor-1"])
  })

  it("presupuesto: administradores y vendedores de la sucursal", async () => {
    expect(await avisados("PRESUPUESTO_DEFINIDO")).toEqual(["admin", "vendedor-1"])
  })

  it("si no se encuentra la orden no filtra por sucursal, pero sí por baja y bloqueo", async () => {
    expect(await avisados("CAMBIO_ESTADO", [])).toEqual([
      "admin", "asignado-de-otra", "tecnico-1", "tecnico-2", "vendedor-1", "vendedor-2",
    ])
  })
})
