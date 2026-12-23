import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { mockAuthSuccess, mockSupabaseFrom, createChainMock, createGetRequest, parseResponse } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

const orden = { organization_id: "org-1", sucursal_id: null, tipo_dispositivo: "OTRO", dispositivo: "Equipo", tipos_dispositivo: null }

// o1: cobro parcial (la mitad). o2: vieja, sin detalle. o3: factura pagada con IVA.
const TABLAS = {
  facturas: [
    { id: "f1", total: 1210, subtotal: 1000, iva: 210, fecha: "2026-10-10T12:00:00Z", orden_id: "o3", pagos_parciales: [], ordenes_servicio: orden },
  ],
  cobros_orden: [
    { id: "k1", monto: 500, monto_original: null, created_at: "2026-10-05T12:00:00Z", orden_id: "o1", metodo_pago: "EFECTIVO", ordenes_servicio: orden },
    { id: "k2", monto: 800, monto_original: null, created_at: "2026-10-06T12:00:00Z", orden_id: "o2", metodo_pago: "TRANSFERENCIA", ordenes_servicio: orden },
  ],
  ventas: [
    { id: "v1", total: 300, iva_neto: null, iva_monto: 0, metodo_pago: "EFECTIVO", created_at: "2026-10-07T12:00:00Z", pagos_venta: [] },
  ],
  notas_credito: [{ id: "n1", monto: 100, venta_id: "v1", orden_id: null }],
  devoluciones_venta: [],
  ordenes_servicio: [
    {
      id: "o1", presupuesto: null, costo_final: 1000, descuento_cobro: 0, cotizaciones: [],
      servicios_orden: [{ servicio_id: null, nombre: "Service", cantidad: 1, precio_unitario: 600, incluido_en_presupuesto: false }],
      repuestos_orden: [
        { id: "r1", inventario_id: null, nombre: "Filtro", cantidad: 1, precio_unitario: 200, precio_venta_unitario: 300, incluido_en_presupuesto: false },
        { id: "r2", inventario_id: null, nombre: "Aceite", cantidad: 1, precio_unitario: 0, precio_venta_unitario: 100, incluido_en_presupuesto: false },
      ],
    },
    { id: "o2", presupuesto: 800, costo_final: 800, descuento_cobro: 0, cotizaciones: [], servicios_orden: [], repuestos_orden: [] },
    {
      id: "o3", presupuesto: 1210, costo_final: 1210, descuento_cobro: 0, servicios_orden: [], repuestos_orden: [],
      cotizaciones: [{ id: "c1", total: 1210, estado: "ACEPTADA", deleted_at: null, reemplazada_por: null, items_cotizacion: [{ id: "i1", descripcion: "Mano de obra", cantidad: 1, subtotal: 1000 }] }],
    },
  ],
  items_venta: [{ id: "iv1", venta_id: "v1", inventario_id: "inv-1", descripcion: "Bujía", cantidad: 1, subtotal: 300, costo_unitario_snapshot: 150 }],
}

describe("GET /api/reportes/resumen-ingresos — contar como ingreso solo los servicios (457)", () => {
  let GET: any
  beforeEach(async () => {
    vi.clearAllMocks()
    vi.resetModules()
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-10-20T12:00:00Z"))
    GET = (await import("@/app/api/reportes/resumen-ingresos/route")).GET
  })
  afterEach(() => vi.useRealTimers())

  async function pedir(org: Record<string, unknown> | null, orgError: any = null, role = "ADMIN") {
    mockAuthSuccess({ role })
    mockSupabaseFrom({
      ...Object.fromEntries(Object.entries(TABLAS).map(([t, filas]) => [t, createChainMock(filas)])),
      organizations: createChainMock(org, orgError),
    })
    return parseResponse(await GET(createGetRequest("http://localhost/api/reportes/resumen-ingresos?meses=1")))
  }
  const tablasLeidas = () => vi.mocked(supabaseAdmin.from).mock.calls.map(([t]) => t as string)

  it("apagada: la respuesta es exactamente la de siempre y no lee nada más", async () => {
    const { status, body } = await pedir({ zona_horaria: "America/Argentina/Buenos_Aires", ingresos_solo_servicios: false })
    expect(status).toBe(200)
    // Generado con el código anterior a la opción: si cambia, cambió algo para todos.
    expect(body).toMatchInlineSnapshot(`
      {
        "periodo": {
          "desde": "2026-10-01T03:00:00.000Z",
          "hasta": "2026-10-20T12:00:00.000Z",
          "meses": 1,
        },
        "porDispositivo": [
          {
            "cantidad": 3,
            "tipo": "Otro",
            "total": 2300,
          },
        ],
        "porMes": [
          {
            "mes": "oct",
            "mesCompleto": "octubre de 2026",
            "servicios": 2300,
            "total": 2600,
            "ventas": 300,
          },
        ],
        "porMetodoPago": [
          {
            "mes": "oct",
            "mesCompleto": "octubre de 2026",
            "mesKey": "2026-10",
            "metodos": [
              {
                "metodo": "SIN_ESPECIFICAR",
                "monto": 1000,
              },
              {
                "metodo": "EFECTIVO",
                "monto": 800,
              },
              {
                "metodo": "TRANSFERENCIA",
                "monto": 800,
              },
            ],
            "total": 2600,
          },
        ],
        "resumen": {
          "cantidadServicios": 3,
          "cantidadVentas": 1,
          "totalIngresos": 2500,
          "totalIva": 210,
          "totalNotasCredito": 100,
          "totalServicios": 2300,
          "totalVentas": 300,
        },
      }
    `)
    expect(tablasLeidas()).not.toContain("ordenes_servicio")
    expect(tablasLeidas()).not.toContain("items_venta")
  })

  it.each(["42703", "57014"])("si la opción no se puede leer (%s), queda el resumen de siempre", async (code) => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const { status, body } = await pedir(null, { code, message: "error" })
    expect(status).toBe(200)
    expect(body).not.toHaveProperty("soloServicios")
  })

  const ENCENDIDA = { zona_horaria: "America/Argentina/Buenos_Aires", ingresos_solo_servicios: true, vendedores_ven_ingresos: true }

  it("encendida: servicios y repuestos suman el total; el resto no cambia", async () => {
    const { body } = await pedir(ENCENDIDA)
    // o1 paga la mitad: 300 de servicio y 200 de repuestos. o3: 1000 de mano de obra. o2: 800 sin detalle, que son mano de obra.
    // La venta aporta 300 de repuesto y su nota de crédito resta 100.
    expect(body.soloServicios).toMatchObject({ servicios: 2100, repuestosCobrados: 400, repuestosSinCosto: 1 })
    expect(body.soloServicios.servicios + body.soloServicios.repuestosCobrados).toBe(body.resumen.totalIngresos)
    // Filtro: 150 − 100. Bujía: (300 − 150) menos el tercio devuelto (100 − 50). El aceite no tiene costo.
    expect(body.soloServicios.gananciaRepuestos).toBe(150)
    expect(body.soloServicios.porMes).toEqual([
      expect.objectContaining({ servicios: 2100, repuestos: 500 }),
    ])
    const { soloServicios: _, ...resto } = body
    const { body: apagada } = await pedir({ ...ENCENDIDA, ingresos_solo_servicios: false })
    expect(resto).toEqual(apagada)
  })

  it("un VENDEDOR no recibe el costo ni la ganancia", async () => {
    const { status, body } = await pedir(ENCENDIDA, null, "VENDEDOR")
    expect(status).toBe(200)
    expect(body.soloServicios).toHaveProperty("servicios", 2100)
    for (const clave of ["gananciaRepuestos", "costoRepuestos", "repuestosSinCosto"]) {
      expect(body.soloServicios).not.toHaveProperty(clave)
    }
  })
})
