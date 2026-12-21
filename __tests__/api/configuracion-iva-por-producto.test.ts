import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, parseResponse } from "./helpers"

vi.mock("@/lib/subscriptions", () => ({
  hasPlanFeature: vi.fn().mockResolvedValue(false),
}))

import { GET } from "@/app/api/configuracion/route"

const org = (over: Record<string, unknown> = {}) => ({
  id: "org-1",
  pais: "AR",
  iva_regimen: "EXENTO",
  iva_tasa: null,
  ...over,
})

describe("GET /api/configuracion: ivaPorProductoVisible e ivaTasaNegocio", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess()
  })

  it("EXENTO con credenciales de Responsable Inscripto: visible", async () => {
    mockSupabaseFrom({
      organizations: createChainMock(org()),
      facturacion_credenciales: createChainMock({ condicion_fiscal: "RESPONSABLE_INSCRIPTO" }),
    })
    const { body } = await parseResponse(await GET())
    expect(body.ivaPorProductoVisible).toBe(true)
  })

  it("EXENTO con credenciales de monotributo: no visible", async () => {
    mockSupabaseFrom({
      organizations: createChainMock(org()),
      facturacion_credenciales: createChainMock({ condicion_fiscal: "MONOTRIBUTO" }),
    })
    const { body } = await parseResponse(await GET())
    expect(body.ivaPorProductoVisible).toBe(false)
  })

  it("EXENTO sin credenciales: no visible", async () => {
    mockSupabaseFrom({
      organizations: createChainMock(org()),
      facturacion_credenciales: createChainMock(null),
    })
    const { body } = await parseResponse(await GET())
    expect(body.ivaPorProductoVisible).toBe(false)
  })

  it("si falla la lectura de credenciales no rompe el GET y queda no visible", async () => {
    mockSupabaseFrom({
      organizations: createChainMock(org()),
      facturacion_credenciales: createChainMock(null, { message: "boom" }),
    })
    const { status, body } = await parseResponse(await GET())
    expect(status).toBe(200)
    expect(body.ivaPorProductoVisible).toBe(false)
  })

  it("INCLUIDO: visible, sin mirar credenciales", async () => {
    mockSupabaseFrom({ organizations: createChainMock(org({ iva_regimen: "INCLUIDO" })) })
    const { body } = await parseResponse(await GET())
    expect(body.ivaPorProductoVisible).toBe(true)
  })

  it("ADITIVO: visible", async () => {
    mockSupabaseFrom({ organizations: createChainMock(org({ iva_regimen: "ADITIVO" })) })
    const { body } = await parseResponse(await GET())
    expect(body.ivaPorProductoVisible).toBe(true)
  })

  it("ivaTasaNegocio es la propia del negocio o, sin ella, la del país", async () => {
    mockSupabaseFrom({ organizations: createChainMock(org({ iva_regimen: "ADITIVO", iva_tasa: 10.5 })) })
    expect((await parseResponse(await GET())).body.ivaTasaNegocio).toBe(10.5)

    mockSupabaseFrom({ organizations: createChainMock(org({ iva_regimen: "ADITIVO", pais: "CL" })) })
    expect((await parseResponse(await GET())).body.ivaTasaNegocio).toBe(19)

    mockSupabaseFrom({ organizations: createChainMock(org({ iva_regimen: "ADITIVO" })) })
    expect((await parseResponse(await GET())).body.ivaTasaNegocio).toBe(21)
  })
})
