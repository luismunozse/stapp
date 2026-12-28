// @vitest-environment node
/** "En este estado hace…" sale del último cambio de estado, no de la fecha de ingreso. */
import { beforeEach, expect, it, vi } from "vitest"
import { GET } from "@/app/api/ordenes/[id]/route"
import { createChainMock, createGetRequest, mockAuthSuccess, mockSupabaseFrom, parseResponse } from "./helpers"

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthSuccess({ role: "ADMIN", userId: "user-1" })
})

async function estadoDesde(evento: unknown) {
  const eventos = createChainMock(evento)
  eventos.maybeSingle = vi.fn().mockResolvedValue({ data: evento, error: null })
  mockSupabaseFrom({
    ordenes_servicio: createChainMock({ id: "o1", organization_id: "org-1", estado: "EN_REPARACION", fecha_ingreso: "2026-11-10T12:00:00Z", garantias: [], repuestos_orden: [], cotizaciones: [] }),
    orden_eventos: eventos,
    organizations: createChainMock({}),
  })
  const { body } = await parseResponse(await GET(createGetRequest(), { params: Promise.resolve({ id: "o1" }) }))
  return body.estadoDesde
}

it("devuelve cuándo pasó al estado actual", async () => {
  expect(await estadoDesde({ estado_anterior: "RECIBIDO", estado_nuevo: "EN_REPARACION", created_at: "2026-12-27T12:00:00Z" })).toBe("2026-12-27T12:00:00Z")
})

it("si el último cambio registrado no es el estado actual, no lo inventa", async () => {
  expect(await estadoDesde({ estado_anterior: null, estado_nuevo: "RECIBIDO", created_at: "2026-11-10T12:00:00Z" })).toBeNull()
  expect(await estadoDesde(null)).toBeNull()
})
