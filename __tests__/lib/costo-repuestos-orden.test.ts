import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createChainMock, createGetRequest, mockAuthSuccess, mockSupabaseFrom, parseResponse } from "../api/helpers"
import { costoRepuestosDeOrden } from "@/lib/reportes/costo-inventario"
import { calcularDetalleCobro } from "@/lib/ordenes/detalle-cobro"

vi.mock("@/lib/subscriptions", () => ({ hasPlanFeature: vi.fn().mockResolvedValue(true) }))

const repuesto = (incluido_en_presupuesto: boolean, precio_unitario = 40000) => ({ cantidad: 1, precio_unitario, incluido_en_presupuesto })
const cotizacion = (costo_unitario: number | null, extra = {}) => ({
  estado: "ACEPTADA", deleted_at: null, reemplazada_por: null, total: 100000,
  items_cotizacion: [{ cantidad: 1, costo_unitario, moneda_origen: null, tipo_cambio: null, inventario: null }],
  ...extra,
})

// Los mismos casos se corrieron contra costo_repuestos_orden (428) en un Postgres local.
const CASOS: Array<[string, { cotizaciones: any[]; repuestos_orden: any[] }, number]> = [
  ["cotización sin costos y repuesto incluido: cuenta el repuesto", { cotizaciones: [cotizacion(null)], repuestos_orden: [repuesto(true)] }, 40000],
  ["cotización con costos y repuesto incluido: la pieza cuenta una vez", { cotizaciones: [cotizacion(40000)], repuestos_orden: [repuesto(true)] }, 40000],
  ["costo 0 cargado en la cotización: también manda sobre el incluido", { cotizaciones: [cotizacion(0)], repuestos_orden: [repuesto(true)] }, 0],
  ["repuesto no incluido: se suma aparte", { cotizaciones: [cotizacion(40000)], repuestos_orden: [repuesto(false, 5000)] }, 45000],
  ["cotización reemplazada: no cuenta, el repuesto sí", { cotizaciones: [cotizacion(40000, { reemplazada_por: "c2" })], repuestos_orden: [repuesto(true)] }, 40000],
  ["cotización borrada: no cuenta, el repuesto sí", { cotizaciones: [cotizacion(40000, { deleted_at: "2026-12-01" })], repuestos_orden: [repuesto(true)] }, 40000],
  ["reemplazada más su revisión: solo la revisión", { cotizaciones: [cotizacion(40000, { reemplazada_por: "c2" }), cotizacion(30000)], repuestos_orden: [] }, 30000],
  [
    "artículo en divisa con cotización guardada en la línea",
    {
      cotizaciones: [cotizacion(null, { items_cotizacion: [{ cantidad: 2, costo_unitario: null, moneda_origen: "USD", tipo_cambio: 1000, inventario: { precio_compra: 10, moneda: "USD" } }] })],
      repuestos_orden: [repuesto(true)],
    },
    20000,
  ],
]

describe("costoRepuestosDeOrden: misma regla que costo_repuestos_orden (428)", () => {
  it.each(CASOS)("%s", (_caso, orden, esperado) => {
    expect(costoRepuestosDeOrden(orden, null)).toBe(esperado)
    // La tarjeta de la orden sigue la 428: el reporte no puede contradecirla.
    const tarjeta = calcularDetalleCobro({
      cotizaciones: orden.cotizaciones,
      repuestos: orden.repuestos_orden.map((r, i) => ({
        id: String(i), cantidad: r.cantidad, precioUnitario: r.precio_unitario, incluidoEnPresupuesto: r.incluido_en_presupuesto,
      })),
    })
    expect(tarjeta.costo).toBe(esperado)
  })

  it("una cotización enviada que nadie aceptó no gasta repuestos", () => {
    expect(costoRepuestosDeOrden({ cotizaciones: [cotizacion(40000, { estado: "ENVIADA" })], repuestos_orden: [] }, null)).toBe(0)
  })
})

describe("los reportes no duplican el repuesto incluido (costo 40.000, comisión sobre 60.000)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-20T12:00:00Z"))
    mockAuthSuccess({ role: "ADMIN" })
    const orden = {
      id: "o1", costo_final: "100000", estado: "ENTREGADO", fecha_completado: "2026-12-10T15:00:00Z", tipo_dispositivo: "CELULAR",
      tecnico_id: "t1", tecnico: { nombre: "Ana" }, porcentaje_comision: "10", costo_mano_obra: "0", horas_trabajadas: "1",
      cotizaciones: [cotizacion(40000)], repuestos_orden: [repuesto(true)],
    }
    const vacias = ["ventas", "cobros_orden", "movimientos_caja", "pagos_venta", "pagos_parciales", "notas_credito", "devoluciones_venta", "ajustes_inventario"]
    mockSupabaseFrom({
      ...Object.fromEntries(vacias.map((t) => [t, createChainMock([])])),
      organizations: createChainMock({ zona_horaria: "America/Argentina/Buenos_Aires", comision_aplica_sin_reparacion: false }),
      ordenes_servicio: createChainMock([orden]),
    })
  })
  afterEach(() => vi.useRealTimers())

  it.each<[string, (body: any) => unknown, unknown]>([
    ["estado-resultados", (b) => [b.costos.repuestos, b.comisiones.tecnicos], [40000, 6000]],
    ["tendencia-financiera", (b) => [b.porMes.at(-1).costoRepuestos, b.porMes.at(-1).comisiones], [40000, 6000]],
    ["rentabilidad", (b) => b.data[0].costos, 46000],
    ["rentabilidad-tecnicos", (b) => [b.data[0].costoRepuestos, b.data[0].comision], [40000, 6000]],
  ])("%s", async (ruta, leer, esperado) => {
    const { GET } = await import(`../../app/api/reportes/${ruta}/route.ts`)
    const { status, body } = await parseResponse(await GET(createGetRequest("http://localhost/x?desde=2026-12-01&hasta=2026-12-31")))
    expect(status).toBe(200)
    expect(leer(body)).toEqual(esperado)
  })
})
