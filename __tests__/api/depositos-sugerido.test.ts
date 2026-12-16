/**
 * GET /api/depositos marca el depósito donde conviene poner stock nuevo: el de la
 * sucursal de quien opera, o el principal de la org cuando ve todas. Sin esto el
 * alta elegía "el primer principal por nombre", que podía ser de otra sucursal.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, mockSupabaseFrom, createChainMock, parseResponse, createGetRequest } from "./helpers"

vi.mock("@/lib/sucursal", async (orig) => ({
  ...(await orig<typeof import("@/lib/sucursal")>()),
  sucursalParaLectura: vi.fn(),
  getDepositoDeSucursal: vi.fn(),
}))

import { supabaseAdmin } from "@/lib/supabase"
import { sucursalParaLectura, getDepositoDeSucursal } from "@/lib/sucursal"
import { GET } from "@/app/api/depositos/route"

const ROWS = [
  { id: "dep-s2", nombre: "Depósito Sucursal 2", principal: true, activo: true, sucursales: { nombre: "Sucursal 2" } },
  { id: "dep-cc", nombre: "Principal", principal: true, activo: true, sucursales: { nombre: "Casa Central" } },
]

function mockRows() {
  const chain = createChainMock(ROWS)
  chain.then = (resolve: any) => resolve({ data: ROWS, error: null })
  mockSupabaseFrom({ depositos: chain })
}

const sugeridos = (body: any) => body.data.filter((d: any) => d.sugerido).map((d: any) => d.id)

describe("GET /api/depositos — sugerido", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRows()
  })

  it("viendo todas, sugiere el principal de la org (no el primero por nombre)", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    vi.mocked(sucursalParaLectura).mockResolvedValue({ verTodas: true, sucursalId: null } as any)
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: "dep-cc", error: null } as any)

    const { body } = await parseResponse(await GET(createGetRequest("http://localhost:3000/api/depositos")))
    expect(sugeridos(body)).toEqual(["dep-cc"])
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith("get_deposito_principal", { p_org_id: "org-1" })
  })

  it("con una sucursal elegida, sugiere el depósito de esa sucursal", async () => {
    mockAuthSuccess({ role: "VENDEDOR", sucursalId: "suc-2" })
    vi.mocked(sucursalParaLectura).mockResolvedValue({ verTodas: false, sucursalId: "suc-2" } as any)
    vi.mocked(getDepositoDeSucursal).mockResolvedValue("dep-s2")

    const { body } = await parseResponse(await GET(createGetRequest("http://localhost:3000/api/depositos")))
    expect(sugeridos(body)).toEqual(["dep-s2"])
    expect(supabaseAdmin.rpc).not.toHaveBeenCalledWith("get_deposito_principal", expect.anything())
  })

  it("si no puede resolverlo, no marca ninguno y la lista sale igual", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    vi.mocked(sucursalParaLectura).mockResolvedValue({ verTodas: true, sucursalId: null } as any)
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: null, error: { message: "boom" } } as any)

    const res = await GET(createGetRequest("http://localhost:3000/api/depositos"))
    const { status, body } = await parseResponse(res)
    expect(status).toBe(200)
    expect(body.data).toHaveLength(2)
    expect(sugeridos(body)).toEqual([])
  })
})
