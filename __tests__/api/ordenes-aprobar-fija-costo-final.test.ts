import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, parseResponse } from "./helpers"

vi.mock("@/lib/audit", () => ({
  createAuditLogger: vi.fn(() => ({ update: vi.fn().mockResolvedValue(undefined) })),
  diffObjects: vi.fn().mockReturnValue({ before: {}, after: {} }),
}))
vi.mock("@/lib/notifications/queue", () => ({ queueNotification: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/webhooks/dispatcher", () => ({ emitWebhookEvent: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/tipos-dispositivo-config", () => ({ tipoValidaImei: vi.fn(async () => false) }))

import { PUT } from "@/app/api/ordenes/[id]/route"

const BASE = {
  id: "o1",
  numero_orden: 1,
  codigo_orden: "CEL-001",
  cliente_id: "c1",
  tecnico_id: null,
  organization_id: "org-1",
  tipo_dispositivo: "CELULAR",
  dispositivo: "iPhone 13",
  problema_reportado: "Pantalla rota",
  estado: "PRESUPUESTADO",
  presupuesto: "50000",
  costo_final: null,
  clientes: { id: "c1", nombre: "Juan", email: "j@test.com", telefono: "123" },
  organizations: { id: "org-1", nombre: "Taller", moneda: "ARS", zona_horaria: "America/Argentina/Buenos_Aires" },
}

const put = (body: unknown) =>
  PUT(
    new Request("http://localhost:3000/api/ordenes/o1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "o1" }) }
  )

function mockOrden(orden: Record<string, unknown>) {
  const chain = createChainMock(null)
  chain.single = vi.fn().mockImplementation(() => Promise.resolve({ data: { ...orden }, error: null }))
  mockSupabaseFrom({ ordenes_servicio: chain })
  return chain
}

describe("PUT /api/ordenes/[id] - aprobar desde el panel fija el costo final", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess()
  })

  it("al pasar a APROBADO con costo_final vacío, toma el presupuesto", async () => {
    const chain = mockOrden(BASE)
    const res = await put({ estado: "APROBADO" })
    expect((await parseResponse(res)).status).toBe(200)
    expect(chain.update.mock.calls[0][0]).toMatchObject({ estado: "APROBADO", costo_final: 50000 })
  })

  it("no pisa un costo final que ya estaba cargado", async () => {
    const chain = mockOrden({ ...BASE, costo_final: "42000" })
    await put({ estado: "APROBADO" })
    expect(chain.update.mock.calls[0][0]).not.toHaveProperty("costo_final")
  })

  it("sin presupuesto no inventa un costo final", async () => {
    const chain = mockOrden({ ...BASE, presupuesto: null })
    await put({ estado: "APROBADO" })
    expect(chain.update.mock.calls[0][0]).not.toHaveProperty("costo_final")
  })

  it("no lo toca al moverse entre estados que ya cobran por costo final", async () => {
    const chain = mockOrden({ ...BASE, estado: "APROBADO" })
    await put({ estado: "EN_REPARACION" })
    expect(chain.update.mock.calls[0][0]).not.toHaveProperty("costo_final")
  })
})
