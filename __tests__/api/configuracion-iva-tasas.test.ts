import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, parseResponse } from "./helpers"

vi.mock("@/lib/subscriptions", () => ({
  hasPlanFeature: vi.fn().mockResolvedValue(false),
}))

import { PUT } from "@/app/api/configuracion/route"
import { GET as GET_OPERATIVA } from "@/app/api/configuracion/operativa/route"

const org = (over: Record<string, unknown> = {}) => ({
  id: "org-1",
  pais: "AR",
  iva_regimen: "INCLUIDO",
  iva_tasa: 21,
  iva_tasas: null,
  ...over,
})

const put = (body: unknown) =>
  PUT(new Request("http://localhost/api/configuracion", { method: "PUT", body: JSON.stringify(body) }) as any)

describe("/api/configuracion: tasas de IVA que usa el negocio", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess()
  })

  it("la configuración operativa sin elección devuelve todas las del país", async () => {
    mockSupabaseFrom({ organizations: createChainMock(org()) })
    const { body } = await parseResponse(await GET_OPERATIVA())
    expect(body.ivaTasasNegocio).toEqual([0, 10.5, 21, 27])
  })

  it("la configuración operativa devuelve las elegidas", async () => {
    mockSupabaseFrom({ organizations: createChainMock(org({ iva_tasas: ["21", "10.5"] })) })
    const { body } = await parseResponse(await GET_OPERATIVA())
    expect(body.ivaTasasNegocio).toEqual([10.5, 21])
  })

  it("PUT guarda las tasas aunque no venga otro campo", async () => {
    const orgs = createChainMock(org())
    mockSupabaseFrom({ organizations: orgs, inventario: createChainMock(null, null, 0) })
    const { status } = await parseResponse(await put({ ivaTasas: [21, 10.5] }))
    expect(status).toBe(200)
    expect(orgs.update).toHaveBeenCalledWith({ iva_tasas: [10.5, 21] })
  })

  it("PUT con la tasa por defecto sin marcar responde 400 y no guarda nada", async () => {
    const orgs = createChainMock(org())
    mockSupabaseFrom({ organizations: orgs, inventario: createChainMock(null, null, 0) })
    const { status, body } = await parseResponse(await put({ ivaTasa: 21, ivaTasas: [10.5], telefono: "123" }))
    expect(status).toBe(400)
    expect(body.error).toBe("La tasa por defecto tiene que estar entre las que usás")
    expect(orgs.update).not.toHaveBeenCalled()
  })

  it("PUT que quita una tasa en uso responde 409", async () => {
    mockSupabaseFrom({ organizations: createChainMock(org()), inventario: createChainMock(null, null, 2) })
    const { status, body } = await parseResponse(await put({ ivaTasas: [21, 10.5] }))
    expect(status).toBe(409)
    expect(body.error).toMatch(/2 productos usan/)
  })
})
