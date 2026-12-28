// @vitest-environment node
/**
 * El cliente aprueba el presupuesto desde el seguimiento de su orden. Esta ruta marcaba la
 * cotización como aceptada con un UPDATE suelto: los repuestos quedaban sin reservar y, si no
 * había stock, nadie se enteraba. Ahora usa la misma función que el enlace del presupuesto.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"
import { createPostRequest, parseResponse } from "./helpers"

vi.mock("@/lib/notifications/queue", () => ({ queueNotification: vi.fn().mockResolvedValue(undefined) }))

import { POST } from "@/app/api/public/ordenes/[token]/approve-cotizacion/route"

const TOKEN = "d".repeat(32)
const FIRMA = { cotizacionId: "cot-1", firmaAprobacion: "data:image/png;base64,abc", firmaMime: "image/png" }

function montar(errorRpc?: { code?: string; message: string }) {
  return montarSupabaseEnMemoria(
    {
      ordenes_servicio: [{
        id: "ord-1", organization_id: "org-1", public_token: TOKEN, public_token_expires_at: null, estado: "PRESUPUESTADO",
        presupuesto: 1000, sucursal_id: null, cliente_id: "cli-1", numero_orden: 7, dispositivo: "iPhone",
        clientes: { id: "cli-1", nombre: "Ana", email: null, telefono: "351" },
        organizations: { nombre: "Taller", nombre_mostrar: null, slug: "taller", moneda: "ARS", zona_horaria: null },
      }],
      cotizaciones: [{ id: "cot-1", orden_id: "ord-1", organization_id: "org-1", estado: "ENVIADA", total: 1000, public_token: "x", veredicto: null, created_by: "adm-1" }],
      users: [{ id: "adm-1", rol: "ADMIN", organization_id: "org-1", deleted_at: null, created_at: "2026-01-01T00:00:00Z" }],
      items_cotizacion: [{ id: "i1", cotizacion_id: "cot-1" }],
    },
    { errorRpc: (nombre) => (nombre === "aprobar_cotizacion_atomica" ? (errorRpc ?? null) : null) },
  )
}

const aprobar = async () => parseResponse(await POST(createPostRequest(FIRMA), { params: Promise.resolve({ token: TOKEN }) }))

describe("POST /api/public/ordenes/[token]/approve-cotizacion", () => {
  beforeEach(() => vi.clearAllMocks())

  it("aprueba y reserva en un solo paso, sin tocar la cotización por afuera", async () => {
    const { escrituras } = montar()
    expect((await aprobar()).status).toBe(200)
    expect(escrituras.find((e) => e.tabla === "aprobar_cotizacion_atomica")?.carga).toEqual({
      p_org_id: "org-1",
      p_cotizacion_id: "cot-1",
      p_user_id: "adm-1",
      p_firma: FIRMA.firmaAprobacion,
      p_firma_mime: FIRMA.firmaMime,
    })
    expect(escrituras.filter((e) => e.tabla === "cotizaciones")).toEqual([])
  })

  it.each([
    ["sin stock", 'Stock insuficiente para "Pantalla". Disponible: 0, Solicitado: 1', 409, /stock/i],
    ["ya aprobada en otra pestaña", "Solo se pueden aprobar cotizaciones enviadas", 400, /enviad/i],
    ["borrada mientras la miraba", "Cotizacion no encontrada", 404, /no encontrada/i],
    ["error inesperado", "deadlock detected", 500, /error/i],
  ])("%s: no aprueba la orden ni guarda la firma", async (_caso, message, esperado, texto) => {
    const { escrituras } = montar({ code: "P0001", message })
    const { status, body } = await aprobar()
    expect(status).toBe(esperado)
    expect(body.error).toMatch(texto)
    expect(escrituras.filter((e) => e.operacion !== "rpc")).toEqual([])
  })
})
