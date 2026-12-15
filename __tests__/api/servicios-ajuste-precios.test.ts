import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createPostRequest, parseResponse } from "./helpers"

import { cargarConfigMoneda } from "@/lib/currency/tipo-cambio.server"
import { resolverConfigMoneda } from "@/lib/currency/config-moneda"
import { POST } from "@/app/api/servicios/ajuste-precios/route"

vi.mock("@/lib/currency/tipo-cambio.server", () => ({ cargarConfigMoneda: vi.fn() }))

const URL_AJUSTE = "http://localhost:3000/api/servicios/ajuste-precios"

describe("POST /api/servicios/ajuste-precios", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(cargarConfigMoneda).mockResolvedValue({
      config: resolverConfigMoneda({ multimoneda_habilitada: true, moneda_extranjera: "USD" } as any, "AR"),
      fila: null,
    } as any)
  })

  it("rechaza a quien no es ADMIN", async () => {
    mockAuthSuccess({ role: "TECNICO" })
    mockSupabaseFrom({ servicios: createChainMock([]) })
    const res = await POST(createPostRequest({ ids: ["a"], porcentaje: 10, redondeo: 0 }, URL_AJUSTE))
    expect(res.status).toBe(403)
  })

  it("valida porcentaje fuera de rango y en cero", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    mockSupabaseFrom({ servicios: createChainMock([]) })
    for (const porcentaje of [0, -95, 600]) {
      const res = await POST(createPostRequest({ ids: ["a"], porcentaje, redondeo: 0 }, URL_AJUSTE))
      expect(res.status).toBe(400)
    }
  })

  it("rechaza un redondeo que no está en la lista", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    mockSupabaseFrom({ servicios: createChainMock([]) })
    const res = await POST(createPostRequest({ ids: ["a"], porcentaje: 10, redondeo: 50 }, URL_AJUSTE))
    expect(res.status).toBe(400)
  })

  it("recalcula con los precios guardados y protege cada fila con el precio leído", async () => {
    mockAuthSuccess({ organizationId: "org-1", role: "ADMIN" })
    const chain = createChainMock([
      { id: "a", precio: "12345", moneda: null },
      { id: "b", precio: "40", moneda: "USD" },
    ])
    mockSupabaseFrom({ servicios: chain })

    const { status, body } = await parseResponse(
      await POST(createPostRequest({ ids: ["a", "b", "a"], porcentaje: 12, redondeo: 100 }, URL_AJUSTE))
    )

    expect(status).toBe(200)
    expect(chain.eq).toHaveBeenCalledWith("organization_id", "org-1")
    expect(chain.in).toHaveBeenCalledWith("id", ["a", "b"])
    expect(chain.update).toHaveBeenCalledWith({ precio: 13800 })
    expect(chain.update).toHaveBeenCalledWith({ precio: 44.8 })
    expect(chain.eq).toHaveBeenCalledWith("precio", 12345)
    expect(chain.eq).toHaveBeenCalledWith("precio", 40)
    expect(body).toEqual({ actualizados: 2, fallidos: 0, sinCambios: 0 })
  })

  it("ajusta también las variantes de precio del servicio (448)", async () => {
    mockAuthSuccess({ organizationId: "org-1", role: "ADMIN" })
    const chain = createChainMock([
      { id: "a", precio: "100", moneda: null, variantes: [{ nombre: "iPhone 12", precio: 85000 }] },
    ])
    mockSupabaseFrom({ servicios: chain })

    const { status } = await parseResponse(
      await POST(createPostRequest({ ids: ["a"], porcentaje: 10, redondeo: 0 }, URL_AJUSTE))
    )

    expect(status).toBe(200)
    expect(chain.update).toHaveBeenCalledWith({ precio: 110, variantes: [{ nombre: "iPhone 12", precio: 93500 }] })
  })
})
