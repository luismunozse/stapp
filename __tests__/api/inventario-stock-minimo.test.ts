import { describe, it, expect, vi, beforeEach } from "vitest"
import { auth } from "@/lib/auth"
import { supabaseAdmin } from "@/lib/supabase"
import {
  mockAuthSuccess,
  createChainMock,
  mockSupabaseFrom,
  createGetRequest,
  createPostRequest,
  parseResponse,
} from "./helpers"

import { GET as sugerir, POST as aplicar } from "@/app/api/inventario/stock-minimo/route"
import { GET as listar } from "@/app/api/inventario/route"
import { PATCH as bulk } from "@/app/api/inventario/bulk/route"

function mockTecnico() {
  vi.mocked(auth).mockResolvedValue({
    user: { id: "tecnico-1", organizationId: "org-1", role: "TECNICO", email: "t@t.com" },
    expires: new Date(Date.now() + 86400000).toISOString(),
  } as any)
}

const filasInventario = [
  { id: "a", codigo: "A", nombre: "Bateria", stock: 3, stock_minimo: null },
  { id: "b", codigo: "B", nombre: "Modulo", stock: 2, stock_minimo: null },
  { id: "c", codigo: "C", nombre: "Flex", stock: 1, stock_minimo: 4 },
]
const sugerencias = [
  { inventario_id: "a", consumo: 40, lead_time_dias: 7, sugerido: 4 },
  { inventario_id: "b", consumo: 0, lead_time_dias: 7, sugerido: 0 },
  { inventario_id: "c", consumo: 3, lead_time_dias: 7, sugerido: 1 },
]

function mockDatos(inventario = createChainMock(filasInventario)) {
  mockSupabaseFrom({ inventario, organizations: createChainMock({ umbral_stock_bajo: 5 }) })
  const rpcChain = createChainMock(sugerencias)
  vi.mocked(supabaseAdmin.rpc).mockReturnValue(rpcChain as any)
  return { inventario, rpcChain }
}

describe("GET /api/inventario/stock-minimo", () => {
  beforeEach(() => vi.clearAllMocks())

  it("junta el consumo con los datos del ítem", async () => {
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    mockDatos()
    const { status, body } = await parseResponse(
      await sugerir(createGetRequest("http://localhost:3000/api/inventario/stock-minimo?dias=30"))
    )
    expect(status).toBe(200)
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith("sugerir_stock_minimo", { p_organization_id: "org-1", p_dias: 30 })
    expect(body.umbralGeneral).toBe(5)
    expect(body.items[0]).toEqual({
      id: "a", codigo: "A", nombre: "Bateria", stock: 3, stockMinimo: null, consumo: 40, leadTimeDias: 7, sugerido: 4,
    })
  })

  it("un período no ofrecido vuelve a 90 días", async () => {
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    mockDatos()
    await sugerir(createGetRequest("http://localhost:3000/api/inventario/stock-minimo?dias=9999"))
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith("sugerir_stock_minimo", { p_organization_id: "org-1", p_dias: 90 })
  })

  it("un técnico no accede", async () => {
    mockTecnico()
    mockDatos()
    const res = await sugerir(createGetRequest("http://localhost:3000/api/inventario/stock-minimo"))
    expect(res.status).toBe(403)
  })
})

describe("POST /api/inventario/stock-minimo", () => {
  beforeEach(() => vi.clearAllMocks())

  it("recalcula en el servidor y escribe un UPDATE por valor", async () => {
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    const inventario = createChainMock(filasInventario)
    mockDatos(inventario)

    const { status } = await parseResponse(
      await aplicar(createPostRequest({ dias: 90, incluirSinConsumo: true, reemplazarPropios: false }))
    )
    expect(status).toBe(200)
    // "c" tiene mínimo propio: no se toca.
    expect(inventario.update).toHaveBeenCalledWith(expect.objectContaining({ stock_minimo: 4 }))
    expect(inventario.update).toHaveBeenCalledWith(expect.objectContaining({ stock_minimo: 0 }))
    expect(inventario.update).toHaveBeenCalledTimes(2)
    expect(inventario.in).toHaveBeenCalledWith("id", ["a"])
    expect(inventario.in).toHaveBeenCalledWith("id", ["b"])
    expect(inventario.eq).toHaveBeenCalledWith("organization_id", "org-1")
  })
})

describe("filtro y acción masiva", () => {
  beforeEach(() => vi.clearAllMocks())

  it("el filtro de bajo stock usa el campo calculado por ítem", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    const chain = createChainMock([], null, 0)
    mockSupabaseFrom({ inventario: chain })
    await listar(createGetRequest("http://localhost:3000/api/inventario?bajoStock=true"))
    expect(chain.eq).toHaveBeenCalledWith("bajo_stock", true)
    expect(chain.lte).not.toHaveBeenCalled()
  })

  it("la acción masiva fija el mínimo o lo devuelve al general", async () => {
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    const chain = createChainMock([{ id: "a" }, { id: "b" }])
    mockSupabaseFrom({ inventario: chain })

    const req = (stockMinimo: number | null) =>
      new Request("http://localhost:3000/api/inventario/bulk", {
        method: "PATCH",
        body: JSON.stringify({ ids: ["a", "b"], action: "set_stock_minimo", payload: { stockMinimo } }),
      })
    expect((await bulk(req(2))).status).toBe(200)
    expect(chain.update).toHaveBeenCalledWith(expect.objectContaining({ stock_minimo: 2 }))
    expect((await bulk(req(null))).status).toBe(200)
    expect(chain.update).toHaveBeenCalledWith(expect.objectContaining({ stock_minimo: null }))
  })
})
