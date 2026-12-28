// @vitest-environment node
/** Una consulta fallida no es "caja cerrada" ni "no hay cierres". */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { GET } from "@/app/api/caja/sesiones/route"
import { createChainMock, createGetRequest, mockAuthSuccess, mockSupabaseFrom, parseResponse } from "./helpers"

const FALLA = { code: "57014", message: "timeout" }
const pedir = async (query: string) => parseResponse(await GET(createGetRequest(`http://localhost/api/caja/sesiones${query}`)))
const cierre = (n: number) => ({ id: `s${n}`, estado: "CERRADA", fecha: "2026-12-01", saldo_inicial: "0" })

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  mockAuthSuccess({ role: "ADMIN", sucursalId: "suc-1" } as any)
})

describe("GET /api/caja/sesiones cuando falla la lectura", () => {
  it("caja actual: contesta con error, no con sesion null", async () => {
    mockSupabaseFrom({ sesiones_caja: createChainMock(null, FALLA), sucursales: createChainMock({ id: "suc-1" }), depositos: createChainMock(null), organizations: createChainMock({}) })
    expect((await pedir("?current=true")).status).toBe(500)
  })

  it("historial: contesta con error, no con una lista vacía", async () => {
    mockSupabaseFrom({ sesiones_caja: createChainMock(null, FALLA), organizations: createChainMock({}) })
    expect((await pedir("")).status).toBe(500)
  })
})

describe("historial de más de 50 cierres", () => {
  it("devuelve 50 y dice que hay más", async () => {
    mockSupabaseFrom({ sesiones_caja: createChainMock(Array.from({ length: 51 }, (_, i) => cierre(i))), organizations: createChainMock({}) })
    const { body } = await pedir("")
    expect(body.sesiones).toHaveLength(50)
    expect(body.hayMas).toBe(true)
  })

  it("con 50 justos no hay más", async () => {
    mockSupabaseFrom({ sesiones_caja: createChainMock(Array.from({ length: 50 }, (_, i) => cierre(i))), organizations: createChainMock({}) })
    const { body } = await pedir("")
    expect(body.sesiones).toHaveLength(50)
    expect(body.hayMas).toBe(false)
  })
})
