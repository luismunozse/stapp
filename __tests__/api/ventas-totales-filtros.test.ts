import { describe, it, expect, vi, beforeEach } from "vitest"
import { auth } from "@/lib/auth"
import { supabaseAdmin } from "@/lib/supabase"
import { mockAuthSuccess, mockSupabaseFrom, createChainMock, createGetRequest, parseResponse } from "./helpers"
import { GET as listar } from "@/app/api/ventas/route"
import { GET as totales } from "@/app/api/ventas/totales/route"
import { GET as vendedores } from "@/app/api/ventas/vendedores/route"

function mockVendedor() {
  vi.mocked(auth).mockResolvedValue({
    user: { id: "vend-1", organizationId: "org-1", role: "VENDEDOR", email: "v@v.com" },
    expires: new Date(Date.now() + 86400000).toISOString(),
  } as any)
}

describe("GET /api/ventas — método de pago y vendedor", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(supabaseAdmin.rpc).mockReset()
  })

  it("el admin filtra por método de pago y por vendedor", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    const ventas = createChainMock([], null, 0)
    mockSupabaseFrom({ ventas })
    await listar(createGetRequest("http://localhost/api/ventas?metodoPago=TRANSFERENCIA&vendedorId=u-9"))
    expect(ventas.eq).toHaveBeenCalledWith("metodo_pago", "TRANSFERENCIA")
    expect(ventas.eq).toHaveBeenCalledWith("vendedor_id", "u-9")
  })

  it("un método desconocido no filtra", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    const ventas = createChainMock([], null, 0)
    mockSupabaseFrom({ ventas })
    await listar(createGetRequest("http://localhost/api/ventas?metodoPago=BITCOIN"))
    expect(ventas.eq).not.toHaveBeenCalledWith("metodo_pago", expect.anything())
  })

  it("un vendedor no puede ver las ventas de otro pidiendo vendedorId", async () => {
    mockVendedor()
    const ventas = createChainMock([], null, 0)
    mockSupabaseFrom({ ventas, organizations: createChainMock({}) })
    await listar(createGetRequest("http://localhost/api/ventas?vendedorId=otro"))
    expect(ventas.eq).toHaveBeenCalledWith("vendedor_id", "vend-1")
    expect(ventas.eq).not.toHaveBeenCalledWith("vendedor_id", "otro")
  })
})

describe("GET /api/ventas/totales", () => {
  beforeEach(() => vi.clearAllMocks())

  it("suma lo filtrado: completadas, cobrado, pendiente y cuenta las anuladas aparte", async () => {
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    const ventas = createChainMock([
      { id: "a", total: 1000, monto_abonado: 1000, estado: "COMPLETADA", devoluciones_venta: [] },
      { id: "b", total: 500, monto_abonado: 200, estado: "COMPLETADA", devoluciones_venta: [] },
      { id: "c", total: 300, monto_abonado: 300, estado: "ANULADA", devoluciones_venta: [] },
    ])
    mockSupabaseFrom({ ventas })
    const { status, body } = await parseResponse(
      await totales(createGetRequest("http://localhost/api/ventas/totales?metodoPago=EFECTIVO"))
    )
    expect(status).toBe(200)
    expect(body).toEqual({ cantidad: 2, total: 1500, cobrado: 1200, pendiente: 300, anuladas: 1 })
    expect(ventas.eq).toHaveBeenCalledWith("organization_id", "org-1")
    expect(ventas.eq).toHaveBeenCalledWith("metodo_pago", "EFECTIVO")
  })

  it("un vendedor suma solo sus ventas", async () => {
    mockVendedor()
    const ventas = createChainMock([])
    mockSupabaseFrom({ ventas, organizations: createChainMock({}) })
    await totales(createGetRequest("http://localhost/api/ventas/totales?estado=COMPLETADA"))
    expect(ventas.eq).toHaveBeenCalledWith("vendedor_id", "vend-1")
  })
})

describe("GET /api/ventas/vendedores", () => {
  beforeEach(() => vi.clearAllMocks())

  it("el admin recibe quienes pueden vender en la organización", async () => {
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    const users = createChainMock([{ id: "u1", nombre: "Mostrador", rol: "VENDEDOR" }])
    mockSupabaseFrom({ users })
    const { body } = await parseResponse(await vendedores())
    expect(body).toEqual({ vendedores: [{ id: "u1", nombre: "Mostrador" }] })
    expect(users.eq).toHaveBeenCalledWith("organization_id", "org-1")
  })

  it("un vendedor recibe la lista vacía", async () => {
    mockVendedor()
    const users = createChainMock([{ id: "u1", nombre: "Otro" }])
    mockSupabaseFrom({ users, organizations: createChainMock({}) })
    const { body } = await parseResponse(await vendedores())
    expect(body).toEqual({ vendedores: [] })
  })
})
