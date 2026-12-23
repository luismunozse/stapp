// @vitest-environment node
/**
 * Cobrar en el POS un pedido del catálogo: POST /api/ventas con cotizacionId
 * vende por convertir_cotizacion_venta_atomica (que suelta la reserva del pedido
 * en la misma transacción) y deja el pedido aceptado.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, mockSupabaseFrom, createChainMock, createPostRequest, parseResponse } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

const { pedidoMock } = vi.hoisted(() => ({ pedidoMock: vi.fn() }))

vi.mock("@/lib/catalogo/pedido-para-venta", () => ({ cargarPedidoParaVenta: pedidoMock }))
vi.mock("@/lib/recargos", async (orig) => ({
  ...((await orig()) as any),
  getRecargosMetodo: vi.fn().mockResolvedValue({}),
}))
vi.mock("@/lib/audit", () => ({ createAuditLogger: () => ({ create: vi.fn() }) }))
vi.mock("@/lib/webhooks/dispatcher", () => ({ emitWebhookEvent: vi.fn().mockResolvedValue(undefined) }))

import { POST } from "@/app/api/ventas/route"

const pedido = (estado: "ENVIADA" | "ACEPTADA") => ({
  ok: true,
  pedido: { id: "cot-1", numero: "COT-0063", estado, clienteId: "c1", cliente: null, items: [] },
})

const body = {
  clienteId: "c1",
  clienteNombre: "Ana",
  items: [{ inventarioId: "inv1", descripcion: "Funda", cantidad: 1, precioUnitario: 1500 }],
  metodoPago: "EFECTIVO",
  cotizacionId: "cot-1",
}

function preparar(ventaPrevia: unknown = null) {
  const ventas = createChainMock({ id: "v1", numero_venta: 35, total: 1500 })
  // maybeSingle solo lo usa la búsqueda por idempotencyKey.
  ventas.maybeSingle.mockResolvedValue({ data: ventaPrevia, error: null })
  const depositosChain: any = {}
  for (const m of ["select", "eq", "is"]) depositosChain[m] = vi.fn().mockReturnValue(depositosChain)
  depositosChain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
  const cotizaciones = createChainMock(null)
  mockSupabaseFrom({
    inventario: createChainMock([]),
    organizations: createChainMock({ iva_regimen: "EXENTO" }),
    sucursales: createChainMock({ id: "suc-principal" }),
    depositos: depositosChain,
    ventas,
    clientes: createChainMock({ id: "c1" }),
    cotizaciones,
  })
  return { cotizaciones, ventas }
}

describe("POST /api/ventas con un pedido del catálogo", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({
      data: { ventaId: "v1", numeroVenta: 35, garantias: [], items: ["i1"] },
      error: null,
    } as any)
  })

  it("vende por el RPC de conversión con el id del pedido y lo deja aceptado", async () => {
    pedidoMock.mockResolvedValue(pedido("ENVIADA"))
    const { cotizaciones } = preparar()

    const { status } = await parseResponse(await POST(createPostRequest(body)))

    expect(status).toBe(201)
    expect(pedidoMock).toHaveBeenCalledWith("org-1", "cot-1")
    const [fn, params] = vi.mocked(supabaseAdmin.rpc).mock.calls.find(([f]) => String(f).includes("venta"))!
    expect(fn).toBe("convertir_cotizacion_venta_atomica")
    expect(params).toMatchObject({ p_cotizacion_id: "cot-1", p_org_id: "org-1", p_total: 1500 })
    expect(cotizaciones.update).toHaveBeenCalledWith(expect.objectContaining({ estado: "ACEPTADA" }))
    expect(cotizaciones.eq).toHaveBeenCalledWith("estado", "ENVIADA")
  })

  it("un pedido ya confirmado no se vuelve a actualizar", async () => {
    pedidoMock.mockResolvedValue(pedido("ACEPTADA"))
    const { cotizaciones } = preparar()
    const { status } = await parseResponse(await POST(createPostRequest(body)))
    expect(status).toBe(201)
    expect(cotizaciones.update).not.toHaveBeenCalled()
  })

  it("sin pedido sigue usando crear_venta_atomica", async () => {
    preparar()
    const { cotizacionId: _omit, ...sinPedido } = body
    await POST(createPostRequest(sinPedido))
    expect(pedidoMock).not.toHaveBeenCalled()
    expect(vi.mocked(supabaseAdmin.rpc).mock.calls.map(([f]) => f)).toContain("crear_venta_atomica")
    expect(vi.mocked(supabaseAdmin.rpc).mock.calls.map(([f]) => f)).not.toContain("convertir_cotizacion_venta_atomica")
  })

  it("solo un ADMIN cobra pedidos", async () => {
    mockAuthSuccess({ role: "VENDEDOR", organizationId: "org-1" })
    preparar()
    const { status } = await parseResponse(await POST(createPostRequest(body)))
    expect(status).toBe(403)
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled()
  })

  it("si el pedido no se puede cobrar, devuelve el motivo y no vende", async () => {
    pedidoMock.mockResolvedValue({ ok: false, status: 409, error: "Este pedido ya se cobró en la venta #12" })
    preparar()
    const { status, body: res } = await parseResponse(await POST(createPostRequest(body)))
    expect(status).toBe(409)
    expect(res.error).toMatch(/venta #12/)
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled()
  })

  it("el reintento de una venta ya registrada devuelve esa venta, no el error de pedido cobrado", async () => {
    pedidoMock.mockResolvedValue({ ok: false, status: 409, error: "Este pedido ya se cobró en la venta #35" })
    const { ventas } = preparar({ id: "v1", numero_venta: 35, total: 1500 })
    const { status, body: res } = await parseResponse(await POST(createPostRequest({ ...body, idempotencyKey: "k-1" })))
    expect(status).toBe(201)
    expect(res).toMatchObject({ id: "v1", numeroVenta: 35 })
    expect(ventas.eq).toHaveBeenCalledWith("idempotency_key", "k-1")
    expect(supabaseAdmin.rpc).not.toHaveBeenCalledWith("convertir_cotizacion_venta_atomica", expect.anything())
  })

  it("con una clave que no tiene venta, el pedido ya cobrado se sigue rechazando", async () => {
    pedidoMock.mockResolvedValue({ ok: false, status: 409, error: "Este pedido ya se cobró en la venta #12" })
    preparar()
    const { status } = await parseResponse(await POST(createPostRequest({ ...body, idempotencyKey: "k-2" })))
    expect(status).toBe(409)
  })

  it("si el RPC dice que ya se convirtió (P0020), responde 409", async () => {
    pedidoMock.mockResolvedValue(pedido("ACEPTADA"))
    preparar()
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: null, error: { code: "P0020", message: "COTIZACION_YA_CONVERTIDA: v9" } } as any)
    const { status } = await parseResponse(await POST(createPostRequest(body)))
    expect(status).toBe(409)
  })
})
