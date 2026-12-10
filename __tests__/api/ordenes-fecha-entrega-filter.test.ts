import { describe, it, expect, vi, beforeEach } from "vitest"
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

describe("GET /api/ordenes — filtro fecha_entrega", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("filtra fecha_entrega >= cuando se pasa fechaEntregaDesde", async () => {
    mockAuthSuccess()
    const chain = createChainMock([], null, 0)
    mockSupabaseFrom({ ordenes_servicio: chain })

    await GET(
      createGetRequest("http://localhost:3000/api/ordenes?fechaEntregaDesde=2026-06-01")
    )

    // 00:00 del 1/6 en la zona de la organización (Argentina por defecto), no medianoche UTC.
    expect(chain.gte).toHaveBeenCalledWith("fecha_entrega", "2026-06-01T03:00:00.000Z")
  })

  it("filtra fecha_entrega <= cuando se pasa fechaEntregaHasta", async () => {
    mockAuthSuccess()
    const chain = createChainMock([], null, 0)
    mockSupabaseFrom({ ordenes_servicio: chain })

    await GET(
      createGetRequest("http://localhost:3000/api/ordenes?fechaEntregaHasta=2026-06-30")
    )

    // Último instante del 30/6 en la zona de la organización: lo entregado esa
    // noche (21-24 h, ya 1/7 en UTC) entra en el filtro.
    expect(chain.lte).toHaveBeenCalledWith("fecha_entrega", "2026-07-01T02:59:59.999Z")
  })

  it("no filtra por fecha_entrega cuando no se pasan los params", async () => {
    mockAuthSuccess()
    const chain = createChainMock([], null, 0)
    mockSupabaseFrom({ ordenes_servicio: chain })

    await GET(createGetRequest("http://localhost:3000/api/ordenes"))

    const gteEntrega = chain.gte.mock.calls.some((c) => c[0] === "fecha_entrega")
    const lteEntrega = chain.lte.mock.calls.some((c) => c[0] === "fecha_entrega")
    expect(gteEntrega).toBe(false)
    expect(lteEntrega).toBe(false)
  })
})
