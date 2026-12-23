/**
 * Auditoría 2026-12-23: los avisos de turno al cliente se disparaban sueltos y
 * en Vercel se cortaban al responder: el cliente no se enteraba de la
 * confirmación, el cambio de horario ni la cancelación.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { cookies } from "next/headers"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createPostRequest } from "./helpers"

const { notifyTurno, despuesDeResponder } = vi.hoisted(() => ({ notifyTurno: vi.fn(), despuesDeResponder: vi.fn() }))
vi.mock("@/lib/turnos/notifications", () => ({ notifyTurno }))
vi.mock("@/lib/despues-de-responder", () => ({ despuesDeResponder }))
vi.mock("@/lib/audit", () => ({
  createAuditLogger: () => ({ update: vi.fn(), delete: vi.fn(), create: vi.fn() }),
}))
vi.mock("@/lib/referencias-cliente", () => ({ validarClienteYSector: vi.fn().mockResolvedValue(null) }))
vi.mock("@/lib/telefono-cliente", () => ({
  conTelefonoSegunPermiso: (x: unknown) => x,
  puedeVerTelefonoClientes: async () => true,
}))
vi.mock("@/lib/sucursal", () => ({
  sucursalParaEscritura: vi.fn().mockResolvedValue("suc-A"),
  sucursalParaLectura: vi.fn().mockResolvedValue({ verTodas: true, sucursalId: null }),
}))

import { POST } from "@/app/api/turnos/route"
import { PATCH } from "@/app/api/turnos/[id]/route"

const TURNO = {
  id: "turno-1",
  organization_id: "org-1",
  sucursal_id: "suc-A",
  tecnico_id: null,
  cliente_id: "cli-1",
  cliente_snapshot: null,
  orden_id: null,
  inicio: "2026-08-01T10:00:00Z",
  fin: null,
  estado: "agendado",
  clientes: null,
  users: null,
  ordenes_servicio: null,
}

/** Lee el turno como estaba (await de la cadena) y devuelve el guardado (`.single()`). */
function montar(guardado: Record<string, unknown>) {
  const turnos = createChainMock(TURNO)
  turnos.single.mockResolvedValue({ data: { ...TURNO, ...guardado }, error: null })
  mockSupabaseFrom({ turnos, clientes: createChainMock({ id: "cli-1" }), organizations: createChainMock(null) })
}

const patch = (body: unknown) =>
  PATCH(
    new Request("http://localhost/api/turnos/turno-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "turno-1" }) }
  )

describe("avisos de turno después de responder", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(cookies).mockResolvedValue({ get: vi.fn(() => undefined), set: vi.fn() } as never)
    mockAuthSuccess({ role: "ADMIN" })
    notifyTurno.mockResolvedValue({ enviados: 1 })
  })

  it.each([
    ["reprogramado", { inicio: "2026-08-02T10:00:00Z" }],
    ["cancelado", { estado: "cancelado" }],
    ["tecnico_en_camino", { estado: "en_camino" }],
  ])("PATCH: el aviso de %s queda a cargo de la plataforma", async (tipo, cambio) => {
    montar(cambio)

    const res = await patch(cambio)

    expect(res.status).toBe(200)
    expect(notifyTurno).toHaveBeenCalledWith("turno-1", tipo)
    expect(despuesDeResponder).toHaveBeenCalledTimes(1)
    expect(despuesDeResponder.mock.calls[0][0]).toBeInstanceOf(Promise)
  })

  it("si el aviso falla, la promesa que se entrega no rechaza", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    notifyTurno.mockRejectedValue(new Error("proveedor caído"))
    montar({ estado: "cancelado" })

    await patch({ estado: "cancelado" })

    await expect(despuesDeResponder.mock.calls[0][0]).resolves.toBeUndefined()
  })

  it("POST: la confirmación también", async () => {
    mockSupabaseFrom({
      organizations: createChainMock({ modulo_agenda: true }),
      clientes: createChainMock({ id: "cli-1" }),
      sucursales: createChainMock({ id: "suc-A" }),
      turnos: createChainMock([TURNO]),
    })

    const res = await POST(
      createPostRequest({ clienteId: "cli-1", inicio: "2026-08-01T10:00:00.000Z", tipo: "visita_diagnostico" })
    )

    expect(res.status).toBe(201)
    expect(notifyTurno).toHaveBeenCalledWith("turno-1", "confirmacion")
    expect(despuesDeResponder).toHaveBeenCalledTimes(1)
  })
})
