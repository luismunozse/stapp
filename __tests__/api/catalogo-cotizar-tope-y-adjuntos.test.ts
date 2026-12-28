import { describe, it, expect, beforeEach, vi } from "vitest"
import { mockSupabaseFrom, createChainMock, parseResponse } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

vi.mock("@/lib/subscriptions", () => ({ hasPlanFeature: vi.fn().mockResolvedValue(true) }))
vi.mock("@/lib/counters", () => ({ getNextQuoteNumber: vi.fn().mockResolvedValue("COT-42") }))
vi.mock("@/lib/rate-limit-db", () => ({ rateLimitDb: vi.fn().mockResolvedValue(true) }))

import { POST } from "@/app/api/public/catalogo/[slug]/cotizar/route"

const BASE = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://proyecto.supabase.co"
const FOTO_PROPIA = `${new URL(BASE).origin}/storage/v1/object/public/catalogo/0123456789abcdef/cotizacion-publica/1700-abc.jpg`

function call(items: unknown[]) {
  const req = new Request("http://localhost:3000/api/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cliente: { nombre: "Ana", telefono: "1122334455" }, consent: true, items }),
  })
  return POST(req, { params: Promise.resolve({ slug: "mi-taller" }) })
}

function mockTables(tope: number | undefined) {
  mockSupabaseFrom({
    catalogo_config: createChainMock({ organization_id: "org-1", activo: true, whatsapp: null, titulo: "X", max_unidades_por_producto: tope }),
    catalogo_items: createChainMock([
      { id: "i1", nombre: "Funda", precio: 100, stock: null, inventario_id: null, activo: true, inventario: null, variantes: [] },
    ]),
    clientes: createChainMock([{ id: "cli-1", nombre: "Ana", email: null }]),
    cotizaciones: createChainMock(null, null, 0),
    users: createChainMock([]),
  })
}

describe("POST /api/public/catalogo/[slug]/cotizar — tope de unidades y adjuntos", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { ok: true, cotizacion_id: "cot-1", total: 100 }, error: null } as never)
  })

  it("rechaza más unidades que el tope del catálogo, sumando las líneas del mismo producto", async () => {
    mockTables(5)
    const res = await call([{ itemId: "i1", cantidad: 3 }, { itemId: "i1", cantidad: 3 }])
    const { status, body } = await parseResponse(res)
    expect(status).toBe(400)
    expect(body.code).toBe("MAX_UNIDADES")
    expect(body.error).toMatch(/hasta 5 unidades/)
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled()
  })

  it("acepta justo el tope", async () => {
    mockTables(5)
    const res = await call([{ itemId: "i1", cantidad: 5 }])
    expect(res.status).toBe(201)
  })

  it("sin tope configurado usa 20", async () => {
    mockTables(undefined)
    const res = await call([{ itemId: "i1", cantidad: 21 }])
    expect(res.status).toBe(400)
  })

  it("rechaza adjuntos que no son fotos subidas al catálogo", async () => {
    mockTables(20)
    const res = await call([{ itemId: "i1", cantidad: 1, adjuntos: ["https://evil.example/x.jpg"] }])
    expect(res.status).toBe(400)
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled()
  })

  it("acepta una foto subida por /upload", async () => {
    mockTables(20)
    const res = await call([{ itemId: "i1", cantidad: 1, adjuntos: [FOTO_PROPIA] }])
    expect(res.status).toBe(201)
    const args = vi.mocked(supabaseAdmin.rpc).mock.calls[0][1] as { p_items: Array<{ adjuntos: string[] }> }
    expect(args.p_items[0].adjuntos).toEqual([FOTO_PROPIA])
  })
})
