import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, mockSupabaseFrom, createChainMock, createGetRequest, parseResponse } from "./helpers"

import { GET } from "@/app/api/caja/sesiones/route"

/**
 * ?current=true es lo que consulta el POS para saber si hay caja abierta (y, con
 * la migración 450, si puede cobrar). Tiene que mirar la sucursal donde cae la
 * venta, la misma que revisa POST /api/ventas.
 */
const url = "http://localhost/api/caja/sesiones?current=true"
const fila = { id: "ses-1", estado: "ABIERTA", fecha: "2026-12-16", saldo_inicial: "100", opened_at: "2026-12-16T10:00:00Z", users: null }

describe("GET /api/caja/sesiones?current=true — sucursal de la venta", () => {
  beforeEach(() => vi.clearAllMocks())

  it("un VENDEDOR mira la caja de su sucursal", async () => {
    mockAuthSuccess({ role: "VENDEDOR", sucursalId: "suc-1" } as any)
    const sesiones = createChainMock([fila])
    mockSupabaseFrom({ sesiones_caja: sesiones, organizations: createChainMock({}) })
    const { status, body } = await parseResponse(await GET(createGetRequest(url)))
    expect(status).toBe(200)
    expect(body.sesion?.id).toBe("ses-1")
    expect(sesiones.eq).toHaveBeenCalledWith("sucursal_id", "suc-1")
  })

  it("un ADMIN en 'todas las sucursales' mira la sucursal donde cae su venta (la principal), no cualquiera", async () => {
    mockAuthSuccess({ role: "ADMIN", sucursalId: null } as any)
    const sesiones = createChainMock([fila])
    mockSupabaseFrom({
      sesiones_caja: sesiones,
      sucursales: createChainMock({ id: "suc-principal" }),
      depositos: createChainMock(null),
      organizations: createChainMock({}),
    })
    const { status, body } = await parseResponse(await GET(createGetRequest(url)))
    expect(status).toBe(200)
    expect(body.sesion?.id).toBe("ses-1")
    expect(sesiones.eq).toHaveBeenCalledWith("sucursal_id", "suc-principal")
  })

  it("sin sesión abierta devuelve sesion: null", async () => {
    mockAuthSuccess({ role: "VENDEDOR", sucursalId: "suc-1" } as any)
    mockSupabaseFrom({ sesiones_caja: createChainMock([]), organizations: createChainMock({}) })
    const { body } = await parseResponse(await GET(createGetRequest(url)))
    expect(body.sesion).toBeNull()
  })
})
