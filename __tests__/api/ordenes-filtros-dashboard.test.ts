import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import {
  mockAuthSuccess,
  createChainMock,
  mockSupabaseFrom,
  createGetRequest,
} from "./helpers"

vi.mock("@/lib/sucursal", () => ({
  sucursalParaLectura: vi.fn().mockResolvedValue({ verTodas: true, sucursalId: null }),
}))

vi.mock("@/lib/db-utils", () => ({
  formatOrden: (o: any) => o,
}))

import { GET } from "@/app/api/ordenes/route"

const ESTADOS_ACTIVOS = ["RECIBIDO", "EN_DIAGNOSTICO", "PRESUPUESTADO", "APROBADO", "EN_REPARACION", "ESPERANDO_REPUESTO"]

describe("GET /api/ordenes — grupos del dashboard", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("activas=true filtra las órdenes en curso (tarjeta 'Órdenes pendientes')", async () => {
    mockAuthSuccess()
    const chain = createChainMock([], null, 0)
    mockSupabaseFrom({ ordenes_servicio: chain })

    await GET(createGetRequest("http://localhost:3000/api/ordenes?activas=true"))

    expect(chain.in).toHaveBeenCalledWith("estado", ESTADOS_ACTIVOS)
  })

  it("cobroPendiente=true usa la misma definición que 'Cobros pendientes'", async () => {
    mockAuthSuccess()
    const chain = createChainMock([], null, 0)
    mockSupabaseFrom({ ordenes_servicio: chain })

    await GET(createGetRequest("http://localhost:3000/api/ordenes?cobroPendiente=true"))

    expect(chain.in).toHaveBeenCalledWith("estado_cobro", ["PENDIENTE", "PARCIAL"])
    expect(chain.in).toHaveBeenCalledWith("estado", ["REPARADO", "ENTREGADO", "ENTREGADO_SIN_REPARACION"])
    expect(chain.gt).toHaveBeenCalledWith("costo_final", 0)
  })

  it("sin los params no agrega esos filtros", async () => {
    mockAuthSuccess()
    const chain = createChainMock([], null, 0)
    mockSupabaseFrom({ ordenes_servicio: chain })

    await GET(createGetRequest("http://localhost:3000/api/ordenes"))

    expect(chain.in.mock.calls.some((c) => c[0] === "estado" || c[0] === "estado_cobro")).toBe(false)
    expect(chain.gt.mock.calls.some((c) => c[0] === "costo_final")).toBe(false)
  })
})

describe("GET /api/ordenes — vencimiento y fechas por día de la organización", () => {
  const CERRADOS = "(ENTREGADO,ENTREGADO_SIN_REPARACION,ENTREGADO_SIN_COBRO,CANCELADO,SIN_REPARACION,SIN_FALLA_DETECTADA)"

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ["Date"] })
    // 22:00 del 10/12 en Argentina = 01:00 UTC del 11/12.
    vi.setSystemTime(new Date("2026-12-11T01:00:00.000Z"))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function mockConZona(zona: string | null = "America/Argentina/Buenos_Aires") {
    mockAuthSuccess()
    const chain = createChainMock([], null, 0)
    mockSupabaseFrom({
      ordenes_servicio: chain,
      organizations: createChainMock(zona ? { zona_horaria: zona } : null),
    })
    return chain
  }

  it("vencidas: solo las prometidas para antes de hoy (la de hoy 9:00 no entra)", async () => {
    const chain = mockConZona()

    await GET(createGetRequest("http://localhost:3000/api/ordenes?vencimiento=vencidas"))

    // Inicio del 10/12 en Argentina; la fecha prometida del 10 (12:00Z) queda afuera.
    expect(chain.lt).toHaveBeenCalledWith("fecha_prometida", "2026-12-10T03:00:00.000Z")
    expect(chain.not).toHaveBeenCalledWith("estado", "in", CERRADOS)
  })

  it("venceHoy: el día local de la organización, no el del servidor", async () => {
    const chain = mockConZona()

    await GET(createGetRequest("http://localhost:3000/api/ordenes?vencimiento=venceHoy"))

    expect(chain.gte).toHaveBeenCalledWith("fecha_prometida", "2026-12-10T03:00:00.000Z")
    expect(chain.lte).toHaveBeenCalledWith("fecha_prometida", "2026-12-11T02:59:59.999Z")
    expect(chain.not).toHaveBeenCalledWith("estado", "in", CERRADOS)
  })

  it("fechaDesde/fechaHasta acotan el día de la organización", async () => {
    const chain = mockConZona()

    await GET(createGetRequest("http://localhost:3000/api/ordenes?fechaDesde=2026-12-01&fechaHasta=2026-12-05"))

    expect(chain.gte).toHaveBeenCalledWith("fecha_ingreso", "2026-12-01T03:00:00.000Z")
    expect(chain.lte).toHaveBeenCalledWith("fecha_ingreso", "2026-12-06T02:59:59.999Z")
  })

  it("una fecha mal formada se ignora en vez de romper", async () => {
    const chain = mockConZona()

    const res = await GET(createGetRequest("http://localhost:3000/api/ordenes?fechaDesde=ayer"))

    expect(res.status).toBe(200)
    expect(chain.gte.mock.calls.some((c) => c[0] === "fecha_ingreso")).toBe(false)
  })
})
