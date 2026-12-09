/**
 * Un total guardado en 0 es un dato del cierre (caja sin movimientos, arqueo cuadrado). Las rutas
 * lo trataban como "sin dato" (`x ? parseFloat(x) : ...`): el historial mostraba null y el detalle
 * lo pisaba con el recálculo en vivo.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createGetRequest, parseResponse } from "./helpers"

vi.mock("@/lib/caja-utils", () => ({
  fetchMovimientosDia: vi.fn().mockResolvedValue([]),
  // The live recalculation says something else than what the close stored.
  computeTotales: vi.fn().mockReturnValue({
    totalIngresos: 999,
    totalEgresos: 999,
    totalIngresosEfectivo: 999,
    totalEgresosEfectivo: 999,
  }),
}))

import { GET as listaGet } from "@/app/api/caja/sesiones/route"
import { GET as detalleGet } from "@/app/api/caja/sesiones/[id]/route"

// PostgREST answers a NUMERIC as a JSON number: 0, not "0".
const sesionEnCero = {
  id: "ses-1",
  organization_id: "org-1",
  sucursal_id: null,
  estado: "CERRADA",
  fecha: "2026-11-11",
  saldo_inicial: 0,
  total_ingresos: 0,
  total_egresos: 0,
  total_ingresos_efectivo: 0,
  total_egresos_efectivo: 0,
  conteo_fisico: 0,
  diferencia: 0,
  observaciones_cierre: null,
  usuario_apertura: null,
  usuario_cierre: null,
  opened_at: "2026-11-11T09:00:00Z",
  closed_at: "2026-11-11T20:00:00Z",
}

const EN_CERO = {
  totalIngresos: 0,
  totalEgresos: 0,
  totalIngresosEfectivo: 0,
  totalEgresosEfectivo: 0,
  conteoFisico: 0,
  diferencia: 0,
}

describe("sesiones de caja con totales en 0", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
  })

  it("el historial devuelve 0, no null", async () => {
    mockSupabaseFrom({ sesiones_caja: createChainMock([sesionEnCero]), organizations: createChainMock({}) })

    const { status, body } = await parseResponse(await listaGet(createGetRequest("http://localhost:3000/api/caja/sesiones")))

    expect(status).toBe(200)
    expect(body.sesiones[0]).toMatchObject(EN_CERO)
  })

  it("el detalle devuelve el 0 guardado, no el recálculo en vivo ni null", async () => {
    mockSupabaseFrom({ sesiones_caja: createChainMock(sesionEnCero), organizations: createChainMock({}) })

    const { status, body } = await parseResponse(
      await detalleGet(createGetRequest("http://localhost:3000/api/caja/sesiones/ses-1"), {
        params: Promise.resolve({ id: "ses-1" }),
      })
    )

    expect(status).toBe(200)
    expect(body.sesion).toMatchObject(EN_CERO)
  })

  it("una sesión abierta (totales null) sigue mostrando el recálculo en vivo", async () => {
    const abierta = {
      ...sesionEnCero,
      estado: "ABIERTA",
      closed_at: null,
      total_ingresos: null,
      total_egresos: null,
      total_ingresos_efectivo: null,
      total_egresos_efectivo: null,
      conteo_fisico: null,
      diferencia: null,
    }
    mockSupabaseFrom({ sesiones_caja: createChainMock(abierta), organizations: createChainMock({}) })

    const { body } = await parseResponse(
      await detalleGet(createGetRequest("http://localhost:3000/api/caja/sesiones/ses-1"), {
        params: Promise.resolve({ id: "ses-1" }),
      })
    )

    expect(body.sesion).toMatchObject({ totalIngresos: 999, totalEgresosEfectivo: 999, conteoFisico: null, diferencia: null })
  })
})
