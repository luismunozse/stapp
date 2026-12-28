// @vitest-environment node
/** Una foto de ingreso que no se guarda no deshace la orden, pero la respuesta tiene que decirlo. */
import { beforeEach, describe, expect, it, vi } from "vitest"

const { subir } = vi.hoisted(() => ({ subir: vi.fn() }))
vi.mock("@/lib/referencias-cliente", () => ({ validarClienteYSector: vi.fn().mockResolvedValue(null) }))
vi.mock("@/lib/operadores", () => ({ resolveOperador: vi.fn().mockResolvedValue("user-1") }))
vi.mock("@/lib/plan-limits", () => ({ enforcePlanLimit: vi.fn().mockResolvedValue(null), isPlanLimitError: () => false, planLimitErrorResponse: vi.fn() }))
vi.mock("@/lib/counters", () => ({ getNextOrderNumberByType: vi.fn().mockResolvedValue({ codigo: "CEL-001", numero: 1 }) }))
vi.mock("@/lib/audit", () => ({ createAuditLogger: vi.fn(() => ({ create: vi.fn().mockResolvedValue(undefined), update: vi.fn() })) }))
vi.mock("@/lib/storage", () => ({ uploadOrderPhoto: subir, base64ToBuffer: () => Buffer.from("x"), deleteFile: vi.fn() }))
vi.mock("@/lib/notifications/queue", () => ({ queueNotification: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/tipos-dispositivo-config", () => ({ tipoValidaImei: vi.fn().mockResolvedValue(false) }))
vi.mock("@/lib/sucursal", () => ({ sucursalParaEscritura: vi.fn().mockResolvedValue("suc-1"), sucursalParaLectura: vi.fn().mockResolvedValue({ verTodas: true, sucursalId: null }) }))
vi.mock("@/lib/push/send", () => ({ sendPushToUsers: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/onboarding/practica", () => ({ deletePracticeData: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/subscriptions", () => ({ hasPlanFeature: vi.fn().mockResolvedValue(true) }))

import { POST as crearOrden } from "@/app/api/ordenes/route"
import { POST as crearRecepcion } from "@/app/api/recepciones/route"
import { supabaseAdmin } from "@/lib/supabase"
import { createChainMock, createPostRequest, mockAuthSuccess, mockSupabaseFrom, parseResponse } from "./helpers"

const foto = { data: "aaaa", mime: "image/jpeg" }
const equipo = { dispositivo: "iPhone 14", tipoDispositivo: "CELULAR", problemaReportado: "No enciende" }

function montar(errorAlRegistrar: unknown = null) {
  mockSupabaseFrom({
    ordenes_servicio: createChainMock({ id: "o1", numero_orden: 1, codigo_orden: "CEL-001", organization_id: "org-1", clientes: null }),
    organizations: createChainMock({ nombre: "Taller", danos_recepcion_obligatorio: false }),
    clientes: createChainMock({ id: "c1" }),
    orden_eventos: createChainMock(null),
    fotos_orden: createChainMock(null, errorAlRegistrar),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  mockAuthSuccess({ role: "ADMIN", userId: "user-1" })
  subir.mockResolvedValue({ url: "u", path: "p" })
  vi.mocked(supabaseAdmin.rpc).mockResolvedValue({
    data: { recepcion: { id: "r1", numero: 1, codigo: "REC001" }, ordenes: [{ id: "o1", codigoOrden: "CEL001" }, { id: "o2", codigoOrden: "CEL002" }] },
    error: null,
  } as any)
})

describe("alta de una orden", () => {
  const crear = async () => parseResponse(await crearOrden(createPostRequest({ clienteId: "c1", ...equipo, fotos: [foto, foto, foto] }, "http://localhost/api/ordenes")))

  it("dice cuántas fotos no se subieron", async () => {
    montar()
    subir.mockRejectedValueOnce(new Error("storage"))
    const { status, body } = await crear()
    expect(status).toBe(201)
    expect(body.fotosNoGuardadas).toBe(1)
  })

  it("cuenta las que se subieron pero no se pudieron registrar", async () => {
    montar({ message: "timeout" })
    expect((await crear()).body.fotosNoGuardadas).toBe(3)
  })

  it("si se guardaron todas, 0", async () => {
    montar()
    expect((await crear()).body.fotosNoGuardadas).toBe(0)
  })
})

it("recepción de varios equipos: también lo dice", async () => {
  montar({ message: "timeout" })
  const { status, body } = await parseResponse(
    await crearRecepcion(createPostRequest({ clienteId: "c1", terminosAceptados: true, equipos: [{ ...equipo, fotos: [foto] }, { ...equipo, fotos: [foto, foto] }] })),
  )
  expect(status).toBe(201)
  expect(body.fotosNoGuardadas).toBe(3)
  expect(body.ordenesConFotosSinGuardar).toEqual(["CEL001", "CEL002"])
})
