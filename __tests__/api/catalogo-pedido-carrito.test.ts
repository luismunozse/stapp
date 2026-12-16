// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, createGetRequest, parseResponse } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"
import { cargarPedidoParaVenta } from "@/lib/catalogo/pedido-para-venta"
import { GET } from "@/app/api/catalogo/pedidos/[id]/carrito/route"

const params = (id: string) => ({ params: Promise.resolve({ id }) })

const cot = (over: Record<string, unknown> = {}) => ({
  id: "cot-1",
  numero_cotizacion: "COT-0063",
  estado: "ENVIADA",
  origen: "CATALOGO_PUBLICO",
  venta_id: null,
  cliente_id: "cl1",
  deleted_at: null,
  reemplazada_por: null,
  clientes: { id: "cl1", nombre: "Ana", telefono: "3511234567" },
  items_cotizacion: [
    { id: "i1", descripcion: "Funda roja", cantidad: 2, precio_unitario: "750", inventario_id: "inv1" },
    { id: "i2", descripcion: "Envío", cantidad: 1, precio_unitario: "500", inventario_id: null },
  ],
  ...over,
})

function tablas(cotizacion: unknown, extra: Record<string, unknown> = {}) {
  vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
    if (table === "cotizaciones") return createChainMock(cotizacion) as any
    if (table in extra) return createChainMock(extra[table]) as any
    return createChainMock(null) as any
  })
}

describe("cargarPedidoParaVenta", () => {
  beforeEach(() => vi.clearAllMocks())

  it("acepta un pedido del catálogo enviado o aceptado", async () => {
    tablas(cot())
    const r = await cargarPedidoParaVenta("org-1", "cot-1")
    expect(r).toMatchObject({ ok: true, pedido: { numero: "COT-0063", estado: "ENVIADA", cliente: { nombre: "Ana" } } })
  })

  it("rechaza lo que no es un pedido vigente del catálogo", async () => {
    tablas(cot({ origen: null }))
    expect(await cargarPedidoParaVenta("org-1", "cot-1")).toMatchObject({ ok: false, status: 404 })
    tablas(cot({ estado: "RECHAZADA" }))
    expect(await cargarPedidoParaVenta("org-1", "cot-1")).toMatchObject({ ok: false, status: 400 })
    tablas(cot({ reemplazada_por: "cot-2" }))
    expect(await cargarPedidoParaVenta("org-1", "cot-1")).toMatchObject({ ok: false, status: 400 })
    tablas(null)
    expect(await cargarPedidoParaVenta("org-1", "cot-1")).toMatchObject({ ok: false, status: 404 })
  })

  it("con una venta vigente no se cobra de nuevo; con la venta anulada sí", async () => {
    tablas(cot({ venta_id: "v1", estado: "ACEPTADA" }), { ventas: { numero_venta: 12, estado: "COMPLETADA" } })
    expect(await cargarPedidoParaVenta("org-1", "cot-1")).toMatchObject({ ok: false, status: 409 })
    tablas(cot({ venta_id: "v1", estado: "ACEPTADA" }), { ventas: { numero_venta: 12, estado: "ANULADA" } })
    expect(await cargarPedidoParaVenta("org-1", "cot-1")).toMatchObject({ ok: true })
  })
})

describe("GET /api/catalogo/pedidos/[id]/carrito", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
  })

  it("arma las líneas al precio del pedido, con el stock libre más la reserva propia", async () => {
    tablas(cot(), {
      inventario: [
        { id: "inv1", codigo: "FUN1", nombre: "Funda", stock: 5, stock_reservado: 3, precio_venta: "900", trackea_series: false, dias_garantia_default: 30, moneda: null, deleted_at: null },
      ],
    })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: [{ inventario_id: "inv1", cantidad: 2 }], error: null } as any)

    const { status, body } = await parseResponse(await GET(createGetRequest(), params("cot-1")))

    expect(status).toBe(200)
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith("reserva_cotizacion_pendiente", { p_cotizacion_id: "cot-1" })
    expect(body.pedido).toEqual({ id: "cot-1", numero: "COT-0063", estado: "ENVIADA" })
    expect(body.cliente).toMatchObject({ id: "cl1", nombre: "Ana" })
    expect(body.lineas[0]).toMatchObject({
      inventarioId: "inv1",
      codigo: "FUN1",
      nombre: "Funda roja",
      cantidad: 2,
      precioUnitario: 750,
      stockDisponible: 4, // 5 - 3 reservadas + 2 de este pedido
      diasGarantiaDefault: 30,
      moneda: null,
    })
    expect(body.lineas[1]).toMatchObject({ inventarioId: null, nombre: "Envío", precioUnitario: 500 })
  })

  it("solo ADMIN", async () => {
    mockAuthSuccess({ role: "VENDEDOR", organizationId: "org-1" })
    const { status } = await parseResponse(await GET(createGetRequest(), params("cot-1")))
    expect(status).toBe(403)
  })

  it("pedido que no se puede cobrar: devuelve el motivo", async () => {
    tablas(cot({ estado: "RECHAZADA" }))
    const { status, body } = await parseResponse(await GET(createGetRequest(), params("cot-1")))
    expect(status).toBe(400)
    expect(body.error).toMatch(/cancelado/)
  })
})
