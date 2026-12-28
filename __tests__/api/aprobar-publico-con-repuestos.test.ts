// @vitest-environment node
/**
 * El cliente aprueba sin sesión un presupuesto que lleva un producto del inventario. La reserva
 * anota un movimiento en `movimientos_inventario`, cuyo usuario tiene que existir en `users`: con
 * "system-public" la base lo rechazaba y el cliente veía un error 500.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"
import { createPostRequest, parseResponse } from "./helpers"

vi.mock("@/lib/notifications/queue", () => ({ queueNotification: vi.fn().mockResolvedValue(undefined) }))

import { POST as aprobarSeguimiento } from "@/app/api/public/ordenes/[token]/approve-cotizacion/route"
import { POST as aprobarEnlace } from "@/app/api/public/cotizaciones/[token]/aprobar/route"

const TOKEN_ORDEN = "d".repeat(32)
const TOKEN_COTIZACION = "c".repeat(32)
const FIRMA = { firmaAprobacion: "data:image/png;base64,abc", firmaMime: "image/png" }

const usuario = (id: string, rol: string, extra: Record<string, unknown> = {}) => ({
  id, rol, organization_id: "org-1", deleted_at: null, acceso_bloqueado_at: null, created_at: "2026-01-01T00:00:00Z", ...extra,
})

function montar(createdBy: string | null, users: Array<Record<string, unknown>>) {
  return montarSupabaseEnMemoria({
    ordenes_servicio: [{
      id: "ord-1", organization_id: "org-1", public_token: TOKEN_ORDEN, public_token_expires_at: null, estado: "PRESUPUESTADO",
      presupuesto: 1000, sucursal_id: null, cliente_id: "cli-1", numero_orden: 7, dispositivo: "iPhone",
      clientes: { id: "cli-1", nombre: "Ana", email: null, telefono: "351" },
      organizations: { nombre: "Taller", nombre_mostrar: null, slug: "taller", moneda: "ARS", zona_horaria: null },
    }],
    cotizaciones: [{
      id: "cot-1", orden_id: "ord-1", organization_id: "org-1", estado: "ENVIADA", total: 1000, tipo: "ORDEN",
      public_token: TOKEN_COTIZACION, veredicto: null, revision_de: null, deleted_at: null, created_by: createdBy,
      numero_cotizacion: "COT-1", cliente_id: "cli-1", clientes: { nombre: "Ana" }, organizations: { moneda: "ARS" },
    }],
    items_cotizacion: [{ id: "i1", cotizacion_id: "cot-1", inventario_id: "inv-1" }],
    users,
    user_notifications: [],
    orden_eventos: [],
  })
}

const CAMINOS = [
  ["el seguimiento", () => aprobarSeguimiento(createPostRequest({ cotizacionId: "cot-1", ...FIRMA }), { params: Promise.resolve({ token: TOKEN_ORDEN }) })],
  ["el enlace del presupuesto", () => aprobarEnlace(createPostRequest(FIRMA), { params: Promise.resolve({ token: TOKEN_COTIZACION }) })],
] as const

describe.each(CAMINOS)("aprobar desde %s: a nombre de quién queda la reserva", (_camino, aprobar) => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    ["quien hizo el presupuesto", "tec-1", [usuario("adm-1", "ADMIN"), usuario("tec-1", "TECNICO")], "tec-1"],
    ["un administrador, si no se sabe quién lo hizo", null, [usuario("tec-1", "TECNICO"), usuario("adm-1", "ADMIN")], "adm-1"],
    ["un administrador, si esa persona ya no está en el taller", "tec-1", [usuario("tec-1", "TECNICO", { deleted_at: "2026-02-01T00:00:00Z" }), usuario("adm-1", "ADMIN")], "adm-1"],
    ["alguien del mismo taller, nunca de otro", null, [usuario("adm-2", "ADMIN", { organization_id: "org-2" }), usuario("adm-1", "ADMIN")], "adm-1"],
  ])("%s", async (_caso, createdBy, users, esperado) => {
    const { escrituras } = montar(createdBy, users)
    expect((await parseResponse(await aprobar())).status).toBe(200)
    expect(escrituras.find((e) => e.tabla === "aprobar_cotizacion_atomica")?.carga).toMatchObject({ p_user_id: esperado })
  })
})
