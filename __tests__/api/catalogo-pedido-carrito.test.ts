// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, createGetRequest, parseResponse } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

const { lectura } = vi.hoisted(() => ({
  lectura: { current: { sucursalId: "suc-central", depositoId: "dep-principal", verTodas: false, ventaSucursalId: "suc-central" } as any },
}))
vi.mock("@/lib/sucursal", () => ({
  resolverDestinoVenta: vi.fn().mockResolvedValue({}),
  derivarLecturaVenta: () => lectura.current,
}))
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

describe("descuentos del pedido", () => {
  beforeEach(() => vi.clearAllMocks())

  const conItems = (over: Record<string, unknown>, items: Record<string, unknown>[]) =>
    cot({ ...over, items_cotizacion: items.map((d, i) => ({ id: `i${i}`, descripcion: "Funda", cantidad: 1, precio_unitario: "1000", inventario_id: null, ...d })) })

  it("trae el cupón como descuento global y los descuentos de línea", async () => {
    const cotizaciones = createChainMock(
      conItems({ descuento_global_tipo: "fijo", descuento_global_valor: "1000", cupon_codigo: "VERANO10" }, [
        { descuento_tipo: "porcentaje", descuento_valor: "15" },
        { descuento_tipo: "fijo", descuento_valor: 200 },
      ]),
    )
    vi.mocked(supabaseAdmin.from).mockReturnValue(cotizaciones as any)
    const r = await cargarPedidoParaVenta("org-1", "cot-1")
    expect(r).toMatchObject({
      ok: true,
      pedido: {
        descuentoGlobal: { tipo: "MONTO", valor: 1000 },
        cuponCodigo: "VERANO10",
        items: [{ descuento: { tipo: "PORCENTAJE", valor: 15 } }, { descuento: { tipo: "MONTO", valor: 200 } }],
      },
    })
    const columnas = String(cotizaciones.select.mock.calls[0][0])
    for (const c of ["descuento_global_tipo", "descuento_global_valor", "cupon_codigo", "descuento_tipo", "descuento_valor"]) {
      expect(columnas).toContain(c)
    }
  })

  it("'porcentaje' con valor 0 (el valor por defecto) no es un descuento", async () => {
    tablas(conItems({ descuento_global_tipo: "porcentaje", descuento_global_valor: "0" }, [{ descuento_tipo: "porcentaje", descuento_valor: 0 }]))
    expect(await cargarPedidoParaVenta("org-1", "cot-1")).toMatchObject({
      ok: true,
      pedido: { descuentoGlobal: null, cuponCodigo: null, items: [{ descuento: null }] },
    })
  })
})

describe("GET /api/catalogo/pedidos/[id]/carrito", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    lectura.current = { sucursalId: "suc-central", depositoId: "dep-principal", verTodas: false, ventaSucursalId: "suc-central" }
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
  })

  const invFunda = { id: "inv1", codigo: "FUN1", nombre: "Funda", stock: 5, stock_reservado: 3, precio_venta: "900", trackea_series: false, dias_garantia_default: 30, moneda: null, deleted_at: null }

  it("arma las líneas al precio del pedido, con el stock libre del depósito de la venta más la reserva propia", async () => {
    tablas(cot(), {
      inventario: [invFunda],
      inventario_depositos: [
        { inventario_id: "inv1", deposito_id: "dep-principal", stock: 5, stock_reservado: 3, depositos: { nombre: "Principal" } },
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
      stockEnOtrosDepositos: [],
      diasGarantiaDefault: 30,
      moneda: null,
    })
    expect(body.lineas[1]).toMatchObject({ inventarioId: null, nombre: "Envío", precioUnitario: 500 })
  })

  it("devuelve el descuento global, el cupón y el descuento de cada línea", async () => {
    tablas(
      cot({
        descuento_global_tipo: "fijo",
        descuento_global_valor: "200",
        cupon_codigo: "VERANO10",
        items_cotizacion: [
          { id: "i1", descripcion: "Funda roja", cantidad: 2, precio_unitario: "750", inventario_id: "inv1", descuento_tipo: "porcentaje", descuento_valor: "10" },
          { id: "i2", descripcion: "Envío", cantidad: 1, precio_unitario: "500", inventario_id: null, descuento_tipo: "fijo", descuento_valor: "50" },
        ],
      }),
      {
        inventario: [invFunda],
        inventario_depositos: [{ inventario_id: "inv1", deposito_id: "dep-principal", stock: 5, stock_reservado: 0, depositos: { nombre: "Principal" } }],
      },
    )
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: [], error: null } as any)
    const { body } = await parseResponse(await GET(createGetRequest(), params("cot-1")))
    expect(body.descuentoGlobal).toEqual({ tipo: "MONTO", valor: 200 })
    expect(body.cuponCodigo).toBe("VERANO10")
    expect(body.lineas.map((l: any) => l.descuento)).toEqual([{ tipo: "PORCENTAJE", valor: 10 }, { tipo: "MONTO", valor: 50 }])
  })

  it("lleva la tasa de IVA del producto (null si no tiene)", async () => {
    tablas(cot(), {
      inventario: [{ ...invFunda, iva_tasa: "10.5" }],
      inventario_depositos: [{ inventario_id: "inv1", deposito_id: "dep-principal", stock: 5, stock_reservado: 0, depositos: { nombre: "Principal" } }],
    })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: [], error: null } as any)
    const { body } = await parseResponse(await GET(createGetRequest(), params("cot-1")))
    expect(body.lineas[0].ivaTasa).toBe(10.5)
    expect(body.lineas[1].ivaTasa).toBeNull()
  })

  it("sin la migración 451 reintenta sin iva_tasa y la tasa queda null", async () => {
    const selects: string[] = []
    vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
      if (table === "cotizaciones") return createChainMock(cot()) as any
      if (table === "inventario") {
        const chain: any = createChainMock([invFunda])
        chain.select = vi.fn((cols: string) => {
          selects.push(cols)
          const res = cols.includes("iva_tasa")
            ? { data: null, error: { code: "42703", message: "column inventario.iva_tasa does not exist" } }
            : { data: [invFunda], error: null }
          const c: any = { eq: () => c, in: () => c, then: (ok: any, ko?: any) => Promise.resolve(res).then(ok, ko) }
          return c
        })
        return chain
      }
      if (table === "inventario_depositos") {
        return createChainMock([{ inventario_id: "inv1", deposito_id: "dep-principal", stock: 5, stock_reservado: 0, depositos: { nombre: "Principal" } }]) as any
      }
      return createChainMock(null) as any
    })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: [], error: null } as any)
    const { status, body } = await parseResponse(await GET(createGetRequest(), params("cot-1")))
    expect(status).toBe(200)
    expect(selects).toHaveLength(2)
    expect(selects[0]).toContain("iva_tasa")
    expect(selects[1]).not.toContain("iva_tasa")
    expect(body.lineas[0].ivaTasa).toBeNull()
  })

  it("si el pedido apartó stock de otra sucursal, en la del POS no cuenta y se dice dónde está", async () => {
    tablas(cot(), {
      inventario: [{ ...invFunda, stock: 2, stock_reservado: 2 }],
      inventario_depositos: [
        { inventario_id: "inv1", deposito_id: "dep-principal", stock: 0, stock_reservado: 0, depositos: { nombre: "Principal" } },
        { inventario_id: "inv1", deposito_id: "dep-s2", stock: 2, stock_reservado: 2, depositos: { nombre: "Depósito Sucursal 2" } },
      ],
    })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: [{ inventario_id: "inv1", cantidad: 2 }], error: null } as any)

    const { body } = await parseResponse(await GET(createGetRequest(), params("cot-1")))

    expect(body.lineas[0].stockDisponible).toBe(0)
    expect(body.lineas[0].stockEnOtrosDepositos).toEqual([{ deposito: "Depósito Sucursal 2", disponible: 2 }])
  })

  it("vendiendo con alcance de toda la org, usa el total", async () => {
    lectura.current = { sucursalId: null, depositoId: null, verTodas: true, ventaSucursalId: null }
    tablas(cot(), {
      inventario: [{ ...invFunda, stock: 2, stock_reservado: 2 }],
      inventario_depositos: [
        { inventario_id: "inv1", deposito_id: "dep-s2", stock: 2, stock_reservado: 2, depositos: { nombre: "Depósito Sucursal 2" } },
      ],
    })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: [{ inventario_id: "inv1", cantidad: 2 }], error: null } as any)

    const { body } = await parseResponse(await GET(createGetRequest(), params("cot-1")))

    expect(body.lineas[0].stockDisponible).toBe(2)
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
