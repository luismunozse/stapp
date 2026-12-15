import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, mockSupabaseFrom, createChainMock, createGetRequest } from "./helpers"
import { GET } from "@/app/api/ventas/route"

describe("GET /api/ventas — búsqueda por producto", () => {
  beforeEach(() => vi.clearAllMocks())

  it("suma al filtro las ventas que tienen un producto con ese nombre o código", async () => {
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
    mockAuthSuccess({ role: "ADMIN" })
    const ventas = createChainMock([], null, 0)
    mockSupabaseFrom({ ventas, items_venta: createChainMock([]), inventario: createChainMock([]) })

    await GET(createGetRequest("http://localhost/api/ventas?search=nada"))

    expect(vi.mocked(ventas.or).mock.calls[0][0]).not.toContain("id.in.")
  })
})
