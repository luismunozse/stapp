import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"
import { mockAuthSuccess, createChainMock, createPostRequest, mockSupabaseFrom, mockSumaLineasOrden, parseResponse } from "./helpers"

vi.mock("@/lib/subscriptions", () => ({
  hasPlanFeature: vi.fn().mockResolvedValue(true),
}))
vi.mock("@/lib/audit", () => ({
  createAuditLogger: vi.fn(() => ({
    create: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
  })),
}))

// El presupuesto de la orden es la suma de sus cotizaciones no rechazadas.
// Este test fija ese comportamiento ANTES del refactor: si se mueve, el
// refactor esta mal, no el test.
describe("PUT /api/cotizaciones/[id] — presupuesto de la orden", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess()
  })

  it("escribe en la orden la suma de las cotizaciones vigentes", async () => {
    const ordenesChain = createChainMock({ id: "orden-1", estado: "PRESUPUESTADO" })
    // "cotizaciones" atiende dos consultas de forma distinta en este mismo
    // PUT: la que trae la fila existente (usa .single(), necesita un objeto
    // con orden_id) y la que suma las vigentes para el recalculo (no usa
    // .single(), necesita un array de {total}). El helper createChainMock
    // solo modela un shape por tabla, así que se pisa .single() para separar
    // ambos casos sin tocar el resto del chain.
    const cotizacionRow = {
      id: "cot-1",
      estado: "BORRADOR",
      tipo: "ORDEN",
      organization_id: "org-1",
      created_by: "user-1",
      iva_porcentaje: 0,
      descuento_global_tipo: "porcentaje",
      descuento_global_valor: 0,
      orden_id: "orden-1",
    }
    const cotizacionesChain = createChainMock([{ total: 100 }, { total: 50 }])
    cotizacionesChain.single = vi.fn().mockResolvedValue({ data: cotizacionRow, error: null })
    mockSupabaseFrom({
      cotizaciones: cotizacionesChain,
      ordenes_servicio: ordenesChain,
      items_cotizacion: createChainMock([]),
      orden_eventos: createChainMock(null),
    })
    mockSumaLineasOrden(150)

    // El item que se edita vale 999, no 150: si la implementación escribiera
    // el total de ESTA cotización (999) en vez de la suma de las vigentes
    // (100 + 50 = 150), el assert de abajo lo detectaría. No cambiar estos
    // números para que "combinen" — la diferencia es lo que hace la prueba.
    const { PUT } = await import("@/app/api/cotizaciones/[id]/route")
    await PUT(
      new Request("http://localhost:3000/api/cotizaciones/cot-1", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [{ descripcion: "X", cantidad: 1, precioUnitario: 999 }],
        }),
      }) as any,
      { params: Promise.resolve({ id: "cot-1" }) } as any
    )

    const escrito = ordenesChain.update.mock.calls.map((c: any[]) => c[0])
    expect(escrito).toContainEqual(
      expect.objectContaining({ presupuesto: 150, costo_final: 150 })
    )
  })

  /** Tablas para tocar un presupuesto de la orden; `errorOrden` hace fallar solo el UPDATE de la orden. */
  function montar(errorOrden: { message: string } | null = null, errorItems: { message: string } | null = null) {
    const cotizaciones = createChainMock([{ total: 100 }])
    cotizaciones.single = vi.fn().mockResolvedValue({
      data: {
        id: "cot-1", estado: "BORRADOR", tipo: "ORDEN", organization_id: "org-1", created_by: "user-1",
        iva_porcentaje: 0, descuento_global_tipo: "porcentaje", descuento_global_valor: 0, orden_id: "orden-1", items_cotizacion: [],
      },
      error: null,
    })
    const ordenes = createChainMock(null, errorOrden)
    ordenes.single = vi.fn().mockResolvedValue({ data: { id: "orden-1", estado: "EN_DIAGNOSTICO", cliente_id: "cli-1" }, error: null })
    const repuestos = createChainMock(null)
    mockSupabaseFrom({
      cotizaciones,
      ordenes_servicio: ordenes,
      repuestos_orden: repuestos,
      items_cotizacion: createChainMock([], errorItems),
      organizations: createChainMock({ zona_horaria: "America/Argentina/Buenos_Aires" }),
      clientes: createChainMock({ id: "cli-1" }),
      inventario: createChainMock([]),
      servicios: createChainMock([]),
      orden_eventos: createChainMock(null),
    })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: 1, error: null } as any)
    mockSumaLineasOrden(150)
    return { cotizaciones, ordenes, repuestos }
  }
  const ctx = { params: Promise.resolve({ id: "cot-1" }) }
  const editar = async (body: unknown) => {
    const { PUT } = await import("@/app/api/cotizaciones/[id]/route")
    return parseResponse(await PUT(createPostRequest(body), ctx))
  }
  const crear = async (items: unknown[]) => {
    const { POST } = await import("@/app/api/cotizaciones/route")
    return parseResponse(await POST(createPostRequest({ ordenId: "orden-1", items })))
  }
  const linea = { descripcion: "Pantalla", cantidad: 1, precioUnitario: 100 }

  it("avisa si el presupuesto se guardó pero la orden quedó con el monto anterior", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    montar({ message: "timeout" })
    expect((await editar({ items: [linea] })).body.aviso).toMatch(/monto de la orden/)

    montar({ message: "timeout" })
    const alta = await crear([linea])
    expect(alta.status).toBe(201)
    expect(alta.body.aviso).toMatch(/monto de la orden/)

    montar({ message: "timeout" })
    const { DELETE } = await import("@/app/api/cotizaciones/[id]/route")
    const baja = await parseResponse(await DELETE(new Request("http://localhost/api/cotizaciones/cot-1", { method: "DELETE" }), ctx))
    expect(baja.status).toBe(200)
    expect(baja.body.aviso).toMatch(/monto de la orden/)
  })

  it("sin error no agrega ningún aviso", async () => {
    montar()
    expect((await editar({ items: [linea] })).body).not.toHaveProperty("aviso")
  })

  it("'Desde repuestos': marca los repuestos como incluidos antes de calcular el monto", async () => {
    const { repuestos } = montar()
    const { status } = await crear([{ ...linea, clase: "REPUESTO", repuestoOrdenId: "r1" }, linea])

    expect(status).toBe(201)
    expect(repuestos.update).toHaveBeenCalledWith({ incluido_en_presupuesto: true })
    expect(repuestos.eq).toHaveBeenCalledWith("orden_id", "orden-1")
    expect(repuestos.in).toHaveBeenCalledWith("id", ["r1"])
    const rpc = vi.mocked(supabaseAdmin.rpc)
    const suma = rpc.mock.calls.findIndex(([fn]) => fn === "suma_lineas_orden")
    expect(repuestos.update.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[suma])
  })

  it("no marca ningún repuesto si el presupuesto no se pudo crear", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const { repuestos } = montar(null, { message: "falló" })
    expect((await crear([{ ...linea, repuestoOrdenId: "r1" }])).status).toBe(500)
    expect(repuestos.update).not.toHaveBeenCalled()
  })

  it("si no se puede marcar, deshace el presupuesto en vez de cobrar dos veces", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const { repuestos, cotizaciones, ordenes } = montar()
    repuestos.then = (ok: any) => Promise.resolve({ data: null, error: { message: "falló" } }).then(ok)
    expect((await crear([{ ...linea, repuestoOrdenId: "r1" }])).status).toBe(500)
    expect(cotizaciones.delete).toHaveBeenCalled()
    expect(ordenes.update).not.toHaveBeenCalled()
  })

  describe("vencimiento por día de la organización", () => {
    // 21:30 del 9/12 en Argentina = 00:30 UTC del 10/12.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] })
      vi.setSystemTime(new Date("2026-12-10T00:30:00.000Z"))
      mockAuthSuccess()
    })
    afterEach(() => vi.useRealTimers())

    it("a la noche acepta que venza hoy y sigue rechazando ayer", async () => {
      montar()
      expect((await editar({ fechaVencimiento: "2026-12-09" })).status).toBe(200)
      montar()
      expect((await editar({ fechaVencimiento: "2026-12-08" })).status).toBe(400)
    })
  })
})
