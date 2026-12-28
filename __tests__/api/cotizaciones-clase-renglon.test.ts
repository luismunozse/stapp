import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createPostRequest, parseResponse } from "./helpers"

vi.mock("@/lib/subscriptions", () => ({ hasPlanFeature: vi.fn().mockResolvedValue(true) }))
vi.mock("@/lib/audit", () => ({ createAuditLogger: vi.fn(() => ({ update: vi.fn().mockResolvedValue(undefined) })) }))

import { supabaseAdmin } from "@/lib/supabase"
import { POST } from "@/app/api/cotizaciones/route"
import { PUT } from "@/app/api/cotizaciones/[id]/route"
import { POST as REVISAR } from "@/app/api/cotizaciones/[id]/revisar/route"
import { POST as DUPLICAR } from "@/app/api/cotizaciones/[id]/duplicar/route"

const params = { params: Promise.resolve({ id: "cot-1" }) }
const GUARDADO = { id: "it-1", descripcion: "Cambio de embrague", cantidad: 1, precio_unitario: 100, subtotal: 100, clase: "SERVICIO", servicio_id: "s1" }

let cotizaciones: ReturnType<typeof createChainMock>

function tablas(cotizacion: Record<string, unknown> = {}) {
  const items = createChainMock([GUARDADO])
  cotizaciones = createChainMock({
      id: "cot-1", estado: "BORRADOR", tipo: "ORDEN", organization_id: "org-1", created_by: "user-1", orden_id: null,
      numero_cotizacion: "COT-1", total: 100, iva_porcentaje: 0, items_cotizacion: [GUARDADO], ...cotizacion,
  })
  mockSupabaseFrom({
    cotizaciones,
    items_cotizacion: items,
    clientes: createChainMock({ id: "cli-1" }),
    organizations: createChainMock({ zona_horaria: "America/Argentina/Buenos_Aires" }),
    servicios: createChainMock([]),
    inventario: createChainMock([]),
  })
  return () => items.insert.mock.calls[0][0][0]
}

const put = (item: Record<string, unknown>) =>
  PUT(
    new Request("http://localhost/api/cotizaciones/cot-1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: [{ id: "it-1", descripcion: "Cambio de embrague", cantidad: 1, precioUnitario: 100, ...item }] }),
    }),
    params
  )

describe("clase de cada renglón del presupuesto (457)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess()
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: 1, error: null } as any)
  })

  const crear = (item: Record<string, unknown>) =>
    POST(createPostRequest({ clienteId: "cli-1", items: [{ descripcion: "Filtro", cantidad: 1, precioUnitario: 10, ...item }] }))

  it("al crear guarda la marca", async () => {
    const insertado = tablas()
    await crear({ clase: "REPUESTO" })
    expect(insertado().clase).toBe("REPUESTO")
  })

  it("sin marca no escribe la columna", async () => {
    const insertado = tablas()
    await crear({})
    expect(insertado()).not.toHaveProperty("clase")
  })

  it("rechaza una clase desconocida", async () => {
    tablas()
    expect((await parseResponse(await crear({ clase: "OTRA" }))).status).toBe(400)
  })

  it("al editar: la cambia, la saca con null y la conserva si el pedido no la trae", async () => {
    let insertado = tablas()
    await put({ clase: "REPUESTO" })
    expect(insertado().clase).toBe("REPUESTO")
    insertado = tablas()
    await put({ clase: null })
    expect(insertado()).not.toHaveProperty("clase")
    insertado = tablas()
    await put({})
    expect(insertado().clase).toBe("SERVICIO")
  })

  it("al revisar se conserva", async () => {
    const insertado = tablas({ estado: "ACEPTADA" })
    await REVISAR(createPostRequest({}) as any, params as any)
    expect(insertado().clase).toBe("SERVICIO")
  })

  it("al duplicar se conservan la marca y el servicio vinculado", async () => {
    const insertado = tablas()
    await DUPLICAR(createPostRequest({}) as any, params as any)
    expect(insertado()).toMatchObject({ clase: "SERVICIO", servicio_id: "s1" })
  })

  it("al duplicar, un presupuesto con equipo conserva el tipo, el equipo y el checklist", async () => {
    const equipo_snapshot = { marca: "Samsung", modelo: "A10" }
    const checklist_snapshot = { templateId: "tpl-1", valores: {} }
    tablas({ tipo: "PRESUPUESTO", equipo_snapshot, checklist_snapshot })
    await DUPLICAR(createPostRequest({}) as any, params as any)
    expect(cotizaciones.insert.mock.calls[0][0]).toMatchObject({ tipo: "PRESUPUESTO", equipo_snapshot, checklist_snapshot })
  })

  it("al duplicar un pedido del catálogo (sin equipo) la copia queda como ORDEN, que se puede vender", async () => {
    tablas({ tipo: "PRESUPUESTO", origen: "CATALOGO_PUBLICO", equipo_snapshot: null })
    await DUPLICAR(createPostRequest({}) as any, params as any)
    expect(cotizaciones.insert.mock.calls[0][0]).toMatchObject({ tipo: "ORDEN", equipo_snapshot: null })
  })
})
