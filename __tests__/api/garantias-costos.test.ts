// @vitest-environment node
/** GET /api/garantias/costos (tanda C, migración 446). La cuenta de cada reclamo la prueba verify/446_probes.sql. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createChainMock, mockAuthSuccess, mockSupabaseFrom, parseResponse } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"
import { GET } from "@/app/api/garantias/costos/route"
import { GET as resumenIngresos } from "@/app/api/reportes/resumen-ingresos/route"

const RECLAMO = {
  id: "r1", fecha: "2026-12-10T12:00:00Z", estado: "RESUELTO", origen: "REPARACION", causa: "MISMA_FALLA", tipoResolucion: "REINGRESO",
  tecnicoId: "t1", tecnico: "Técnica", repuestos: 80, manoObra: 100, manoObraEstimada: true, cobrado: 0, costo: 180, sinDatos: false,
  proveedores: [{ proveedorId: "p1", proveedor: "Repuestos SA", estado: "ACREDITADO", reclamado: 80, recuperado: 30 }],
}
const PENDIENTE = { id: "x1", reclamoId: "r1", proveedor: "Repuestos SA", descripcion: "Pantalla", estado: "ENVIADO", reclamado: 40, fechaEnvio: "2026-12-12", creado: "2026-12-01T12:00:00Z" }

const cadenas = () => ({
  organizations: createChainMock({ zona_horaria: "America/Argentina/Buenos_Aires" }),
  sucursales: createChainMock({ id: "suc-1" }),
  facturas: createChainMock([
    { id: "f1", total: 1210, subtotal: 1000, fecha: "2026-12-05T12:00:00Z", orden_id: "o1", pagos_parciales: [] },
    // La orden o2 ya tiene un cobro directo: su factura no suma otra vez.
    { id: "f2", total: 700, subtotal: 700, fecha: "2026-12-05T12:00:00Z", orden_id: "o2", pagos_parciales: [] },
  ]),
  cobros_orden: createChainMock([{ id: "c1", monto: 700, created_at: "2026-12-05T12:00:00Z", orden_id: "o2", metodo_pago: "EFECTIVO" }]),
  ventas: createChainMock([{ id: "v1", total: 200, iva_neto: null, created_at: "2026-12-05T12:00:00Z", metodo_pago: "EFECTIVO", pagos_venta: [] }]),
  notas_credito: createChainMock([{ monto: 400 }]),
  devoluciones_venta: createChainMock([]),
})

const pedir = async (qs = "") => parseResponse(await GET(new Request(`http://localhost/api/garantias/costos${qs}`)))
const rpc = () => vi.mocked(supabaseAdmin.rpc)

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ["Date"] })
  // 1 de enero 01:00 UTC = 31 de diciembre 22:00 en Buenos Aires: el mes en curso sigue siendo diciembre.
  vi.setSystemTime(new Date("2027-01-01T01:00:00Z"))
  mockAuthSuccess({ role: "ADMIN" })
  mockSupabaseFrom(cadenas())
  rpc().mockResolvedValue({ data: { reclamos: [RECLAMO], pendientes: [PENDIENTE] }, error: null } as never)
})
afterEach(() => vi.useRealTimers())

describe("GET /api/garantias/costos", () => {
  it.each(["VENDEDOR", "TECNICO"])("%s: 403 y no consulta nada", async (role) => {
    mockAuthSuccess({ role })
    expect((await pedir()).status).toBe(403)
    expect(rpc()).not.toHaveBeenCalled()
  })

  it("bruto, recuperado, neto y % sobre el mismo total que el resumen de ingresos", async () => {
    const { status, body } = await pedir("?sucursal=todas")
    expect(status).toBe(200)
    // 1000 (factura neta) + 700 (cobro) + 200 (venta) - 400 (nota de crédito)
    expect(body.resumen).toMatchObject({ bruto: 180, recuperado: 30, neto: 150, facturado: 1500, porcentaje: 10, estimado: 100 })
    const ingresos = await parseResponse(
      await resumenIngresos(new Request("http://localhost/api/reportes/resumen-ingresos?desde=2026-12-01&hasta=2026-12-31"))
    )
    expect(ingresos.body.resumen.totalIngresos).toBe(body.resumen.facturado)
  })

  it("pide el mes de la organización, no el del servidor, y toda la organización", async () => {
    const { body } = await pedir("?sucursal=todas")
    expect(body.periodo).toMatchObject({ desde: "2026-12-01", hasta: "2026-12-31" })
    expect(rpc()).toHaveBeenCalledWith("costos_garantias", {
      p_org_id: "org-1",
      p_desde: "2026-12-01T03:00:00.000Z",
      p_hasta: "2027-01-01T02:59:59.999Z",
      p_sucursal_id: null,
    })
  })

  it("por sucursal: el costo y lo facturado usan el mismo filtro", async () => {
    const c = cadenas()
    mockSupabaseFrom(c)
    await pedir("?sucursal=suc-1")
    expect(rpc().mock.calls[0][1]).toMatchObject({ p_sucursal_id: "suc-1" })
    expect(c.ventas.eq).toHaveBeenCalledWith("sucursal_id", "suc-1")
  })

  it("una sucursal que no es de la organización: 404", async () => {
    mockSupabaseFrom({ ...cadenas(), sucursales: createChainMock(null) })
    expect((await pedir("?sucursal=ajena")).status).toBe(404)
    expect(rpc()).not.toHaveBeenCalled()
  })

  it("la antigüedad se cuenta desde el envío", async () => {
    expect((await pedir("?sucursal=todas")).body.pendientes[0].dias).toBe(19)
  })

  it("si la base falla: 500, no un costo de cero", async () => {
    rpc().mockResolvedValue({ data: null, error: { message: "x" } } as never)
    expect((await pedir("?sucursal=todas")).status).toBe(500)
  })
})
