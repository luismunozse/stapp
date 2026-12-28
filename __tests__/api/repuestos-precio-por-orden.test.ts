import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createPostRequest, parseResponse } from "./helpers"

vi.mock("@/lib/currency/tipo-cambio.server", () => ({
  cargarConfigMoneda: vi.fn().mockResolvedValue({ config: { habilitada: true, monedaLocal: "ARS", monedaExtranjera: "USD", redondeoConversion: 0, fuente: "MANUAL" } }),
  resolverTipoCambio: vi.fn().mockResolvedValue({ disponible: true, valor: 1000, fuente: "MANUAL" }),
}))

import { supabaseAdmin } from "@/lib/supabase"
import { PATCH, POST } from "@/app/api/ordenes/[id]/repuestos/route"

const params = { params: Promise.resolve({ id: "o1" }) }

function tablas({ item = {}, linea = {}, estado = "EN_REPARACION", cliente = null }: { item?: object; linea?: object; estado?: string; cliente?: object | null } = {}) {
  const repuestos = createChainMock({ id: "rep-1", orden_id: "o1", moneda_origen: null, tipo_cambio: null, ...linea }, null, 0)
  const inventario = createChainMock({ id: "inv-1", nombre: "Filtro", moneda: null, precio_venta: 100, precio_compra: 60, ...item })
  mockSupabaseFrom({
    ordenes_servicio: createChainMock({ id: "o1", estado, sucursal_id: "suc-1", tecnico_id: "user-1", clientes: cliente }),
    repuestos_orden: repuestos,
    servicios_orden: createChainMock([], null, 0),
    cotizaciones: createChainMock([], null, 0),
    inventario,
  })
  return { repuestos, inventario }
}
const alta = (extra: object = {}) => POST(createPostRequest({ tipo: "inventario", inventarioId: "inv-1", cantidad: 1, ...extra }), params)
const patch = (body: object) =>
  PATCH(new Request("http://localhost/api/ordenes/o1/repuestos?repuestoId=rep-1", { method: "PATCH", body: JSON.stringify(body) }), params)

describe("precio de venta de un repuesto solo para esta orden", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess()
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { success: true, id: "rep-9" }, error: null } as any)
  })

  it("alta con precio propio: cambia la línea y no el inventario", async () => {
    const { repuestos, inventario } = tablas()
    expect((await alta({ precioVentaUnitario: 180 })).status).toBe(201)
    expect(repuestos.update).toHaveBeenCalledWith({ precio_venta_unitario: 180 })
    expect(repuestos.eq).toHaveBeenCalledWith("id", "rep-9")
    expect(inventario.update).not.toHaveBeenCalled()
  })

  it("alta sin precio propio: igual que antes, sin escrituras de más", async () => {
    const { repuestos } = tablas()
    expect((await alta()).status).toBe(201)
    expect(repuestos.update).not.toHaveBeenCalled()
  })

  it("alta en divisa: el precio propio viaja como precio de origen y se convierte", async () => {
    const { repuestos } = tablas({ item: { moneda: "USD", precio_venta: 10, precio_compra: 6 } })
    expect((await alta({ precioVentaUnitario: 15 })).status).toBe(201)
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith("add_repuesto_inventario", expect.objectContaining({ p_precio_origen: 15, p_precio_venta_local: 15000 }))
    expect(repuestos.update).not.toHaveBeenCalled()
  })

  it("cambia el precio de una línea cargada", async () => {
    const { repuestos } = tablas()
    expect((await patch({ precioVentaUnitario: 250 })).status).toBe(200)
    expect(repuestos.update).toHaveBeenCalledWith({ precio_venta_unitario: 250 })
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled()
  })

  it("línea en divisa: convierte con la cotización que ya tiene la línea", async () => {
    const { repuestos } = tablas({ linea: { moneda_origen: "USD", tipo_cambio: "1200" } })
    expect((await patch({ precioVentaUnitario: 20 })).status).toBe(200)
    expect(repuestos.update).toHaveBeenCalledWith({ precio_origen: 20, precio_venta_unitario: 24000 })
  })

  it.each(["TECNICO", "VENDEDOR"])("%s no puede cambiar el precio de una línea cargada", async (role) => {
    mockAuthSuccess({ role, sucursalId: "suc-1" })
    const { repuestos } = tablas()
    const res = await patch({ precioVentaUnitario: 250 })
    expect(res.status).toBe(403)
    expect((await parseResponse(res)).body.error).toMatch(/solo un administrador/i)
    expect(repuestos.update).not.toHaveBeenCalled()
  })

  it.each(["TECNICO", "VENDEDOR"])("%s no puede agregar un producto del inventario con otro precio", async (role) => {
    mockAuthSuccess({ role, sucursalId: "suc-1" })
    const { repuestos } = tablas()
    expect((await alta({ precioVentaUnitario: 180 })).status).toBe(403)
    // Se rechaza antes de reservar stock.
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled()
    expect(repuestos.update).not.toHaveBeenCalled()
  })

  it.each(["TECNICO", "VENDEDOR"])("%s sigue agregando repuestos, y a uno manual le pone precio", async (role) => {
    mockAuthSuccess({ role, sucursalId: "suc-1" })
    const { repuestos } = tablas()
    expect((await alta()).status).toBe(201)
    const manual = { tipo: "manual", nombre: "Junta", cantidad: 1, precioUnitario: 50, precioVentaUnitario: 90 }
    expect((await POST(createPostRequest(manual), params)).status).toBe(201)
    expect(repuestos.insert).toHaveBeenCalledWith(expect.objectContaining({ precio_venta_unitario: 90 }))
  })

  it("rechaza un precio negativo, una línea de otra orden y una orden cerrada", async () => {
    let t = tablas()
    expect((await patch({ precioVentaUnitario: -1 })).status).toBe(400)
    t = tablas({ linea: { orden_id: "o2" } })
    expect((await patch({ precioVentaUnitario: 10 })).status).toBe(404)
    mockAuthSuccess({ role: "VENDEDOR", sucursalId: "suc-1" })
    t = tablas({ estado: "ENTREGADO" })
    expect((await patch({ precioVentaUnitario: 10 })).status).toBe(403)
    expect(t.repuestos.update).not.toHaveBeenCalled()
  })
})

describe("repuesto del inventario en la orden de un cliente mayorista", () => {
  // Como llega de la base: NUMERIC viene en texto.
  const mayorista = { tipo_precio: "MAYORISTA", descuento_pct: "15.00" }

  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess()
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { success: true, id: "rep-9" }, error: null } as any)
  })

  it.each(["ADMIN", "TECNICO", "VENDEDOR"])("%s: entra con el descuento sin mandar precio", async (role) => {
    mockAuthSuccess({ role, sucursalId: "suc-1" })
    const { repuestos, inventario } = tablas({ cliente: mayorista })
    expect((await alta()).status).toBe(201)
    expect(repuestos.update).toHaveBeenCalledWith({ precio_venta_unitario: 85 })
    expect(inventario.update).not.toHaveBeenCalled()
  })

  it("el precio que pone el administrador gana, aunque sea el de lista", async () => {
    const { repuestos } = tablas({ cliente: mayorista })
    expect((await alta({ precioVentaUnitario: 100 })).status).toBe(201)
    expect(repuestos.update).toHaveBeenCalledWith({ precio_venta_unitario: 100 })
  })

  it("en divisa el descuento va sobre el precio de origen", async () => {
    const { repuestos } = tablas({ cliente: mayorista, item: { moneda: "USD", precio_venta: 10, precio_compra: 6 } })
    expect((await alta()).status).toBe(201)
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith("add_repuesto_inventario", expect.objectContaining({ p_precio_origen: 8.5, p_precio_venta_local: 8500 }))
    expect(repuestos.update).not.toHaveBeenCalled()
  })

  it("uno manual queda con el precio escrito", async () => {
    const { repuestos } = tablas({ cliente: mayorista })
    const manual = { tipo: "manual", nombre: "Junta", cantidad: 1, precioUnitario: 50, precioVentaUnitario: 90 }
    expect((await POST(createPostRequest(manual), params)).status).toBe(201)
    expect(repuestos.insert).toHaveBeenCalledWith(expect.objectContaining({ precio_venta_unitario: 90 }))
  })

  it("un cliente común no cambia el precio", async () => {
    const { repuestos } = tablas({ cliente: { tipo_precio: "MINORISTA", descuento_pct: null } })
    expect((await alta()).status).toBe(201)
    expect(repuestos.update).not.toHaveBeenCalled()
  })
})
