// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"

// La pertenencia de cliente/sector se prueba en ordenes-referencias-org.test.ts.
vi.mock("@/lib/referencias-cliente", () => ({ validarClienteYSector: vi.fn().mockResolvedValue(null) }))
import {
  mockAuthSuccess,
  mockSupabaseFrom,
  createChainMock,
  createPostRequest,
  parseResponse,
} from "./helpers"

vi.mock("@/lib/operadores", () => ({ resolveOperador: vi.fn() }))

vi.mock("@/lib/plan-limits", () => ({
  enforcePlanLimit: vi.fn().mockResolvedValue(null),
  isPlanLimitError: vi.fn().mockReturnValue(false),
  planLimitErrorResponse: vi.fn(),
}))

vi.mock("@/lib/counters", () => ({
  getNextOrderNumberByType: vi.fn().mockResolvedValue({ codigo: "CEL-001", numero: 1 }),
}))

vi.mock("@/lib/audit", () => ({
  createAuditLogger: vi.fn(() => ({
    create: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
  })),
}))

vi.mock("@/lib/storage", () => ({
  uploadOrderPhoto: vi.fn().mockResolvedValue({ url: "http://example.com/photo.jpg", path: "photos/1.jpg" }),
  base64ToBuffer: vi.fn().mockReturnValue(Buffer.from("fake")),
}))

vi.mock("@/lib/notifications/queue", () => ({
  queueNotification: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/lib/tipos-dispositivo-config", () => ({
  tipoValidaImei: vi.fn().mockResolvedValue(false),
}))

vi.mock("@/lib/sucursal", () => ({
  sucursalParaEscritura: vi.fn().mockResolvedValue("suc-1"),
  sucursalParaLectura: vi.fn().mockResolvedValue({ verTodas: true, sucursalId: null }),
}))

vi.mock("@/lib/push/send", () => ({
  sendPushToUsers: vi.fn().mockResolvedValue(undefined),
}))

import { POST } from "@/app/api/ordenes/route"
import { resolveOperador } from "@/lib/operadores"

const SESSION_USER_ID = "user-1"

const MINIMAL_ORDER_BODY = {
  clienteId: "c1",
  dispositivo: "iPhone 14",
  tipoDispositivo: "CELULAR",
  problemaReportado: "No enciende",
}

const MOCK_ORDER = {
  id: "o-new",
  numero_orden: 1,
  codigo_orden: "CEL-001",
  cliente_id: "c1",
  organization_id: "org-1",
  tipo_dispositivo: "CELULAR",
  dispositivo: "iPhone 14",
  problema_reportado: "No enciende",
  estado: "RECIBIDO",
  fecha_ingreso: "2024-01-01",
  fecha_prometida: null,
  public_token: "abc123",
  clientes: { id: "c1", nombre: "Juan", email: null, telefono: null },
}

/**
 * Migración 450: con "exigir caja abierta" prendido, una seña al crear la orden
 * necesita caja abierta en la sucursal de la orden. Se corta ANTES de crear la
 * orden; sin seña la orden se crea igual.
 */
describe("POST /api/ordenes — seña con exigir caja abierta (450)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN", userId: SESSION_USER_ID })
    vi.mocked(resolveOperador).mockResolvedValue(SESSION_USER_ID)
  })

  function montar(sesiones: unknown[]) {
    const insertSpy = vi.fn().mockReturnValue(createChainMock(MOCK_ORDER))
    const sesionesChain = createChainMock(sesiones)
    mockSupabaseFrom({
      ordenes_servicio: { ...createChainMock(MOCK_ORDER), insert: insertSpy } as any,
      organizations: createChainMock({ nombre: "Mi Taller", pos_exige_caja_abierta: true }),
      sesiones_caja: sesionesChain,
      cobros_orden: createChainMock(null),
    })
    return { insertSpy, sesionesChain }
  }

  it("con seña y la caja cerrada: 409 CAJA_CERRADA y no crea la orden", async () => {
    const { insertSpy, sesionesChain } = montar([])
    const res = await POST(createPostRequest({ ...MINIMAL_ORDER_BODY, sena: 500, metodoPagoSena: "EFECTIVO" }, "http://localhost/api/ordenes"))
    const { status, body } = await parseResponse(res)
    expect(status).toBe(409)
    expect(body.code).toBe("CAJA_CERRADA")
    expect(body.error).toMatch(/sin seña/)
    expect(insertSpy).not.toHaveBeenCalled()
    expect(sesionesChain.eq).toHaveBeenCalledWith("sucursal_id", "suc-1")
  })

  it("con seña y la caja abierta: crea la orden", async () => {
    const { insertSpy } = montar([{ id: "ses-1" }])
    await POST(createPostRequest({ ...MINIMAL_ORDER_BODY, sena: 500, metodoPagoSena: "EFECTIVO" }, "http://localhost/api/ordenes"))
    expect(insertSpy).toHaveBeenCalled()
  })

  it("sin seña la crea aunque la caja esté cerrada, sin consultarla", async () => {
    const { insertSpy, sesionesChain } = montar([])
    await POST(createPostRequest(MINIMAL_ORDER_BODY, "http://localhost/api/ordenes"))
    expect(insertSpy).toHaveBeenCalled()
    expect(sesionesChain.select).not.toHaveBeenCalled()
  })
})
