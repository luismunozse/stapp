// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("@/lib/referencias-cliente", () => ({ validarClienteYSector: vi.fn().mockResolvedValue(null) }))
import { supabaseAdmin } from "@/lib/supabase"
import { mockAuthSuccess, mockSupabaseFrom, createChainMock, createPostRequest, parseResponse } from "./helpers"

vi.mock("@/lib/operadores", () => ({ resolveOperador: vi.fn().mockResolvedValue("user-1") }))
vi.mock("@/lib/plan-limits", () => ({
  enforcePlanLimit: vi.fn().mockResolvedValue(null),
  isPlanLimitError: vi.fn().mockReturnValue(false),
  planLimitErrorResponse: vi.fn(),
}))
vi.mock("@/lib/counters", () => ({
  getNextOrderNumberByType: vi.fn().mockResolvedValue({ codigo: "CEL-001", numero: 1 }),
}))
vi.mock("@/lib/audit", () => ({
  createAuditLogger: vi.fn(() => ({ create: vi.fn().mockResolvedValue(undefined), update: vi.fn().mockResolvedValue(undefined) })),
}))
vi.mock("@/lib/storage", () => ({ uploadOrderPhoto: vi.fn(), base64ToBuffer: vi.fn() }))
vi.mock("@/lib/notifications/queue", () => ({ queueNotification: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/tipos-dispositivo-config", () => ({ tipoValidaImei: vi.fn().mockResolvedValue(false) }))
vi.mock("@/lib/sucursal", () => ({
  sucursalParaEscritura: vi.fn().mockResolvedValue("suc-1"),
  sucursalParaLectura: vi.fn().mockResolvedValue({ verTodas: true, sucursalId: null }),
}))
vi.mock("@/lib/push/send", () => ({ sendPushToUsers: vi.fn().mockResolvedValue(undefined) }))

import { POST } from "@/app/api/ordenes/route"

const BODY = { clienteId: "c1", dispositivo: "Notebook", tipoDispositivo: "NOTEBOOK", problemaReportado: "Mantenimiento mensual" }
const ORDEN = {
  id: "o-new", numero_orden: 1, codigo_orden: "NB-001", cliente_id: "c1", organization_id: "org-1",
  tipo_dispositivo: "NOTEBOOK", dispositivo: "Notebook", problema_reportado: "Mantenimiento mensual",
  estado: "RECIBIDO", presupuesto: null, costo_final: null, fecha_ingreso: "2026-12-28", fecha_prometida: null,
  public_token: "abc123", clientes: { id: "c1", nombre: "Juan", email: null, telefono: null },
}

/** Orden en que se tocó la base: sirve para ver que los servicios entran antes que la seña. */
let pasos: string[] = []

function montar(servicio: unknown = { id: "srv-1", nombre: "Mantenimiento mensual", precio: 25000, moneda: null, variantes: [] }) {
  const insertOrden = vi.fn(() => { pasos.push("orden"); return createChainMock({ ...ORDEN }) })
  const servicios = createChainMock(servicio)
  mockSupabaseFrom({
    ordenes_servicio: { ...createChainMock({ ...ORDEN }), insert: insertOrden } as any,
    organizations: createChainMock({ nombre: "Mi Taller" }),
    servicios,
    cobros_orden: { ...createChainMock(null), insert: vi.fn(() => { pasos.push("seña"); return createChainMock(null) }) } as any,
  })
  return { insertOrden, servicios }
}

function mockRpc(porServicio: (args: any) => any) {
  vi.mocked(supabaseAdmin.rpc).mockImplementation(((nombre: string, args: any) => {
    if (nombre !== "agregar_servicio_orden") return Promise.resolve({ data: null, error: null })
    pasos.push(`servicio:${args.p_nombre}`)
    return Promise.resolve(porServicio(args))
  }) as any)
}
const guardado = (args: any) => ({
  data: { success: true, id: "lin", nombre: args.p_nombre, montoActualizado: false, campoSincronizado: null, sumaLineas: args.p_precio_unitario },
  error: null,
})
const llamadasServicio = () => vi.mocked(supabaseAdmin.rpc).mock.calls.filter(([n]) => (n as string) === "agregar_servicio_orden")
const crear = (extra: Record<string, unknown>) =>
  POST(createPostRequest({ ...BODY, ...extra }, "http://localhost/api/ordenes")).then(parseResponse)

describe("POST /api/ordenes — servicios elegidos al crear la orden", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    pasos = []
    mockAuthSuccess({ role: "ADMIN", userId: "user-1" })
  })

  it("carga cada servicio en la orden nueva, con el precio que se vio en pantalla", async () => {
    const { servicios } = montar()
    mockRpc(guardado)
    const { status, body } = await crear({ presupuesto: 40000, servicios: [{ servicioId: "srv-1", cantidad: 2, precioUnitario: 20000 }] })
    expect(status).toBe(201)
    expect(body.serviciosNoGuardados).toEqual([])
    expect(llamadasServicio()).toHaveLength(1)
    expect(llamadasServicio()[0][1]).toMatchObject({
      p_orden_id: "o-new", p_organization_id: "org-1", p_servicio_id: "srv-1",
      p_nombre: "Mantenimiento mensual", p_cantidad: 2, p_precio_unitario: 20000, p_incluido_en_presupuesto: false,
    })
    // El catálogo se lee siempre dentro del taller.
    expect(servicios.eq).toHaveBeenCalledWith("organization_id", "org-1")
  })

  it("los servicios entran antes que la seña: con plata cobrada la base ya no mueve el monto", async () => {
    montar()
    mockRpc(guardado)
    await crear({ presupuesto: 25000, presupuestoAceptado: true, sena: 5000, servicios: [{ servicioId: "srv-1", cantidad: 1 }] })
    expect(pasos).toEqual(["orden", "servicio:Mantenimiento mensual", "seña"])
  })

  it("si un servicio falla, la orden y los demás servicios quedan, y se informa cuál faltó", async () => {
    montar()
    mockRpc((args) => (args.p_cantidad === 1 ? { data: null, error: { message: "boom" } } : guardado(args)))
    const { status, body } = await crear({ servicios: [{ servicioId: "srv-1", cantidad: 1 }, { servicioId: "srv-1", cantidad: 2 }] })
    expect(status).toBe(201)
    expect(llamadasServicio()).toHaveLength(2)
    expect(body.serviciosNoGuardados).toEqual([0])
  })

  it("un servicio borrado del catálogo no traba la orden: se informa", async () => {
    montar(null)
    mockRpc(guardado)
    const { status, body } = await crear({ servicios: [{ servicioId: "srv-x", cantidad: 1 }] })
    expect(status).toBe(201)
    expect(body.serviciosNoGuardados).toEqual([0])
    expect(llamadasServicio()).toHaveLength(0)
  })

  it("sin presupuesto escrito, la respuesta trae el que quedó en la orden", async () => {
    montar()
    mockRpc((args) => ({ data: { ...guardado(args).data, montoActualizado: true, campoSincronizado: "presupuesto", sumaLineas: 25000 }, error: null }))
    const { body } = await crear({ servicios: [{ servicioId: "srv-1", cantidad: 1 }] })
    expect(body.presupuesto).toBe(25000)
  })

  it.each(["TECNICO", "VENDEDOR"])("un %s no puede cargar servicios: 403 y no se crea la orden", async (role) => {
    mockAuthSuccess({ role, userId: "user-1", sucursalId: "suc-1" } as any)
    const { insertOrden } = montar()
    mockRpc(guardado)
    const { status } = await crear({ servicios: [{ servicioId: "srv-1", cantidad: 1 }] })
    expect(status).toBe(403)
    expect(insertOrden).not.toHaveBeenCalled()
  })

  it("rechaza una cantidad inválida antes de crear la orden", async () => {
    const { insertOrden } = montar()
    const { status } = await crear({ servicios: [{ servicioId: "srv-1", cantidad: 0 }] })
    expect(status).toBe(400)
    expect(insertOrden).not.toHaveBeenCalled()
  })

  it("sin servicios, la orden se crea igual que siempre", async () => {
    montar()
    mockRpc(guardado)
    const { status, body } = await crear({})
    expect(status).toBe(201)
    expect(llamadasServicio()).toHaveLength(0)
    expect(body).not.toHaveProperty("serviciosNoGuardados")
  })
})
