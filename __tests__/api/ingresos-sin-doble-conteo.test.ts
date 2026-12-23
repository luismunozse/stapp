// @vitest-environment node
/**
 * Resumen de ingresos, comparativa e ingresos unificados: la plata de un remito
 * cobrado en otro mes suma una sola vez, y las devoluciones de ventas restan.
 * Tablas en memoria que respetan las fechas: con createChainMock el cobro de
 * otro mes también "aparecía" en el período y el error no se veía.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { mockAuthSuccess, parseResponse } from "./helpers"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"
import { GET as resumen } from "@/app/api/reportes/resumen-ingresos/route"
import { GET as comparativa } from "@/app/api/reportes/comparativa-ingresos/route"
import { GET as unificados } from "@/app/api/reportes/ingresos-unificados/route"

const orden = { organization_id: "org-1", sucursal_id: null, tipo_dispositivo: "OTRO", clientes: { nombre: "Ana" } }
const remito = (id: string, orden_id: string, fecha: string, extra = {}) => ({
  id, orden_id, fecha, numero_factura: id, total: 1000, subtotal: 1000, iva: 0, estado_pago: "PAGADO", pagos_parciales: [],
  ordenes_servicio: orden, "ordenes_servicio.organization_id": "org-1", ...extra,
})
const cobro = (id: string, orden_id: string, created_at: string, monto = 1000, anulado = false) => ({
  id, orden_id, created_at, monto, monto_original: null, metodo_pago: "EFECTIVO", anulado, organization_id: "org-1",
  ordenes_servicio: orden, "ordenes_servicio.organization_id": "org-1",
})
const venta = (id: string, created_at: string, extra = {}) => ({
  id, numero_venta: 1, cliente_nombre: "Ana", total: 1210, iva_neto: 1000, iva_monto: 210, descuento: 0, metodo_pago: "EFECTIVO",
  estado: "COMPLETADA", created_at, organization_id: "org-1", pagos_venta: [], ...extra,
})
const devolucion = (id: string, v: ReturnType<typeof venta>, created_at: string, monto: number, extra = {}) => ({
  id, venta_id: v.id, monto_devolucion: monto, created_at, anulada: false, organization_id: "org-1",
  ventas: v, "ventas.estado": v.estado, items_devolucion: [], ...extra,
})

const NOV = "2026-11-29T15:00:00Z"
const DIC = "2026-12-02T15:00:00Z"
const REPORTES = ["resumen", "comparativa", "unificados"] as const

/** Total de noviembre y de diciembre según cada reporte. */
async function totales(reporte: (typeof REPORTES)[number]): Promise<[number, number]> {
  if (reporte === "comparativa") {
    const { body } = await parseResponse(await comparativa())
    return [body.mesAnterior.total, body.mesActual.total]
  }
  const mes = async (desde: string, hasta: string) => {
    const { status, body } = await parseResponse(
      await (reporte === "resumen" ? resumen : unificados)(new Request(`http://localhost/x?desde=${desde}&hasta=${hasta}`))
    )
    expect(status).toBe(200)
    return reporte === "resumen" ? body.resumen.totalIngresos : body.resumen.totalGeneral
  }
  return [await mes("2026-11-01", "2026-11-30"), await mes("2026-12-01", "2026-12-31")]
}

function montar(tablas: Record<string, any[]>, opciones = {}) {
  return montarSupabaseEnMemoria(
    { organizations: [{ id: "org-1", zona_horaria: "America/Argentina/Buenos_Aires", ingresos_solo_servicios: false }], ...tablas },
    opciones
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-20T12:00:00Z"))
  mockAuthSuccess({ role: "ADMIN" })
})
afterEach(() => vi.useRealTimers())

describe.each(REPORTES)("%s: remito y cobro en meses distintos", (reporte) => {
  it("remito de noviembre cobrado en diciembre: suma solo en diciembre", async () => {
    montar({ facturas: [remito("f1", "o1", NOV)], cobros_orden: [cobro("c1", "o1", DIC)] })
    expect(await totales(reporte)).toEqual([0, 1000])
  })

  it("orden cobrada en noviembre con remito de diciembre: suma solo en noviembre", async () => {
    montar({ facturas: [remito("f1", "o1", DIC)], cobros_orden: [cobro("c1", "o1", NOV)] })
    expect(await totales(reporte)).toEqual([1000, 0])
  })

  it("un cobro anulado no tapa el remito", async () => {
    montar({ facturas: [remito("f1", "o1", NOV)], cobros_orden: [cobro("c1", "o1", DIC, 1000, true)] })
    expect(await totales(reporte)).toEqual([1000, 0])
  })

  it("remito viejo pagado en su propio libro: la seña de otro mes no lo borra", async () => {
    montar({
      facturas: [remito("f1", "o1", DIC, { pagos_parciales: [{ monto: 300, metodo_pago: "EFECTIVO" }, { monto: 700, metodo_pago: "EFECTIVO" }] })],
      cobros_orden: [cobro("c1", "o1", NOV, 300)],
    })
    expect(await totales(reporte)).toEqual([300, 1000])
  })
})

describe.each(REPORTES)("%s: devoluciones de ventas", (reporte) => {
  it("resta lo devuelto, neto de IVA y en la fecha de la devolución", async () => {
    const v = venta("v1", NOV)
    montar({ ventas: [v], devoluciones_venta: [devolucion("d1", v, DIC, 605)] })
    expect(await totales(reporte)).toEqual([1000, -500])
  })

  it("una venta anulada no se resta otra vez por su devolución; una devolución anulada no resta", async () => {
    const anulada = venta("v1", DIC, { estado: "ANULADA" })
    const vigente = venta("v2", DIC)
    montar({
      ventas: [anulada, vigente],
      devoluciones_venta: [devolucion("d1", anulada, DIC, 1210), devolucion("d2", vigente, DIC, 1210, { anulada: true })],
    })
    expect(await totales(reporte)).toEqual([0, 1000])
  })
})

describe("ingresos-unificados: lecturas completas", () => {
  const pedir = async (qs = "") =>
    parseResponse(await unificados(new Request(`http://localhost/x?desde=2026-12-01&hasta=2026-12-31${qs}`)))

  it("trae más de 1000 cobros", async () => {
    const cobros = Array.from({ length: 1001 }, (_, i) => cobro(`c${String(i).padStart(4, "0")}`, `o${i}`, DIC, 1))
    montar({ cobros_orden: cobros }, { maxFilas: 1000 })
    expect((await pedir()).body.resumen).toMatchObject({ totalServicios: 1001, cantidadServicios: 1001 })
  })

  it.each(["ventas", "facturas", "cobros_orden", "notas_credito", "devoluciones_venta"])("si falla %s responde 500", async (tabla) => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    montar({}, { errorDeLectura: { [tabla]: { message: "boom" } } })
    expect((await pedir()).status).toBe(500)
  })

  it("solo servicios: no resta devoluciones de ventas", async () => {
    const v = venta("v1", DIC)
    montar({ ventas: [v], devoluciones_venta: [devolucion("d1", v, DIC, 1210)], cobros_orden: [cobro("c1", "o1", DIC)] })
    expect((await pedir("&tipo=SERVICIO")).body.resumen.totalGeneral).toBe(1000)
  })
})

describe("resumen con «solo servicios»: de qué era lo devuelto", () => {
  const v = venta("v1", DIC, { total: 1000, iva_neto: null, iva_monto: 0 })
  const items_venta = [
    { id: "i1", venta_id: "v1", inventario_id: null, descripcion: "Mano de obra", cantidad: 1, subtotal: 400, costo_unitario_snapshot: null },
    { id: "i2", venta_id: "v1", inventario_id: "inv-1", descripcion: "Módulo", cantidad: 1, subtotal: 600, costo_unitario_snapshot: 350 },
  ]
  const pedir = async (restaurar_stock: boolean) => {
    montar({
      organizations: [{ id: "org-1", zona_horaria: "America/Argentina/Buenos_Aires", ingresos_solo_servicios: true }],
      ventas: [v],
      items_venta,
      devoluciones_venta: [
        devolucion("d1", v, DIC, 600, { items_devolucion: [{ cantidad: 1, subtotal: 600, restaurar_stock, items_venta: items_venta[1] }] }),
      ],
    })
    return (await parseResponse(await resumen(new Request("http://localhost/x?desde=2026-12-01&hasta=2026-12-31")))).body
  }

  it("se devolvió el repuesto: la mano de obra no baja y el costo vuelve con el stock", async () => {
    const { resumen: r, soloServicios } = await pedir(true)
    expect(r).toMatchObject({ totalIngresos: 400, totalNotasCredito: 600 })
    expect(soloServicios).toMatchObject({ servicios: 400, repuestosCobrados: 0, gananciaRepuestos: 0, costoRepuestos: 0 })
  })

  it("el repuesto volvió roto: su costo sigue siendo pérdida", async () => {
    expect((await pedir(false)).soloServicios).toMatchObject({ servicios: 400, repuestosCobrados: 0, gananciaRepuestos: -350 })
  })
})
