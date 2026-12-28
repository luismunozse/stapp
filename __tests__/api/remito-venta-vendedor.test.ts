/**
 * El remito de una venta lo genera y lo abre quien puede vender, no solo el
 * ADMIN: el que vende fiado lo entrega en el mostrador. Quien no es ADMIN solo
 * toca sus propias ventas (vendedor_id), igual que el comprobante de la venta.
 * Los remitos de órdenes siguen siendo solo de ADMIN.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  mockAuthSuccess,
  mockSupabaseFrom,
  createChainMock,
  createGetRequest,
  createPostRequest,
  parseResponse,
} from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

vi.mock("@/lib/counters", () => ({
  getNextInvoiceNumber: vi.fn().mockResolvedValue("0001-00000099"),
}))
const generateFacturaPDF = vi.fn().mockResolvedValue(Buffer.from("fake-pdf"))
vi.mock("@/lib/pdf", () => ({
  generateFacturaPDF: (...args: any[]) => generateFacturaPDF(...args),
}))

import { POST as generarPost } from "@/app/api/facturacion/generar/route"
import { GET as pdfGet } from "@/app/api/facturacion/[id]/pdf/route"

function venta(over: Partial<any> = {}) {
  return {
    id: "v1",
    estado: "COMPLETADA",
    numero_venta: 7,
    subtotal: 1500,
    iva_neto: null,
    iva_monto: null,
    monto_abonado: 0,
    estado_pago: "PENDIENTE",
    organization_id: "org-1",
    vendedor_id: "vend-1",
    cliente_nombre: "Ana",
    total: 1500,
    items_venta: [{ inventario_id: "inv1", descripcion: "Pantalla", cantidad: 1, precio_unitario: 1500, subtotal: 1500 }],
    facturas: [],
    ...over,
  }
}

function stubGenerar(v: any) {
  vi.mocked(supabaseAdmin.rpc).mockImplementation(((fn: string) =>
    Promise.resolve(fn === "crear_factura_venta_atomica" ? { data: { id: "f-new" }, error: null } : { data: null, error: null })) as any)
  vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
    if (table === "ventas") return createChainMock(v) as any
    if (table === "items_factura") return createChainMock([]) as any
    if (table === "organizations") return createChainMock({ tecnicos_operan_pos: false }) as any
    return createChainMock(null, { message: `No mock for table: ${table}` }) as any
  })
}

const ORG = {
  nombre: "Taller", nombre_mostrar: "Taller", telefono: null, direccion: null, logo_url: null, moneda: "ARS",
  zona_horaria: "America/Argentina/Buenos_Aires", cuit: null, condicion_iva: null, domicilio_fiscal: null,
  cbu_alias: null, medios_pago_texto: null, plazo_pago_dias: null, ingresos_brutos: null, inicio_actividades: null,
}

function facturaVenta(vendedorId: string) {
  return {
    id: "f2", orden_id: null, venta_id: "v1", numero_factura: "0001-00000002", fecha: "2026-12-01T00:00:00.000Z",
    estado_pago: "PENDIENTE", subtotal: "1500", iva: "0", total: "1500", monto_abonado: "0",
    ventas: {
      id: "v1", numero_venta: 7, cliente_nombre: "Ana", descuento: "0", redondeo_monto: "0", organization_id: "org-1",
      sucursal_id: null, vendedor_id: vendedorId, created_at: "2026-12-01T00:00:00.000Z", organizations: ORG,
    },
  }
}

describe("POST /api/facturacion/generar — remito de venta para quien vende", () => {
  beforeEach(() => vi.clearAllMocks())

  it("un VENDEDOR genera el remito de su propia venta", async () => {
    mockAuthSuccess({ role: "VENDEDOR", userId: "vend-1" })
    stubGenerar(venta())

    const { status, body } = await parseResponse(await generarPost(createPostRequest({ ventaId: "v1" })))

    expect(status).toBe(201)
    expect(body.id).toBe("f-new")
  })

  it("un VENDEDOR no genera el remito de la venta de otro (404, como si no existiera)", async () => {
    mockAuthSuccess({ role: "VENDEDOR", userId: "vend-2" })
    stubGenerar(venta())

    const { status } = await parseResponse(await generarPost(createPostRequest({ ventaId: "v1" })))

    expect(status).toBe(404)
    expect(supabaseAdmin.rpc).not.toHaveBeenCalledWith("crear_factura_venta_atomica", expect.anything())
  })

  it("un ADMIN genera el remito de la venta de cualquier vendedor", async () => {
    mockAuthSuccess({ role: "ADMIN", userId: "admin-1" })
    stubGenerar(venta())

    const { status } = await parseResponse(await generarPost(createPostRequest({ ventaId: "v1" })))

    expect(status).toBe(201)
  })

  it("el remito de una orden sigue siendo solo de ADMIN", async () => {
    mockAuthSuccess({ role: "VENDEDOR", userId: "vend-1" })
    stubGenerar(venta())

    const { status, body } = await parseResponse(await generarPost(createPostRequest({ ordenId: "o1" })))

    expect(status).toBe(403)
    expect(body.error).toMatch(/órdenes/)
  })

  it("un TECNICO sin acceso al punto de venta no genera remitos", async () => {
    mockAuthSuccess({ role: "TECNICO", userId: "tec-1" })
    stubGenerar(venta({ vendedor_id: "tec-1" }))

    const { status } = await parseResponse(await generarPost(createPostRequest({ ventaId: "v1" })))

    expect(status).toBe(403)
  })
})

describe("GET /api/facturacion/[id]/pdf — remito de venta para quien vende", () => {
  beforeEach(() => vi.clearAllMocks())

  it("un VENDEDOR abre el remito de su venta", async () => {
    mockAuthSuccess({ role: "VENDEDOR", userId: "vend-1" })
    mockSupabaseFrom({ facturas: createChainMock(facturaVenta("vend-1")), items_factura: createChainMock([]) })

    const res = await pdfGet(createGetRequest(), { params: Promise.resolve({ id: "f2" }) })

    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Type")).toBe("application/pdf")
  })

  it("un VENDEDOR no abre el remito de la venta de otro", async () => {
    mockAuthSuccess({ role: "VENDEDOR", userId: "vend-2" })
    mockSupabaseFrom({ facturas: createChainMock(facturaVenta("vend-1")), items_factura: createChainMock([]) })

    const res = await pdfGet(createGetRequest(), { params: Promise.resolve({ id: "f2" }) })

    expect(res.status).toBe(404)
    expect(generateFacturaPDF).not.toHaveBeenCalled()
  })

  it("un VENDEDOR no abre el remito de una orden", async () => {
    mockAuthSuccess({ role: "VENDEDOR", userId: "vend-1" })
    mockSupabaseFrom({ facturas: createChainMock({ id: "f1", orden_id: "orden-1", venta_id: null }) })

    const res = await pdfGet(createGetRequest(), { params: Promise.resolve({ id: "f1" }) })

    expect(res.status).toBe(403)
    expect(generateFacturaPDF).not.toHaveBeenCalled()
  })
})
