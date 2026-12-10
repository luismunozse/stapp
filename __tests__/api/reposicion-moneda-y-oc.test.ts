import { describe, it, expect, vi, beforeEach } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"
import { cargarConfigMoneda, resolverTipoCambio } from "@/lib/currency/tipo-cambio.server"
import { resolverConfigMoneda } from "@/lib/currency/config-moneda"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createGetRequest, createPostRequest, parseResponse } from "./helpers"

// Auditoría 2026-12-09, 3.15 y sección 4 de inventario:
//  - la reposición sumaba el costo de un artículo en USD como si fueran pesos y
//    lo mandaba así a la orden de compra;
//  - un VENDEDOR con acceso a inventario generaba OC por este camino aunque no
//    puede crearlas por el formulario (POST /api/ordenes-compra es de ADMIN).

vi.mock("@/lib/currency/tipo-cambio.server", () => ({
  cargarConfigMoneda: vi.fn(),
  resolverTipoCambio: vi.fn(),
}))

import { GET } from "@/app/api/inventario/reposicion/route"
import { POST as generarOC } from "@/app/api/inventario/reposicion/generar-oc/route"

const configUsd = {
  config: {
    ...resolverConfigMoneda({ multimoneda_habilitada: true, moneda_extranjera: "USD" } as any, "AR"),
    habilitada: true,
    redondeoConversion: 0,
  },
  fila: null,
}
const tcOk = { disponible: true, valor: 1200, fuente: "MANUAL", estado: "manual" } as any
const tcNo = { disponible: false, motivo: "sin_cotizacion" } as any

const fila = (over: Record<string, unknown>) => ({
  inventario_id: "inv-local",
  codigo: "A",
  nombre: "Tornillo",
  categoria: "X",
  tipo_dispositivo: "CELULAR",
  proveedor_id: "prov-1",
  proveedor_nombre: "Proveedor 1",
  lead_time_dias: 3,
  stock_actual: 0,
  stock_minimo: 2,
  punto_reorden: null,
  stock_maximo: null,
  umbral_aplicado: 2,
  demanda_30d: 0,
  demanda_diaria_avg: "0",
  dias_stock_restante: null,
  cantidad_sugerida: 4,
  precio_compra: "500",
  costo_estimado: "2000",
  prioridad: "CRITICA",
  ...over,
})

const local = fila({})
const usd = fila({ inventario_id: "inv-usd", codigo: "B", nombre: "Pantalla", cantidad_sugerida: 3, precio_compra: "10", costo_estimado: "30" })

function wire(filas: unknown[], monedas: Array<{ id: string; moneda: string | null }>, vendedoresHabilitados = true) {
  vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: filas, error: null } as any)
  const inventario = createChainMock(monedas)
  mockSupabaseFrom({
    inventario,
    organizations: createChainMock({ vendedores_administran_inventario: vendedoresHabilitados }),
  })
  return { inventario }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(cargarConfigMoneda).mockResolvedValue(configUsd as any)
  vi.mocked(resolverTipoCambio).mockResolvedValue(tcOk)
  mockAuthSuccess({ role: "ADMIN" })
})

describe("GET /api/inventario/reposicion — costos en divisa", () => {
  it("pasa a moneda local el costo de un artículo en USD: 3 x USD 10 a 1200 = 36000, no 30", async () => {
    wire([local, usd], [
      { id: "inv-local", moneda: null },
      { id: "inv-usd", moneda: "USD" },
    ])

    const { status, body } = await parseResponse(await GET(createGetRequest("http://localhost:3000/api/inventario/reposicion")))

    expect(status).toBe(200)
    const items = body.proveedores[0].items
    const pantalla = items.find((i: any) => i.inventarioId === "inv-usd")
    expect(pantalla.precioCompra).toBe(12000)
    expect(pantalla.costoEstimado).toBe(36000)
    expect(pantalla.moneda).toBe("USD")
    expect(pantalla.precioCompraOrigen).toBe(10)
    expect(pantalla.sinCotizacion).toBe(false)

    // El artículo en moneda local no se toca.
    const tornillo = items.find((i: any) => i.inventarioId === "inv-local")
    expect(tornillo.precioCompra).toBe(500)
    expect(tornillo.costoEstimado).toBe(2000)
    expect(tornillo.moneda).toBeNull()

    expect(body.proveedores[0].subtotal).toBe(38000)
    expect(body.totales.costoTotal).toBe(38000)
    expect(body.totales.convertidos).toBe(1)
    expect(body.totales.sinCotizacion).toBe(0)
  })

  it("sin cotización el artículo en divisa va con costo 0 y avisado, nunca como pesos", async () => {
    vi.mocked(resolverTipoCambio).mockResolvedValue(tcNo)
    wire([local, usd], [
      { id: "inv-local", moneda: null },
      { id: "inv-usd", moneda: "USD" },
    ])

    const { body } = await parseResponse(await GET(createGetRequest("http://localhost:3000/api/inventario/reposicion")))

    const pantalla = body.proveedores[0].items.find((i: any) => i.inventarioId === "inv-usd")
    expect(pantalla.precioCompra).toBe(0)
    expect(pantalla.costoEstimado).toBe(0)
    expect(pantalla.sinCotizacion).toBe(true)
    expect(body.totales.costoTotal).toBe(2000)
    expect(body.totales.sinCotizacion).toBe(1)
    expect(body.totales.convertidos).toBe(0)
  })

  it("con todo en moneda local no pide la cotización", async () => {
    wire([local], [{ id: "inv-local", moneda: null }])

    const { body } = await parseResponse(await GET(createGetRequest("http://localhost:3000/api/inventario/reposicion")))

    expect(body.totales.costoTotal).toBe(2000)
    expect(resolverTipoCambio).not.toHaveBeenCalled()
    expect(cargarConfigMoneda).not.toHaveBeenCalled()
  })

  it("la moneda se consulta dentro de la organización", async () => {
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-7" })
    const { inventario } = wire([usd], [{ id: "inv-usd", moneda: "USD" }])

    await GET(createGetRequest("http://localhost:3000/api/inventario/reposicion"))

    expect(inventario.eq).toHaveBeenCalledWith("organization_id", "org-7")
    expect(inventario.in).toHaveBeenCalledWith("id", ["inv-usd"])
  })

  it("si falla la consulta de moneda responde 500 en vez de sumar divisa como pesos", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: [usd], error: null } as any)
    mockSupabaseFrom({ inventario: createChainMock(null, { message: "db down" }) })

    const res = await GET(createGetRequest("http://localhost:3000/api/inventario/reposicion"))

    expect(res.status).toBe(500)
  })

  it("puedeGenerarOC: true para ADMIN, false para un VENDEDOR con acceso a inventario", async () => {
    wire([local], [{ id: "inv-local", moneda: null }])
    const admin = await parseResponse(await GET(createGetRequest("http://localhost:3000/api/inventario/reposicion")))
    expect(admin.body.puedeGenerarOC).toBe(true)

    mockAuthSuccess({ role: "VENDEDOR" })
    wire([local], [{ id: "inv-local", moneda: null }])
    const vendedor = await parseResponse(await GET(createGetRequest("http://localhost:3000/api/inventario/reposicion")))
    expect(vendedor.status).toBe(200)
    expect(vendedor.body.puedeGenerarOC).toBe(false)
  })
})

describe("POST /api/inventario/reposicion/generar-oc — solo ADMIN", () => {
  const cuerpo = {
    grupos: [
      {
        proveedorId: "prov-1",
        items: [{ inventarioId: "inv-local", cantidad: 4, precioUnitario: 500, descripcion: "Tornillo (A)" }],
      },
    ],
  }

  it.each(["VENDEDOR", "TECNICO"])("%s con acceso a inventario recibe 403 y no se crea nada", async (role) => {
    mockAuthSuccess({ role })
    const ordenes = createChainMock({ id: "oc-1", numero_oc: "OC-0001" })
    mockSupabaseFrom({
      organizations: createChainMock({ vendedores_administran_inventario: true }),
      inventario: createChainMock([{ id: "inv-local" }]),
      ordenes_compra: ordenes,
      items_orden_compra: createChainMock(null),
    })

    const res = await generarOC(createPostRequest(cuerpo))

    expect(res.status).toBe(403)
    expect(ordenes.insert).not.toHaveBeenCalled()
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled()
  })

  it("ADMIN genera la OC en borrador", async () => {
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: "OC-0007", error: null } as any)
    const ordenes = createChainMock({ id: "oc-1", numero_oc: "OC-0007" })
    const items = createChainMock(null)
    mockSupabaseFrom({
      inventario: createChainMock([{ id: "inv-local" }]),
      ordenes_compra: ordenes,
      items_orden_compra: items,
    })

    const { status, body } = await parseResponse(await generarOC(createPostRequest(cuerpo)))

    expect(status).toBe(201)
    expect(body.creadas).toBe(1)
    expect(ordenes.insert).toHaveBeenCalledWith(
      expect.objectContaining({ organization_id: "org-1", numero_oc: "OC-0007", estado: "BORRADOR", total: 2000 })
    )
    expect(items.insert).toHaveBeenCalled()
  })
})
