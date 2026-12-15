// @vitest-environment node
/**
 * Alcance y exclusiones (migración 444) en el alta manual y la edición de una
 * garantía de reparación (POST /api/garantias, PUT /api/garantias/[id]).
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createPostRequest, parseResponse } from "./helpers"

vi.mock("@/lib/notifications/queue", () => ({ queueNotification: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/onboarding/practica", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/onboarding/practica")>()),
  rejectIfPractica: vi.fn().mockResolvedValue(null),
}))

import { POST as crear } from "@/app/api/garantias/route"
import { PUT as editar } from "@/app/api/garantias/[id]/route"

const orden = {
  id: "o1",
  estado: "ENTREGADO",
  numero_orden: 7,
  dispositivo: "iPhone",
  sucursal_id: "s1",
  clientes: { id: "c1", nombre: "Ana", telefono: "1" },
  organizations: { id: "org-1", nombre: "Taller", zona_horaria: "America/Argentina/Buenos_Aires" },
  garantias: [],
}

const put = (body: unknown) =>
  editar(
    new Request("http://localhost/api/garantias/g1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "g1" }) }
  )

describe("POST /api/garantias — cobertura", () => {
  beforeEach(() => vi.clearAllMocks())

  it("guarda alcance y exclusiones deduplicadas", async () => {
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    const garantias = createChainMock({
      id: "g1",
      orden_id: "o1",
      dias_validez: 30,
      alcance: "REPUESTO",
      exclusiones: ["GOLPE", "HUMEDAD"],
    })
    mockSupabaseFrom({ ordenes_servicio: createChainMock(orden), garantias })

    const { status, body } = await parseResponse(
      await crear(
        createPostRequest({ ordenId: "o1", diasValidez: 30, alcance: "REPUESTO", exclusiones: ["HUMEDAD", "GOLPE", "GOLPE"] })
      )
    )

    expect(status).toBe(201)
    expect(garantias.insert).toHaveBeenCalledWith(
      expect.objectContaining({ alcance: "REPUESTO", exclusiones: ["GOLPE", "HUMEDAD"] })
    )
    expect(body).toMatchObject({ alcance: "REPUESTO", exclusiones: ["GOLPE", "HUMEDAD"] })
  })

  it("rechaza una exclusión desconocida sin crear nada", async () => {
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    const garantias = createChainMock(null)
    mockSupabaseFrom({ ordenes_servicio: createChainMock(orden), garantias })
    const res = await crear(createPostRequest({ ordenId: "o1", exclusiones: ["AGUA"] }))
    expect(res.status).toBe(400)
    expect(garantias.insert).not.toHaveBeenCalled()
  })
})

describe("PUT /api/garantias/[id] — cobertura", () => {
  beforeEach(() => vi.clearAllMocks())

  function mockGarantia() {
    const garantias = createChainMock({
      id: "g1",
      estado: "ACTIVA",
      fecha_inicio: "2026-01-01T00:00:00Z",
      alcance: null,
      exclusiones: ["GOLPE"],
      ordenes_servicio: { id: "o1", organization_id: "org-1", organizations: { zona_horaria: "UTC" }, clientes: null },
      reclamos_garantia: [],
    })
    mockSupabaseFrom({ garantias })
    return garantias
  }

  it("cambia el alcance a null (sin especificar) y las exclusiones", async () => {
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    const garantias = mockGarantia()
    const { status, body } = await parseResponse(await put({ alcance: null, exclusiones: ["GOLPE"] }))
    expect(status).toBe(200)
    expect(garantias.update).toHaveBeenCalledWith({ alcance: null, exclusiones: ["GOLPE"] })
    expect(body).toMatchObject({ alcance: null, exclusiones: ["GOLPE"] })
  })

  it("sin las claves no toca la cobertura", async () => {
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    const garantias = mockGarantia()
    await put({ notas: "Pantalla" })
    expect(garantias.update).toHaveBeenCalledWith({ notas: "Pantalla" })
  })
})
