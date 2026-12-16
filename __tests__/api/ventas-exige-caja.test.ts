// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, mockSupabaseFrom, createChainMock, createPostRequest, parseResponse } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

vi.mock("@/lib/recargos", async (orig) => {
  const actual = (await orig()) as any
  return { ...actual, getRecargosMetodo: vi.fn().mockResolvedValue({}) }
})
vi.mock("@/lib/audit", () => ({ createAuditLogger: () => ({ create: vi.fn() }) }))
vi.mock("@/lib/webhooks/dispatcher", () => ({ emitWebhookEvent: vi.fn().mockResolvedValue(undefined) }))

import { POST } from "@/app/api/ventas/route"

/**
 * Migración 450: con organizations.pos_exige_caja_abierta prendido, POST /api/ventas
 * no registra la venta si no hay una sesión de caja ABIERTA en la sucursal de la venta.
 */
const body = {
  clienteNombre: "Mostrador",
  items: [
    {
      descripcion: "Cable",
      cantidad: 1,
      precioUnitario: 1000,
      diasGarantia: 0,
      descuento: 0,
      tipoDescuento: "MONTO",
      porcentajeDescuento: 0,
    },
  ],
  descuento: 0,
  tipoDescuento: "MONTO",
  porcentajeDescuento: 0,
  metodoPago: "EFECTIVO",
  pagos: [{ metodo: "EFECTIVO", monto: 1000 }],
}

function depositosChain() {
  const c: any = {}
  for (const m of ["select", "eq", "is"]) c[m] = vi.fn().mockReturnValue(c)
  c.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
  return c
}

function montar(org: Record<string, unknown>, sesiones: ReturnType<typeof createChainMock>, ventas = createChainMock(null)) {
  mockSupabaseFrom({
    inventario: createChainMock([]),
    organizations: createChainMock({ iva_regimen: "EXENTO", ...org }),
    sucursales: createChainMock({ id: "suc-principal" }),
    depositos: depositosChain(),
    ventas,
    sesiones_caja: sesiones,
  })
}

const vender = async (extra: Record<string, unknown> = {}) =>
  parseResponse(await POST(createPostRequest({ ...body, ...extra }, "http://localhost/api/ventas")))

describe("POST /api/ventas — exigir caja abierta (450)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "VENDEDOR", sucursalId: "suc-1" } as any)
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({
      data: { ventaId: "v1", numeroVenta: 1, garantias: [], items: ["i1"] },
      error: null,
    } as any)
  })

  it("con el interruptor prendido y sin caja abierta, rechaza con 409 CAJA_CERRADA y no crea la venta", async () => {
    const sesiones = createChainMock([])
    montar({ pos_exige_caja_abierta: true }, sesiones)
    const { status, body: res } = await vender()
    expect(status).toBe(409)
    expect(res.code).toBe("CAJA_CERRADA")
    expect(res.error).toMatch(/caja está cerrada/i)
    expect(supabaseAdmin.rpc).not.toHaveBeenCalledWith("crear_venta_atomica", expect.anything())
    // Mira la sucursal de la venta, que es la que la arquea.
    expect(sesiones.eq).toHaveBeenCalledWith("estado", "ABIERTA")
    expect(sesiones.eq).toHaveBeenCalledWith("sucursal_id", "suc-1")
  })

  it("con el interruptor prendido y caja abierta en la sucursal, vende", async () => {
    montar({ pos_exige_caja_abierta: true }, createChainMock([{ id: "ses-1" }]))
    await vender()
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith("crear_venta_atomica", expect.anything())
  })

  it("si no se puede consultar la caja, no vende (503)", async () => {
    montar({ pos_exige_caja_abierta: true }, createChainMock(null, { message: "timeout" }))
    const { status } = await vender()
    expect(status).toBe(503)
    expect(supabaseAdmin.rpc).not.toHaveBeenCalledWith("crear_venta_atomica", expect.anything())
  })

  it.each([
    ["apagado", { pos_exige_caja_abierta: false }],
    ["sin la columna (450 sin correr)", {}],
  ])("con el interruptor %s vende aunque no haya caja, sin consultarla", async (_n, org) => {
    const sesiones = createChainMock([])
    montar(org, sesiones)
    await vender()
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith("crear_venta_atomica", expect.anything())
    expect(sesiones.select).not.toHaveBeenCalled()
  })

  it("un reintento de una venta que ya entró devuelve esa venta aunque la caja se haya cerrado", async () => {
    const ventas = createChainMock({ id: "v-vieja", numero_venta: 7, total: 1000, venta_items: [] })
    montar({ pos_exige_caja_abierta: true }, createChainMock([]), ventas)
    const { status } = await vender({ idempotencyKey: "11111111-1111-4111-8111-111111111111" })
    expect(status).not.toBe(409)
    expect(supabaseAdmin.rpc).not.toHaveBeenCalledWith("crear_venta_atomica", expect.anything())
  })
})
