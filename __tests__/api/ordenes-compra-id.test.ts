import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, parseResponse } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"
import { PUT, DELETE } from "@/app/api/ordenes-compra/[id]/route"

const ctx = { params: Promise.resolve({ id: "oc-1" }) }
const put = (body: any) =>
  new Request("http://localhost:3000/api/ordenes-compra/oc-1", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
const del = () => new Request("http://localhost:3000/api/ordenes-compra/oc-1", { method: "DELETE" })

describe("/api/ordenes-compra/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("PUT condiciona el UPDATE al estado leído y responde 409 si ya cambió", async () => {
    mockAuthSuccess()
    const lectura = createChainMock({ id: "oc-1", estado: "ENVIADA" })
    const escritura = createChainMock(null)
    let n = 0
    vi.mocked(supabaseAdmin.from).mockImplementation((() => (n++ === 0 ? lectura : escritura)) as any)

    const { status, body } = await parseResponse(await PUT(put({ estado: "CANCELADA" }), ctx))

    expect(status).toBe(409)
    expect(body.error).toMatch(/cambió/)
    expect(escritura.eq).toHaveBeenCalledWith("estado", "ENVIADA")
    expect(escritura.eq).toHaveBeenCalledWith("organization_id", "org-1")
  })

  it("DELETE rechaza una OC cancelada que ya recibió mercadería", async () => {
    mockAuthSuccess()
    const oc = createChainMock({ id: "oc-1", estado: "CANCELADA" })
    mockSupabaseFrom({
      ordenes_compra: oc,
      items_orden_compra: createChainMock([{ id: "item-1" }]),
    })

    const { status, body } = await parseResponse(await DELETE(del(), ctx))

    expect(status).toBe(409)
    expect(body.error).toMatch(/recibió mercadería/)
    expect(oc.delete).not.toHaveBeenCalled()
  })

  it("DELETE borra una OC en borrador sin recepciones", async () => {
    mockAuthSuccess()
    const oc = createChainMock({ id: "oc-1", estado: "BORRADOR" })
    mockSupabaseFrom({ ordenes_compra: oc, items_orden_compra: createChainMock([]) })

    const { status } = await parseResponse(await DELETE(del(), ctx))

    expect(status).toBe(200)
    expect(oc.delete).toHaveBeenCalled()
  })
})
