import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, mockSupabaseFrom, createChainMock, createGetRequest } from "./helpers"
import { GET } from "@/app/api/ventas/route"
import { supabaseAdmin } from "@/lib/supabase"

describe("GET /api/ventas — búsqueda por producto", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(supabaseAdmin.rpc).mockReset()
  })

  it("busca sin tildes con buscar_ventas_ids (mig. 442) y suma esos ids al filtro", async () => {
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    const ventas = createChainMock([], null, 0)
    const items = createChainMock([])
    mockSupabaseFrom({ ventas, items_venta: items, inventario: createChainMock([]) })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: ["v-7", "v-3"], error: null } as any)

    await GET(createGetRequest("http://localhost/api/ventas?search=M%C3%B3dulo%20a13"))

    expect(supabaseAdmin.rpc).toHaveBeenCalledWith("buscar_ventas_ids", {
      p_organization_id: "org-1",
      p_termino: "Módulo a13",
      p_limite: 300,
    })
    expect(vi.mocked(ventas.or).mock.calls[0][0]).toContain("id.in.(v-7,v-3)")
    // con la función no hace falta la búsqueda con ilike
    expect(items.ilike).not.toHaveBeenCalled()
  })

  it("sin la función (migración sin aplicar) cae en ilike por nombre o código del producto", async () => {
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: null, error: { message: "function does not exist" } } as any)
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    const ventas = createChainMock([], null, 0)
    const items = createChainMock([{ venta_id: "v-1" }, { venta_id: "v-2" }, { venta_id: "v-1" }])
    const inventario = createChainMock([{ id: "inv-9" }])
    mockSupabaseFrom({ ventas, items_venta: items, inventario })

    await GET(createGetRequest("http://localhost/api/ventas?search=microsd"))

    expect(items.ilike).toHaveBeenCalledWith("descripcion", "%microsd%")
    expect(items.eq).toHaveBeenCalledWith("ventas.organization_id", "org-1")
    expect(inventario.eq).toHaveBeenCalledWith("organization_id", "org-1")
    expect(inventario.ilike).toHaveBeenCalledWith("codigo", "%microsd%")
    const filtro = vi.mocked(ventas.or).mock.calls[0][0] as string
    expect(filtro).toContain("cliente_nombre.ilike.%microsd%")
    expect(filtro).toContain("id.in.(v-1,v-2)")
  })

  it("sin productos que coincidan no agrega el filtro por id", async () => {
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: [], error: null } as any)
    mockAuthSuccess({ role: "ADMIN" })
    const ventas = createChainMock([], null, 0)
    mockSupabaseFrom({ ventas, items_venta: createChainMock([]), inventario: createChainMock([]) })

    await GET(createGetRequest("http://localhost/api/ventas?search=nada"))

    expect(vi.mocked(ventas.or).mock.calls[0][0]).not.toContain("id.in.")
  })
})
