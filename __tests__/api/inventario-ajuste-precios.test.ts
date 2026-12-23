import { describe, it, expect, vi, beforeEach } from "vitest"
import { auth } from "@/lib/auth"
import { supabaseAdmin } from "@/lib/supabase"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createPostRequest, parseResponse } from "./helpers"
import { POST } from "@/app/api/inventario/ajuste-precios/route"

vi.mock("@/lib/currency/tipo-cambio.server", () => ({
  cargarConfigMoneda: vi.fn().mockResolvedValue({ config: { monedaLocal: "ARS" } }),
}))

function mockTecnico() {
  vi.mocked(auth).mockResolvedValue({
    user: { id: "tecnico-1", organizationId: "org-1", role: "TECNICO", email: "t@t.com" },
    expires: new Date(Date.now() + 86400000).toISOString(),
  } as any)
}

describe("POST /api/inventario/ajuste-precios", () => {
  beforeEach(() => vi.clearAllMocks())

  it("recalcula con los precios guardados, redondea y aplica con historial", async () => {
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    const chain = createChainMock([
      { id: "a", precio_venta: 71000, moneda: null },
      { id: "b", precio_venta: 47, moneda: "USD" },
      { id: "c", precio_venta: 0, moneda: null },
    ])
    mockSupabaseFrom({ inventario: chain })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { updated: 2, skipped: 0, notFound: [] }, error: null } as any)

    const { status, body } = await parseResponse(
      await POST(createPostRequest({ ids: ["a", "b", "c"], campo: "precioVenta", porcentaje: 7, redondeo: 1000 }))
    )
    expect(status).toBe(200)
    expect(body).toEqual({ actualizados: 2, sinCambios: 1 })
    expect(chain.eq).toHaveBeenCalledWith("organization_id", "org-1")
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith("apply_precios_batch", {
      p_organization_id: "org-1",
      p_user_id: expect.anything(),
      p_motivo: "Ajuste masivo de venta +7%, redondeado a 1.000",
      // 71000 * 1.07 = 75970 -> 76000; la divisa no se redondea a mil: 50.29. El de $0 no cambia.
      p_updates: [
        { id: "a", precio_venta_nuevo: 76000 },
        { id: "b", precio_venta_nuevo: 50.29 },
      ],
    })
  })

  it("no guarda en $0 un precio chico al redondear a miles", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    mockSupabaseFrom({ inventario: createChainMock([{ id: "a", precio_venta: 300, moneda: null }]) })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { updated: 1 }, error: null } as any)

    await POST(createPostRequest({ ids: ["a"], campo: "precioVenta", porcentaje: 10, redondeo: 1000 }))
    expect(vi.mocked(supabaseAdmin.rpc).mock.calls[0][1]).toMatchObject({
      p_updates: [{ id: "a", precio_venta_nuevo: 330 }],
    })
  })

  it("ajusta el costo cuando se pide", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    mockSupabaseFrom({ inventario: createChainMock([{ id: "a", precio_compra: 100, moneda: null }]) })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { updated: 1 }, error: null } as any)

    await POST(createPostRequest({ ids: ["a"], campo: "precioCompra", porcentaje: 10, redondeo: 0 }))
    expect(vi.mocked(supabaseAdmin.rpc).mock.calls[0][1]).toMatchObject({
      p_updates: [{ id: "a", precio_compra_nuevo: 110 }],
    })
  })

  it("rechaza porcentaje 0 o redondeo inválido", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    mockSupabaseFrom({ inventario: createChainMock([]) })
    expect((await POST(createPostRequest({ ids: ["a"], campo: "precioVenta", porcentaje: 0, redondeo: 0 }))).status).toBe(400)
    expect((await POST(createPostRequest({ ids: ["a"], campo: "precioVenta", porcentaje: 5, redondeo: 7 }))).status).toBe(400)
  })

  it("un técnico no puede ajustar", async () => {
    mockTecnico()
    mockSupabaseFrom({ inventario: createChainMock([]) })
    const res = await POST(createPostRequest({ ids: ["a"], campo: "precioVenta", porcentaje: 5, redondeo: 0 }))
    expect(res.status).toBe(403)
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled()
  })
})
