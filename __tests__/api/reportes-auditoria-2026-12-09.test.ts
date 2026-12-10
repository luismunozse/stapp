import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { cookies } from "next/headers"
import { supabaseAdmin } from "@/lib/supabase"
import { cargarConfigMoneda, resolverTipoCambio } from "@/lib/currency/tipo-cambio.server"
import { resolverConfigMoneda } from "@/lib/currency/config-moneda"
import { mockAuthSuccess, mockSupabaseFrom, createChainMock, parseResponse, createGetRequest } from "./helpers"

// Auditoría 2026-12-09, reportes: paginación + errores (2.14), cortes de
// período en la zona de la organización (2.15), costos en divisa (3.24) y
// comisión de vendedores igual en los dos reportes financieros.

vi.mock("@/lib/currency/tipo-cambio.server", () => ({
  cargarConfigMoneda: vi.fn(),
  resolverTipoCambio: vi.fn(),
}))
vi.mock("@/lib/subscriptions", () => ({ hasPlanFeature: vi.fn().mockResolvedValue(true) }))

const TZ = "America/Argentina/Buenos_Aires"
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

function tablas(extra: Record<string, any> = {}) {
  const base: Record<string, any> = {
    organizations: createChainMock({ zona_horaria: TZ, comision_aplica_sin_reparacion: false }),
  }
  for (const t of [
    "ventas", "ordenes_servicio", "cobros_orden", "movimientos_caja", "pagos_venta", "pagos_parciales",
    "notas_credito", "devoluciones_venta", "ajustes_inventario",
  ]) {
    base[t] = createChainMock([])
  }
  const todas = { ...base, ...extra }
  mockSupabaseFrom(todas)
  return todas
}

/** Chain que devuelve una página por llamada a `.range()` (para probar la paginación). */
function chainPaginado(paginas: any[][]) {
  const chain = createChainMock([])
  let i = 0
  chain.then = (resolve: any, reject?: any) =>
    Promise.resolve({ data: paginas[i++] ?? [], error: null }).then(resolve, reject)
  return chain
}

const ordenConItemEnDivisa = (extra: Record<string, unknown> = {}) => ({
  id: "o1", costo_final: "100000", estado: "ENTREGADO", fecha_completado: "2026-05-10T15:00:00Z",
  tipo_dispositivo: "CELULAR", tecnico_id: "t1", porcentaje_comision: "0", costo_mano_obra: "0", horas_trabajadas: "1",
  tecnico: { nombre: "Ana" },
  repuestos_orden: [],
  cotizaciones: [{
    estado: "ACEPTADA", deleted_at: null,
    items_cotizacion: [
      // Sin costo guardado: cae al inventario, que está en USD (10 × 1200 = 12000)
      { cantidad: 2, costo_unitario: null, inventario: { precio_compra: 10, moneda: "USD" } },
      // Con costo guardado (ya en pesos): no se convierte
      { cantidad: 1, costo_unitario: "500", inventario: { precio_compra: 99, moneda: "USD" } },
    ],
  }],
  ...extra,
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.resetModules()
  vi.mocked(cargarConfigMoneda).mockResolvedValue(configUsd as any)
  vi.mocked(resolverTipoCambio).mockResolvedValue(tcOk)
  vi.mocked(cookies).mockResolvedValue({ get: vi.fn(() => ({ value: "todas" })), set: vi.fn() } as any)
  mockAuthSuccess({ role: "ADMIN" })
})
afterEach(() => vi.useRealTimers())

describe("estado-resultados", () => {
  const url = "http://localhost/api/reportes/estado-resultados?desde=2026-05-01&hasta=2026-05-31"
  const get = async (u = url) => {
    const { GET } = await import("@/app/api/reportes/estado-resultados/route")
    return parseResponse(await GET(createGetRequest(u)))
  }

  it("corta el período en días de la organización, no en UTC", async () => {
    const t = tablas()
    const { status, body } = await get()
    expect(status).toBe(200)
    // 1/5 00:00 y 31/5 23:59:59.999 de Buenos Aires (UTC-3)
    expect(t.ventas.gte).toHaveBeenCalledWith("created_at", "2026-05-01T03:00:00.000Z")
    expect(t.ventas.lte).toHaveBeenCalledWith("created_at", "2026-06-01T02:59:59.999Z")
    expect(body.periodo).toEqual({ desde: "2026-05-01T03:00:00.000Z", hasta: "2026-06-01T02:59:59.999Z" })
  })

  it("sin fechas usa el mes actual de la organización", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    // 1/11 01:00 UTC = 31/10 22:00 en Buenos Aires: sigue siendo octubre
    vi.setSystemTime(new Date("2026-11-01T01:00:00Z"))
    const t = tablas()
    await get("http://localhost/api/reportes/estado-resultados")
    expect(t.ventas.gte).toHaveBeenCalledWith("created_at", "2026-10-01T03:00:00.000Z")
    expect(t.ventas.lte).toHaveBeenCalledWith("created_at", "2026-11-01T02:59:59.999Z")
  })

  it("rechaza fechas con otro formato", async () => {
    tablas()
    const { status } = await get("http://localhost/api/reportes/estado-resultados?desde=ayer&hasta=2026-05-31")
    expect(status).toBe(400)
  })

  it("trae todas las páginas (más de 1000 ventas)", async () => {
    const venta = (i: number) => ({ id: `v${i}`, total: "10", items_venta: [], devoluciones_venta: [] })
    const pagina1 = Array.from({ length: 1000 }, (_, i) => venta(i))
    const pagina2 = Array.from({ length: 200 }, (_, i) => venta(1000 + i))
    const ventas = chainPaginado([pagina1, pagina2])
    tablas({ ventas })
    const { body } = await get()
    expect(body.meta.ventasCount).toBe(1200)
    expect(body.ingresos.ventas).toBe(12000)
    expect(ventas.range).toHaveBeenCalledWith(0, 999)
    expect(ventas.range).toHaveBeenCalledWith(1000, 1999)
  })

  it.each([
    "ventas", "ordenes_servicio", "cobros_orden", "movimientos_caja", "pagos_venta", "pagos_parciales",
    "notas_credito", "devoluciones_venta", "ajustes_inventario",
  ])("responde 500 si falla la lectura de %s (no deja el rubro en 0)", async (tabla) => {
    tablas({
      // Con una orden terminal para que se consulten sus cobros previos
      ordenes_servicio: createChainMock([{ id: "o1", costo_final: "1000", estado: "ENTREGADO", fecha_completado: "2026-05-10T15:00:00Z" }]),
      [tabla]: createChainMock(null, { message: "boom" }),
    })
    const { status } = await get()
    expect(status).toBe(500)
  })

  it("el costo de un ítem de cotización en divisa se pasa a moneda local", async () => {
    tablas({ ordenes_servicio: createChainMock([ordenConItemEnDivisa()]) })
    const { body } = await get()
    expect(body.costos.repuestos).toBe(2 * 12000 + 500)
  })

  it("sin cotización el costo en divisa es desconocido: no se suma como pesos", async () => {
    vi.mocked(resolverTipoCambio).mockResolvedValue(tcNo)
    tablas({ ordenes_servicio: createChainMock([ordenConItemEnDivisa()]) })
    const { body } = await get()
    expect(body.costos.repuestos).toBe(500)
  })
})

describe("tendencia-financiera", () => {
  const get = async () => {
    const { GET } = await import("@/app/api/reportes/tendencia-financiera/route")
    return parseResponse(await GET(createGetRequest("http://localhost/api/reportes/tendencia-financiera?meses=2")))
  }
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-11-15T15:00:00Z"))
  })

  it("agrupa por mes de la organización: la venta de la noche del 31/10 es de octubre", async () => {
    const t = tablas({
      ventas: createChainMock([
        // 31/10 22:30 en Buenos Aires = 1/11 01:30 UTC
        { id: "v1", total: "1000", created_at: "2026-11-01T01:30:00Z", items_venta: [], devoluciones_venta: [] },
        { id: "v2", total: "300", created_at: "2026-11-10T15:00:00Z", items_venta: [], devoluciones_venta: [] },
      ]),
    })
    const { status, body } = await get()
    expect(status).toBe(200)
    expect(body.porMes.map((m: any) => m.ingresosVentas)).toEqual([1000, 300])
    expect(t.ventas.gte).toHaveBeenCalledWith("created_at", "2026-10-01T03:00:00.000Z")
    expect(t.ventas.lte).toHaveBeenCalledWith("created_at", "2026-12-01T02:59:59.999Z")
  })

  it("la comisión de vendedores coincide con la de estado-resultados (neto sin IVA, menos devoluciones)", async () => {
    const venta = {
      id: "v1", total: "1210", iva_neto: "1000", created_at: "2026-11-10T15:00:00Z", estado: "COMPLETADA",
      vendedor_id: "u1", porcentaje_comision: "10", comision_pagada: false,
      items_venta: [], devoluciones_venta: [{ monto_devolucion: "605" }],
    }
    tablas({ ventas: createChainMock([venta]) })
    const tendencia = await get()
    // 10% de (1000 neto × la mitad que quedó vendida) = 50; antes daba 121 (total × %)
    expect(tendencia.body.porMes[1].comisiones).toBe(50)

    tablas({ ventas: createChainMock([venta]) })
    const { GET } = await import("@/app/api/reportes/estado-resultados/route")
    const er = await parseResponse(
      await GET(createGetRequest("http://localhost/api/reportes/estado-resultados?desde=2026-11-01&hasta=2026-11-30"))
    )
    expect(er.body.comisiones.vendedores).toBe(50)
  })

  it("un cobro del mes anterior (hora local) se descuenta del ingreso del mes en que se completó", async () => {
    tablas({
      ordenes_servicio: createChainMock([
        { id: "o1", costo_final: "1000", estado: "ENTREGADO", fecha_completado: "2026-11-05T15:00:00Z", repuestos_orden: [], cotizaciones: [] },
      ]),
      cobros_orden: createChainMock([
        // 31/10 23:00 en Buenos Aires: adelanto de octubre
        { orden_id: "o1", monto: "400", created_at: "2026-11-01T02:00:00Z", ordenes_servicio: { estado: "ENTREGADO", fecha_completado: "2026-11-05T15:00:00Z" } },
      ]),
    })
    const { body } = await get()
    expect(body.porMes.map((m: any) => m.ingresosServicios)).toEqual([400, 600])
  })

  it.each(["ventas", "cobros_orden", "movimientos_caja", "notas_credito", "ajustes_inventario"])(
    "responde 500 si falla la lectura de %s",
    async (tabla) => {
      tablas({
        ordenes_servicio: createChainMock([{ id: "o1", costo_final: "1000", estado: "ENTREGADO", fecha_completado: "2026-11-05T15:00:00Z" }]),
        [tabla]: createChainMock(null, { message: "boom" }),
      })
      const { status } = await get()
      expect(status).toBe(500)
    }
  )

  it("el costo de un ítem de cotización en divisa se pasa a moneda local", async () => {
    tablas({ ordenes_servicio: createChainMock([ordenConItemEnDivisa({ fecha_completado: "2026-11-05T15:00:00Z" })]) })
    const { body } = await get()
    expect(body.porMes[1].costoRepuestos).toBe(2 * 12000 + 500)
  })
})

describe("margen con costos en divisa", () => {
  it("ventas-analytics: el item sin costo guardado usa el precio de compra convertido", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-11-15T15:00:00Z"))
    const venta = { organization_id: "org-1", estado: "COMPLETADA", created_at: "2026-11-10T15:00:00Z" }
    mockSupabaseFrom({
      organizations: createChainMock({ zona_horaria: TZ }),
      ventas: createChainMock([]),
      users: createChainMock([]),
      items_venta: createChainMock([
        { id: "i1", cantidad: 1, subtotal: 20000, inventario_id: "a", costo_unitario_snapshot: null, items_devolucion: [], inventario: { precio_compra: 10, moneda: "USD" }, ventas: venta },
        { id: "i2", cantidad: 1, subtotal: 5000, inventario_id: "b", costo_unitario_snapshot: null, items_devolucion: [], inventario: { precio_compra: 3000, moneda: null }, ventas: venta },
        { id: "i3", cantidad: 1, subtotal: 5000, inventario_id: "c", costo_unitario_snapshot: 2000, items_devolucion: [], inventario: { precio_compra: 1, moneda: "USD" }, ventas: venta },
      ]),
    })
    const { GET } = await import("@/app/api/reportes/ventas-analytics/route")
    const { status, body } = await parseResponse(await GET())
    expect(status).toBe(200)
    // 12000 (USD 10 × 1200) + 3000 + 2000; antes el primero entraba como $ 10
    expect(body.margenBruto.totalCosto).toBe(17000)
    expect(body.margenBruto.margen).toBe(13000)
  })

  it("ventas-analytics: responde 500 si falla una lectura", async () => {
    mockSupabaseFrom({
      organizations: createChainMock({ zona_horaria: TZ }),
      ventas: createChainMock([]),
      items_venta: createChainMock(null, { message: "boom" }),
    })
    const { GET } = await import("@/app/api/reportes/ventas-analytics/route")
    expect((await GET()).status).toBe(500)
  })

  it("rentabilidad y rentabilidad-tecnicos convierten el costo de respaldo", async () => {
    mockSupabaseFrom({
      organizations: createChainMock({ zona_horaria: TZ, comision_aplica_sin_reparacion: false }),
      ordenes_servicio: createChainMock([ordenConItemEnDivisa()]),
    })
    const rent = await import("@/app/api/reportes/rentabilidad/route")
    const r1 = await parseResponse(await rent.GET())
    expect(r1.body.data[0].costos).toBe(24500)

    const tec = await import("@/app/api/reportes/rentabilidad-tecnicos/route")
    const r2 = await parseResponse(
      await tec.GET(createGetRequest("http://localhost/api/reportes/rentabilidad-tecnicos?desde=2026-05-01&hasta=2026-05-31"))
    )
    expect(r2.body.data[0].costoRepuestos).toBe(24500)
    // "YYYY-MM-DD" = día de la organización
    expect(r2.body.periodo).toEqual({ desde: "2026-05-01T03:00:00.000Z", hasta: "2026-06-01T02:59:59.999Z" })
  })

  it("rentabilidad responde 500 si falla la lectura (antes devolvía un reporte vacío)", async () => {
    mockSupabaseFrom({
      organizations: createChainMock({}),
      ordenes_servicio: createChainMock(null, { message: "boom" }),
    })
    const { GET } = await import("@/app/api/reportes/rentabilidad/route")
    expect((await GET()).status).toBe(500)
  })

  it("prediccion-repuestos: el costo de reposición de un ítem en divisa va en moneda local", async () => {
    mockSupabaseFrom({
      inventario: createChainMock([
        { id: "a", nombre: "A", codigo: "A", stock: 5, precio_compra: 10, moneda: "USD" },
        { id: "b", nombre: "B", codigo: "B", stock: 5, precio_compra: 1000, moneda: null },
      ]),
      repuestos_orden: createChainMock([
        { inventario_id: "a", cantidad: 3 },
        { inventario_id: "b", cantidad: 3 },
      ]),
    })
    const { GET } = await import("@/app/api/reportes/prediccion-repuestos/route")
    const { body } = await parseResponse(await GET())
    const de = (id: string) => body.data.find((d: any) => d.id === id).costoReposicion
    expect(de("a")).toBe(12000) // 1 por mes × USD 10 × 1200
    expect(de("b")).toBe(1000)
  })
})

describe("períodos por defecto en la zona de la organización", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    // 1/11 01:00 UTC = 31/10 22:00 en Buenos Aires
    vi.setSystemTime(new Date("2026-11-01T01:00:00Z"))
  })

  it("performance-vendedores: sin fechas pide el mes de la organización", async () => {
    mockSupabaseFrom({
      organizations: createChainMock({ zona_horaria: TZ }),
      users: createChainMock([]),
    })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: [], error: null } as any)
    const { GET } = await import("@/app/api/reportes/performance-vendedores/route")
    const res = await GET(createGetRequest("http://localhost/api/reportes/performance-vendedores"))
    expect(res.status).toBe(200)
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith("get_vendedores_stats", expect.objectContaining({
      p_desde: "2026-10-01T03:00:00.000Z",
      p_hasta: "2026-11-01T02:59:59.999Z",
    }))
  })

  it("performance-tecnicos: el mes empieza a la medianoche local del día 1", async () => {
    const ordenes = createChainMock([])
    mockSupabaseFrom({
      organizations: createChainMock({ zona_horaria: TZ }),
      users: createChainMock([]),
      ordenes_servicio: ordenes,
    })
    const { GET } = await import("@/app/api/reportes/performance-tecnicos/route")
    const { status } = await parseResponse(await GET())
    expect(status).toBe(200)
    expect(ordenes.gte).toHaveBeenCalledWith("fecha_ingreso", "2026-10-01T03:00:00.000Z")
  })

  it("tiempo-reparacion: el período arranca en un mes de la organización", async () => {
    const ordenes = createChainMock([])
    mockSupabaseFrom({ organizations: createChainMock({ zona_horaria: TZ }), ordenes_servicio: ordenes })
    const { GET } = await import("@/app/api/reportes/tiempo-reparacion/route")
    await GET(createGetRequest("http://localhost/api/reportes/tiempo-reparacion?periodo=mes"))
    expect(ordenes.gte).toHaveBeenCalledWith("fecha_completado", "2026-09-01T03:00:00.000Z")
  })

  it("clientes-analytics: el alta de la noche del último día cuenta en ese mes", async () => {
    mockSupabaseFrom({
      organizations: createChainMock({ zona_horaria: TZ }),
      ventas: createChainMock([]),
      // 30/9 22:00 en Buenos Aires = 1/10 01:00 UTC
      clientes: createChainMock([{ id: "c1", nombre: "A", created_at: "2026-10-01T01:00:00Z" }]),
    })
    const { GET } = await import("@/app/api/reportes/clientes-analytics/route")
    const { body } = await parseResponse(await GET())
    const mes = (m: string) => body.adquisicionMensual.find((x: any) => x.mes === m)?.count
    expect(mes("2026-09")).toBe(1)
    expect(mes("2026-10")).toBe(0)
    expect(body.adquisicionMensual.at(-1).mes).toBe("2026-10")
  })
})

describe("barrido: una lectura fallida responde 500 en vez de un reporte vacío", () => {
  const casos: Array<[string, Record<string, any>, () => Request | undefined]> = [
    ["clientes-analytics", { ventas: createChainMock([]) }, () => undefined],
    ["tasa-retorno", {}, () => undefined],
    ["tiempo-reparacion", {}, () => createGetRequest("http://localhost/api/reportes/tiempo-reparacion")],
    ["fallas-comunes", {}, () => createGetRequest("http://localhost/api/reportes/fallas-comunes")],
    ["prediccion-repuestos", {}, () => undefined],
    ["inventario-analytics", {}, () => undefined],
    ["garantias-ventas", {}, () => undefined],
    ["comparativa-ingresos", {}, () => undefined],
  ]
  it.each(casos)("%s", async (ruta, extra, req) => {
    // Toda tabla sin mock devuelve error (ver mockSupabaseFrom)
    mockSupabaseFrom({ organizations: createChainMock({ zona_horaria: TZ }), ...extra })
    const mod = await import(`../../app/api/reportes/${ruta}/route.ts`)
    const res = await mod.GET(req())
    expect(res.status).toBe(500)
  })
})
