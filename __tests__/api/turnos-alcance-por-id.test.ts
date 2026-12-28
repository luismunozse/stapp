/**
 * Todas las rutas de /api/turnos/[id] aplican el mismo alcance que el GET:
 * un turno de otra sucursal responde como si no existiera, y un TECNICO solo
 * llega a los suyos. Antes, con el id en la mano, un vendedor de otra sucursal
 * podía editar, borrar o disparar avisos al cliente de un turno ajeno.
 *
 * Además: el PATCH acepta `null` para vaciar campos y guarda clienteSnapshot.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { cookies } from "next/headers"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createGetRequest, createPostRequest, parseResponse } from "./helpers"

const { notifyTurno, persistentRateLimit } = vi.hoisted(() => ({
  notifyTurno: vi.fn(),
  persistentRateLimit: vi.fn(),
}))
vi.mock("@/lib/turnos/notifications", () => ({ notifyTurno }))
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  persistentRateLimit,
}))
vi.mock("@/lib/audit", () => ({
  createAuditLogger: () => ({ update: vi.fn(), delete: vi.fn(), create: vi.fn() }),
}))
vi.mock("@/lib/telefono-cliente", () => ({
  conTelefonoSegunPermiso: (x: unknown) => x,
  puedeVerTelefonoClientes: async () => true,
}))

import { PATCH, DELETE } from "@/app/api/turnos/[id]/route"
import { POST as notificar } from "@/app/api/turnos/[id]/notificar/route"
import { GET as prefill } from "@/app/api/turnos/[id]/prefill-orden/route"
import { GET as disponibilidad } from "@/app/api/turnos/disponibilidad/route"
import { alcanceDeTurno } from "@/lib/turno-alcance"

const S1 = "sucursal-1"
const S2 = "sucursal-2"
const ctx = { params: Promise.resolve({ id: "turno-1" }) }

function turno(over: Record<string, unknown> = {}) {
  return {
    id: "turno-1",
    organization_id: "org-1",
    sucursal_id: S1,
    tecnico_id: "tec-1",
    cliente_id: "cli-1",
    cliente_snapshot: null,
    orden_id: null,
    inicio: "2026-08-01T10:00:00Z",
    fin: "2026-08-01T11:00:00Z",
    estado: "agendado",
    direccion: "Calle 1",
    notas: "nota vieja",
    clientes: null,
    users: null,
    ordenes_servicio: null,
    ...over,
  }
}

const patch = (body: unknown) =>
  new Request("http://localhost/api/turnos/turno-1", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })

function montar(fila: Record<string, unknown> | null) {
  const turnos = createChainMock(fila)
  mockSupabaseFrom({ turnos, users: createChainMock({ id: "tec-1" }), clientes: createChainMock({ id: "cli-1" }), organizations: createChainMock(null) })
  return turnos
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(cookies).mockResolvedValue({ get: vi.fn(() => undefined), set: vi.fn() } as never)
  persistentRateLimit.mockResolvedValue({ success: true, limit: 5, remaining: 4, reset: Date.now() + 1000 })
  notifyTurno.mockResolvedValue({ enviados: 1 })
})

describe("alcanceDeTurno", () => {
  it("ADMIN llega a cualquier turno de la organización", async () => {
    expect(await alcanceDeTurno(turno({ sucursal_id: S2 }), { role: "ADMIN", userId: "a", sucursalId: S1 })).toBeNull()
  })
  it("un turno que no existe o de otra sucursal es 'no-encontrado'", async () => {
    expect(await alcanceDeTurno(null, { role: "VENDEDOR", userId: "v", sucursalId: S1 })).toBe("no-encontrado")
    expect(await alcanceDeTurno(turno({ sucursal_id: S2 }), { role: "VENDEDOR", userId: "v", sucursalId: S1 })).toBe("no-encontrado")
  })
  it("TECNICO: el turno de otro técnico de su sucursal es 'sin-acceso'", async () => {
    expect(await alcanceDeTurno(turno(), { role: "TECNICO", userId: "tec-2", sucursalId: S1 })).toBe("sin-acceso")
    expect(await alcanceDeTurno(turno(), { role: "TECNICO", userId: "tec-1", sucursalId: S1 })).toBeNull()
  })
})

describe("PATCH /api/turnos/[id]", () => {
  it("VENDEDOR de otra sucursal → 404 y no escribe", async () => {
    const turnos = montar(turno({ sucursal_id: S2 }))
    mockAuthSuccess({ role: "VENDEDOR", userId: "v-1", sucursalId: S1 })
    const { status } = await parseResponse(await PATCH(patch({ notas: "x" }), ctx))
    expect(status).toBe(404)
    expect(turnos.update).not.toHaveBeenCalled()
  })

  it("TECNICO sobre el turno de otro técnico → 403", async () => {
    const turnos = montar(turno())
    mockAuthSuccess({ role: "TECNICO", userId: "tec-2", sucursalId: S1 })
    const { status } = await parseResponse(await PATCH(patch({ estado: "confirmado" }), ctx))
    expect(status).toBe(403)
    expect(turnos.update).not.toHaveBeenCalled()
  })

  it("`null` vacía el campo (antes el dato viejo quedaba guardado)", async () => {
    const turnos = montar(turno())
    mockAuthSuccess({ role: "VENDEDOR", userId: "v-1", sucursalId: S1 })
    const { status } = await parseResponse(
      await PATCH(patch({ direccion: null, notas: null, fin: null, tecnicoId: null, marca: null }), ctx)
    )
    expect(status).toBe(200)
    expect(turnos.update).toHaveBeenCalledWith({ direccion: null, notas: null, fin: null, tecnico_id: null, marca: null })
  })

  it("guarda clienteSnapshot conservando lo que el formulario no edita", async () => {
    const turnos = montar(turno({ cliente_id: null, cliente_snapshot: { nombre: "Ana", telefono: "111", dni: "30111222" } }))
    mockAuthSuccess({ role: "ADMIN" })
    const { status } = await parseResponse(
      await PATCH(patch({ clienteId: null, clienteSnapshot: { nombre: "Ana María", telefono: "222", email: null } }), ctx)
    )
    expect(status).toBe(200)
    expect(turnos.update).toHaveBeenCalledWith({
      cliente_id: null,
      cliente_snapshot: { nombre: "Ana María", telefono: "222", email: null, dni: "30111222" },
    })
  })

  it("pasar a cliente registrado borra el snapshot", async () => {
    const turnos = montar(turno({ cliente_id: null, cliente_snapshot: { nombre: "Ana", telefono: "111" } }))
    mockAuthSuccess({ role: "ADMIN" })
    await PATCH(patch({ clienteId: "cli-1", clienteSnapshot: null }), ctx)
    expect(turnos.update).toHaveBeenCalledWith({ cliente_id: "cli-1", cliente_snapshot: null })
  })

  it("reprogramar sobre otro turno del técnico → 409, no 500", async () => {
    const turnos = montar(turno())
    turnos.single = vi.fn().mockResolvedValue({ data: null, error: { code: "23P01", message: "turnos_no_overlap_tecnico" } })
    mockAuthSuccess({ role: "ADMIN" })
    const { status, body } = await parseResponse(
      await PATCH(patch({ inicio: "2026-08-01T12:00:00Z", fin: "2026-08-01T13:00:00Z" }), ctx)
    )
    expect(status).toBe(409)
    expect(body.error).toMatch(/técnico ya tiene un turno/)
  })

  it("no deja al turno sin cliente ni snapshot", async () => {
    const turnos = montar(turno())
    mockAuthSuccess({ role: "ADMIN" })
    const { status } = await parseResponse(await PATCH(patch({ clienteId: null }), ctx))
    expect(status).toBe(400)
    expect(turnos.update).not.toHaveBeenCalled()
  })
})

describe("DELETE /api/turnos/[id]", () => {
  it("VENDEDOR de otra sucursal → 404 y no borra", async () => {
    const turnos = montar(turno({ sucursal_id: S2 }))
    mockAuthSuccess({ role: "VENDEDOR", userId: "v-1", sucursalId: S1 })
    const { status } = await parseResponse(await DELETE(createGetRequest(), ctx))
    expect(status).toBe(404)
    expect(turnos.delete).not.toHaveBeenCalled()
  })

  it("VENDEDOR de la sucursal borra", async () => {
    const turnos = montar(turno())
    mockAuthSuccess({ role: "VENDEDOR", userId: "v-1", sucursalId: S1 })
    const { status } = await parseResponse(await DELETE(createGetRequest(), ctx))
    expect(status).toBe(200)
    expect(turnos.delete).toHaveBeenCalled()
  })
})

describe("POST /api/turnos/[id]/notificar", () => {
  const body = { tipo: "confirmacion" }

  it("VENDEDOR de otra sucursal → 404 y no avisa", async () => {
    montar(turno({ sucursal_id: S2 }))
    mockAuthSuccess({ role: "VENDEDOR", userId: "v-1", sucursalId: S1 })
    const { status } = await parseResponse(await notificar(createPostRequest(body), ctx))
    expect(status).toBe(404)
    expect(notifyTurno).not.toHaveBeenCalled()
  })

  it("TECNICO que no es el asignado → 403", async () => {
    montar(turno())
    mockAuthSuccess({ role: "TECNICO", userId: "tec-2", sucursalId: S1 })
    const { status } = await parseResponse(await notificar(createPostRequest(body), ctx))
    expect(status).toBe(403)
    expect(notifyTurno).not.toHaveBeenCalled()
  })

  it("el técnico asignado y el vendedor de la sucursal avisan", async () => {
    montar(turno())
    mockAuthSuccess({ role: "TECNICO", userId: "tec-1", sucursalId: S1 })
    expect((await notificar(createPostRequest(body), ctx)).status).toBe(200)
    mockAuthSuccess({ role: "VENDEDOR", userId: "v-1", sucursalId: S1 })
    expect((await notificar(createPostRequest(body), ctx)).status).toBe(200)
    expect(notifyTurno).toHaveBeenCalledTimes(2)
  })

  it("tope de avisos alcanzado → 429 con Retry-After y no avisa", async () => {
    montar(turno())
    mockAuthSuccess({ role: "ADMIN" })
    persistentRateLimit.mockResolvedValue({ success: false, limit: 5, remaining: 0, reset: Date.now() + 60_000 })
    const res = await notificar(createPostRequest(body), ctx)
    expect(res.status).toBe(429)
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0)
    expect(notifyTurno).not.toHaveBeenCalled()
    expect(persistentRateLimit).toHaveBeenCalledWith("turno:turno-1", "turnos:notificar", 5, 3600)
  })
})

describe("GET /api/turnos/[id]/prefill-orden", () => {
  it("otra sucursal → 404, sin revelar que ya tiene orden", async () => {
    montar(turno({ sucursal_id: S2, orden_id: "orden-9" }))
    mockAuthSuccess({ role: "VENDEDOR", userId: "v-1", sucursalId: S1 })
    const { status, body } = await parseResponse(await prefill(createGetRequest(), ctx))
    expect(status).toBe(404)
    expect(body.ordenId).toBeUndefined()
  })

  it("la propia sucursal recibe los datos", async () => {
    montar(turno())
    mockAuthSuccess({ role: "VENDEDOR", userId: "v-1", sucursalId: S1 })
    const { status, body } = await parseResponse(await prefill(createGetRequest(), ctx))
    expect(status).toBe(200)
    expect(body.turnoId).toBe("turno-1")
  })
})

describe("GET /api/turnos/disponibilidad", () => {
  const url = (tecnicoId: string) =>
    `http://localhost/api/turnos/disponibilidad?tecnicoId=${tecnicoId}&inicio=2026-08-01T10:15:00Z&fin=2026-08-01T10:45:00Z`
  const conflicto = (sucursal_id: string) => [
    { id: "t-9", inicio: "2026-08-01T10:00:00Z", fin: "2026-08-01T11:00:00Z", tipo: "retiro", estado: "agendado", sucursal_id, clientes: { nombre: "Juan Pérez" } },
  ]
  const montarConflicto = (sucursal: string) =>
    mockSupabaseFrom({
      turnos: createChainMock(conflicto(sucursal)),
      users: createChainMock(null),
      organizations: createChainMock(null),
    })

  it("TECNICO solo consulta su propia agenda", async () => {
    montarConflicto(S1)
    mockAuthSuccess({ role: "TECNICO", userId: "tec-1", sucursalId: S1 })
    expect((await disponibilidad(createGetRequest(url("tec-2")))).status).toBe(403)
    expect((await disponibilidad(createGetRequest(url("tec-1")))).status).toBe(200)
  })

  it("un conflicto de otra sucursal se informa sin el nombre del cliente", async () => {
    montarConflicto(S2)
    mockAuthSuccess({ role: "VENDEDOR", userId: "v-1", sucursalId: S1 })
    const { body } = await parseResponse(await disponibilidad(createGetRequest(url("tec-1"))))
    expect(body.disponible).toBe(false)
    expect(body.conflictos).toHaveLength(1)
    expect(body.conflictos[0].clienteNombre).toBeNull()
  })

  it("el de la propia sucursal (y el ADMIN) ven el nombre", async () => {
    montarConflicto(S1)
    mockAuthSuccess({ role: "VENDEDOR", userId: "v-1", sucursalId: S1 })
    const propia = await parseResponse(await disponibilidad(createGetRequest(url("tec-1"))))
    expect(propia.body.conflictos[0].clienteNombre).toBe("Juan Pérez")

    montarConflicto(S2)
    mockAuthSuccess({ role: "ADMIN" })
    const admin = await parseResponse(await disponibilidad(createGetRequest(url("tec-1"))))
    expect(admin.body.conflictos[0].clienteNombre).toBe("Juan Pérez")
  })
})
