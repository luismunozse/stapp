import { describe, it, expect, vi, beforeEach } from "vitest"
import { auth } from "@/lib/auth"
import { mockAuthSuccess, mockSupabaseFrom, createChainMock, createGetRequest, parseResponse } from "./helpers"
import { GET as listar } from "@/app/api/ventas/route"
import { GET as pendientes } from "@/app/api/ventas/pendientes/route"

function mockVendedor() {
  vi.mocked(auth).mockResolvedValue({
    user: { id: "vend-1", organizationId: "org-1", role: "VENDEDOR", email: "v@v.com" },
    expires: new Date(Date.now() + 86400000).toISOString(),
  } as any)
}

describe("GET /api/ventas — filtro de cobro", () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    ["pendiente", ["PENDIENTE", "PAGADO_PARCIAL"]],
    ["sin_cobrar", ["PENDIENTE"]],
    ["parcial", ["PAGADO_PARCIAL"]],
  ])("cobro=%s filtra completadas con esos estados de pago", async (cobro, estados) => {
    mockAuthSuccess({ role: "ADMIN" })
    const ventas = createChainMock([], null, 0)
    mockSupabaseFrom({ ventas })
    await listar(createGetRequest(`http://localhost/api/ventas?cobro=${cobro}`))
    expect(ventas.eq).toHaveBeenCalledWith("estado", "COMPLETADA")
    expect(ventas.in).toHaveBeenCalledWith("estado_pago", estados)
  })

  it("un valor desconocido no filtra", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    const ventas = createChainMock([], null, 0)
    mockSupabaseFrom({ ventas })
    await listar(createGetRequest("http://localhost/api/ventas?cobro=cualquiera"))
    expect(ventas.in).not.toHaveBeenCalled()
  })
})

describe("GET /api/ventas/pendientes", () => {
  beforeEach(() => vi.clearAllMocks())

  const filas = [
    { id: "a", total: 459100, monto_abonado: 0, devoluciones_venta: [] },
    { id: "b", total: 214700, monto_abonado: 100000, devoluciones_venta: [] },
    // Una devolución cubrió toda la deuda: no cuenta.
    { id: "c", total: 5000, monto_abonado: 0, devoluciones_venta: [{ monto_aplicado_deuda: "5000" }] },
  ]

  it("cuenta y suma el saldo real de las ventas pendientes", async () => {
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    const ventas = createChainMock(filas)
    mockSupabaseFrom({ ventas })
    const { status, body } = await parseResponse(await pendientes())
    expect(status).toBe(200)
    expect(body).toEqual({ cantidad: 2, saldo: 573800 })
    expect(ventas.eq).toHaveBeenCalledWith("organization_id", "org-1")
    expect(ventas.eq).toHaveBeenCalledWith("estado", "COMPLETADA")
  })

  it("un vendedor ve solo lo pendiente de sus ventas", async () => {
    mockVendedor()
    const ventas = createChainMock([])
    mockSupabaseFrom({ ventas, organizations: createChainMock({}) })
    await pendientes()
    expect(ventas.eq).toHaveBeenCalledWith("vendedor_id", "vend-1")
  })
})
