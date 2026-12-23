// @vitest-environment node
/** ENTREGADO_SIN_COBRO es una orden cerrada: no se muestra como trabajo en curso ni vencido. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { mockAuthSuccess, mockSupabaseFrom, createChainMock, createGetRequest, parseResponse } from "./helpers"
import { ESTADOS_SIN_VENCIMIENTO_IN } from "@/lib/ordenes/vencimiento"

import { GET as kioscoGet } from "@/app/api/public/kiosco/[token]/route"
import { GET as compromisosGet } from "@/app/api/ordenes/compromisos/route"
import { GET as insightsGet } from "@/app/api/tecnicos/[id]/insights/route"

describe("órdenes entregadas sin cobro", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN" })
  })
  afterEach(() => vi.useRealTimers())

  it("la pantalla del local no las muestra", async () => {
    const ordenes = createChainMock([])
    mockSupabaseFrom({
      kiosk_tokens: createChainMock({ id: "k", name: "TV", config: {}, organization_id: "org-1", organizations: {} }),
      ordenes_servicio: ordenes,
    })

    const res = await kioscoGet(createGetRequest(), { params: Promise.resolve({ token: "tok" }) })

    expect(res.status).toBe(200)
    expect(ordenes.not).toHaveBeenCalledWith("estado", "in", expect.stringContaining('"ENTREGADO_SIN_COBRO"'))
  })

  it("los compromisos no las cuentan", async () => {
    const ordenes = createChainMock([])
    mockSupabaseFrom({ ordenes_servicio: ordenes })

    await compromisosGet(createGetRequest())

    expect(ESTADOS_SIN_VENCIMIENTO_IN).toContain("ENTREGADO_SIN_COBRO")
    expect(ordenes.not).toHaveBeenCalledWith("estado", "in", ESTADOS_SIN_VENCIMIENTO_IN)
  })

  // Dos zonas a propósito: con una sola, la prueba pasaría por casualidad en una PC con esa hora.
  it.each([
    ["America/Argentina/Buenos_Aires", "2026-12-11T01:00:00.000Z"], // 22:00 del 10
    ["Europe/Madrid", "2026-12-09T23:30:00.000Z"], // 00:30 del 10
  ])("los compromisos se ordenan por el día del taller (%s)", async (zona, now) => {
    vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] })
    const orden = (id: string, dia: string) => ({ id, estado: "RECIBIDO", fecha_prometida: `${dia}T12:00:00.000Z` })
    mockSupabaseFrom({
      organizations: createChainMock({ zona_horaria: zona }),
      ordenes_servicio: createChainMock([orden("ayer", "2026-12-09"), orden("hoy", "2026-12-10"), orden("maniana", "2026-12-11")]),
    })

    const { body } = await parseResponse(await compromisosGet(createGetRequest()))

    expect(body.ordenes.map((o: { urgencia: string }) => o.urgencia)).toEqual(["vencida", "hoy", "futuro"])
    expect(body).toMatchObject({ totalVencidas: 1, totalHoy: 1, totalUrgentes: 2 })
  })

  it("el resumen del técnico no las suma a las activas", async () => {
    const orden = (id: string, estado: string) => ({
      id, estado, fecha_ingreso: "2026-12-01T12:00:00Z", fecha_completado: null, fecha_prometida: null,
      costo_final: 0, es_reingreso: false, repuestos_orden: [],
    })
    mockSupabaseFrom({
      users: createChainMock({ id: "t1", nombre: "Ana" }),
      ordenes_servicio: createChainMock([orden("o1", "RECIBIDO"), orden("o2", "ENTREGADO_SIN_COBRO"), orden("o3", "SIN_FALLA_DETECTADA")]),
    })

    const res = await insightsGet(new Request("http://localhost/api/tecnicos/t1/insights"), { params: Promise.resolve({ id: "t1" }) })
    const { body } = await parseResponse(res)

    expect(body.totales).toMatchObject({ totalOrdenes: 3, activas: 1 })
  })
})
