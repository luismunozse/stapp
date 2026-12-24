import { beforeEach, describe, expect, it, vi } from "vitest"
import { createChainMock, mockAuthSuccess, mockSupabaseFrom, parseResponse } from "./helpers"

vi.mock("@/lib/subscriptions", () => ({ hasPlanFeature: vi.fn() }))

import { hasPlanFeature } from "@/lib/subscriptions"
import { GET } from "@/app/api/configuracion/disponible/route"

const pais = (p: string) => mockSupabaseFrom({ organizations: createChainMock({ pais: p }) })

describe("GET /api/configuracion/disponible", () => {
  beforeEach(() => {
    mockAuthSuccess()
    vi.mocked(hasPlanFeature).mockResolvedValue(true)
  })

  it("ofrece ARCA solo en Argentina y con el plan que la incluye", async () => {
    pais("AR")
    expect((await parseResponse(await GET())).body).toEqual({ arca: true, importaciones: true })

    pais("UY")
    expect((await parseResponse(await GET())).body.arca).toBe(false)

    pais("AR")
    vi.mocked(hasPlanFeature).mockResolvedValue(false)
    expect((await parseResponse(await GET())).body).toEqual({ arca: false, importaciones: false })
  })

  it("es solo para administradores", async () => {
    mockAuthSuccess({ role: "TECNICO" })
    expect((await GET()).status).toBe(403)
  })

  it("si no se pudo leer, responde error", async () => {
    mockSupabaseFrom({ organizations: createChainMock(null, { message: "sin conexión" }) })
    expect((await GET()).status).toBe(500)
  })
})
