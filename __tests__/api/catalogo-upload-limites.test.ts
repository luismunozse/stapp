import { describe, it, expect, beforeEach, vi } from "vitest"
import { mockSupabaseFrom, createChainMock, parseResponse } from "./helpers"

vi.mock("@/lib/rate-limit-db", () => ({ rateLimitDb: vi.fn() }))

import { rateLimitDb } from "@/lib/rate-limit-db"
import { POST } from "@/app/api/public/catalogo/[slug]/upload/route"

function call(slug = "mi-taller") {
  const form = new FormData()
  form.append("file", new File([new Uint8Array([1, 2, 3])], "x.jpg", { type: "image/jpeg" }))
  const req = new Request("http://localhost/api/x", {
    method: "POST",
    headers: { "x-vercel-forwarded-for": "5.5.5.5", "x-forwarded-for": "6.6.6.6" },
    body: form,
  })
  return POST(req, { params: Promise.resolve({ slug }) })
}

describe("POST /api/public/catalogo/[slug]/upload — límites", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(rateLimitDb).mockResolvedValue(true)
  })

  it("cuenta en la base por minuto, por día y por catálogo, con la IP del CDN", async () => {
    mockSupabaseFrom({ catalogo_config: createChainMock({ organization_id: "org-1", activo: true }) })
    await call()
    const keys = vi.mocked(rateLimitDb).mock.calls.map((c) => c[0])
    expect(keys).toEqual(["catupload:min:mi-taller:5.5.5.5", "catupload:dia:mi-taller:5.5.5.5", "catupload:slug:mi-taller"])
  })

  it("429 con el mensaje del límite que se agotó", async () => {
    mockSupabaseFrom({ catalogo_config: createChainMock({ organization_id: "org-1", activo: true }) })
    vi.mocked(rateLimitDb).mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    const { status, body } = await parseResponse(await call())
    expect(status).toBe(429)
    expect(body.error).toMatch(/por hoy/)
  })

  it("un catálogo inexistente no crea contadores", async () => {
    mockSupabaseFrom({ catalogo_config: createChainMock(null) })
    const res = await call("no-existe")
    expect(res.status).toBe(404)
    expect(rateLimitDb).not.toHaveBeenCalled()
  })
})
