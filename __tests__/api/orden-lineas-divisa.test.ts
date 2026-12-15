/**
 * Multimoneda S6: repuestos y servicios en divisa en una orden, y "Cambiar cotización".
 * La cotización de la orden (cotizacionParaOrden) y la de la organización se mockean; la
 * conversión y el reintento son los reales.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"
import { NextResponse } from "next/server"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createPostRequest, parseResponse } from "./helpers"

vi.mock("@/lib/currency/orden-divisa.server", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/currency/orden-divisa.server")>()
  return { ...real, cotizacionParaOrden: vi.fn() }
})
vi.mock("@/lib/currency/tipo-cambio.server", () => ({
  cargarConfigMoneda: vi.fn(),
  resolverTipoCambio: vi.fn(),
}))

import { cotizacionParaOrden } from "@/lib/currency/orden-divisa.server"
import { cargarConfigMoneda, resolverTipoCambio } from "@/lib/currency/tipo-cambio.server"
import { POST as postServicio } from "@/app/api/ordenes/[id]/servicios/route"
import { POST as postRepuesto } from "@/app/api/ordenes/[id]/repuestos/route"
import { POST as postCambio } from "@/app/api/ordenes/[id]/cotizacion-cambio/route"

const params = (id: string) => ({ params: Promise.resolve({ id }) })

const COT = { moneda: "USD" as const, tipoCambio: 1700, fuente: "BLUE", unidad: 10 }

function cotizacionOk(c = COT) {
  vi.mocked(cotizacionParaOrden).mockResolvedValue({ ok: true, cotizacion: c })
}

function orden(extra: Record<string, unknown> = {}) {
  return createChainMock({ id: "ord-1", sucursal_id: "suc-1", tecnico_id: null, estado: "EN_REPARACION", ...extra })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthSuccess({ organizationId: "org-1", role: "ADMIN", userId: "u-1" })
})

describe("POST servicios en divisa", () => {
  beforeEach(() => mockSupabaseFrom({ ordenes_servicio: orden() }))

  it("servicio manual en USD: convierte con la cotización de la orden y manda la foto", async () => {
    cotizacionOk()
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({
      data: { success: true, id: "l1", nombre: "MO", cantidad: 1, precio_unitario: 34000, moneda_origen: "USD", precio_origen: 20, tipo_cambio: 1700 },
      error: null,
    } as any)

    const res = await postServicio(
      createPostRequest({ tipo: "manual", nombre: "MO", cantidad: 1, precioUnitario: 20, moneda: "USD" }),
      params("ord-1")
    )
    const { status, body } = await parseResponse(res)
    expect(status).toBe(201)
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith(
      "agregar_servicio_orden",
      expect.objectContaining({
        p_precio_unitario: 34000,
        p_moneda: "USD",
        p_precio_origen: 20,
        p_tipo_cambio: 1700,
        p_tipo_cambio_fuente: "BLUE",
      })
    )
    expect(body.servicio).toMatchObject({ monedaOrigen: "USD", precioOrigen: 20, tipoCambio: 1700 })
  })

  it("si otro request fijó otra cotización, reintenta una vez con la de la orden", async () => {
    cotizacionOk()
    vi.mocked(supabaseAdmin.rpc)
      .mockResolvedValueOnce({ data: { error: "La cotización de la orden cambió", code: "COTIZACION_ORDEN", tipo_cambio: 1800 }, error: null } as any)
      .mockResolvedValueOnce({ data: { success: true, id: "l1", nombre: "MO", cantidad: 1, precio_unitario: 36000 }, error: null } as any)

    const res = await postServicio(
      createPostRequest({ tipo: "manual", nombre: "MO", cantidad: 1, precioUnitario: 20, moneda: "USD" }),
      params("ord-1")
    )
    expect(res.status).toBe(201)
    expect(supabaseAdmin.rpc).toHaveBeenCalledTimes(2)
    expect(vi.mocked(supabaseAdmin.rpc).mock.calls[1][1]).toMatchObject({ p_tipo_cambio: 1800, p_precio_unitario: 36000 })
  })

  it("sin cotización disponible responde el 409 y no llama a la RPC", async () => {
    vi.mocked(cotizacionParaOrden).mockResolvedValue({
      ok: false,
      respuesta: NextResponse.json({ error: "sin cotización", code: "ITEM_EN_DIVISA" }, { status: 409 }),
    })
    const res = await postServicio(
      createPostRequest({ tipo: "manual", nombre: "MO", cantidad: 1, precioUnitario: 20, moneda: "USD" }),
      params("ord-1")
    )
    expect(res.status).toBe(409)
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled()
  })

  it("servicio local no pide cotización", async () => {
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { success: true, id: "l1", precio_unitario: 5000 }, error: null } as any)
    const res = await postServicio(createPostRequest({ tipo: "manual", nombre: "MO", cantidad: 1, precioUnitario: 5000 }), params("ord-1"))
    expect(res.status).toBe(201)
    expect(cotizacionParaOrden).not.toHaveBeenCalled()
    expect(vi.mocked(supabaseAdmin.rpc).mock.calls[0][1]).not.toHaveProperty("p_moneda")
  })
})

describe("POST repuestos en divisa", () => {
  it("repuesto del inventario en USD: precio y costo convertidos", async () => {
    mockSupabaseFrom({
      ordenes_servicio: orden(),
      inventario: createChainMock({ id: "inv-u", nombre: "Pantalla", moneda: "USD", precio_venta: 10, precio_compra: 6 }),
    })
    cotizacionOk()
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { success: true, id: "r1" }, error: null } as any)

    const res = await postRepuesto(
      createPostRequest({ tipo: "inventario", inventarioId: "inv-u", cantidad: 2 }),
      params("ord-1")
    )
    expect(res.status).toBe(201)
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith(
      "add_repuesto_inventario",
      expect.objectContaining({
        p_cantidad: 2,
        p_moneda: "USD",
        p_precio_origen: 10,
        p_tipo_cambio: 1700,
        p_precio_venta_local: 17000,
        p_costo_local: 10200,
      })
    )
  })

  it("repuesto del inventario local: la llamada de siempre", async () => {
    mockSupabaseFrom({
      ordenes_servicio: orden(),
      inventario: createChainMock({ id: "inv-l", nombre: "Pin", moneda: null, precio_venta: 1000, precio_compra: 500 }),
    })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { success: true, id: "r1" }, error: null } as any)
    const res = await postRepuesto(createPostRequest({ tipo: "inventario", inventarioId: "inv-l", cantidad: 1 }), params("ord-1"))
    expect(res.status).toBe(201)
    expect(cotizacionParaOrden).not.toHaveBeenCalled()
    expect(vi.mocked(supabaseAdmin.rpc).mock.calls[0][1]).toEqual({ p_orden_id: "ord-1", p_inventario_id: "inv-l", p_cantidad: 1 })
  })

  it("repuesto manual en USD va por la RPC de divisa", async () => {
    mockSupabaseFrom({ ordenes_servicio: orden() })
    cotizacionOk()
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { success: true, id: "r2" }, error: null } as any)
    const res = await postRepuesto(
      createPostRequest({ tipo: "manual", nombre: "Flex", cantidad: 1, precioUnitario: 3, precioVentaUnitario: 5, moneda: "USD" }),
      params("ord-1")
    )
    expect(res.status).toBe(201)
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith(
      "agregar_repuesto_manual_divisa_orden",
      expect.objectContaining({ p_costo_local: 5100, p_precio_venta_local: 8500, p_precio_origen: 5, p_tipo_cambio: 1700 })
    )
  })

  it("stock insuficiente responde 400", async () => {
    mockSupabaseFrom({
      ordenes_servicio: orden(),
      inventario: createChainMock({ id: "inv-l", nombre: "Pin", moneda: null, precio_venta: 1000, precio_compra: 500 }),
    })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { error: "Stock insuficiente. Disponible: 0" }, error: null } as any)
    const res = await postRepuesto(createPostRequest({ tipo: "inventario", inventarioId: "inv-l", cantidad: 1 }), params("ord-1"))
    expect(res.status).toBe(400)
  })
})

describe("POST cotizacion-cambio", () => {
  const config = { habilitada: true, monedaExtranjera: "USD", monedaLocal: "ARS", redondeoConversion: 10 }

  beforeEach(() => {
    vi.mocked(cargarConfigMoneda).mockResolvedValue({ config, fila: null } as any)
    vi.mocked(resolverTipoCambio).mockResolvedValue({ disponible: true, valor: 1800, fuente: "BLUE", moneda: "USD", en: "", estado: "vivo" })
    mockSupabaseFrom({
      ordenes_servicio: orden({ tipo_cambio: 1700, tipo_cambio_fuente: "BLUE" }),
      repuestos_orden: createChainMock([{ id: "r1", nombre: null, cantidad: 2, precio_origen: 10, precio_venta_unitario: 17000, inventario: { nombre: "Pantalla" } }]),
      servicios_orden: createChainMock([{ id: "s1", nombre: "MO", cantidad: 1, precio_origen: 20, precio_unitario: 34000 }]),
    })
  })

  it("vista previa con la de hoy: antes y después, sin tocar nada", async () => {
    const res = await postCambio(createPostRequest({ modo: "HOY", vistaPrevia: true }), params("ord-1"))
    const { status, body } = await parseResponse(res)
    expect(status).toBe(200)
    expect(body).toMatchObject({ tipoCambioAnterior: 1700, tipoCambio: 1800, subtotalDivisaAnterior: 68000, subtotalDivisaNuevo: 72000, diferencia: 4000 })
    expect(body.lineas.map((l: any) => l.nombre)).toEqual(["Pantalla", "MO"])
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled()
  })

  it("manual sin motivo: 400", async () => {
    const res = await postCambio(createPostRequest({ modo: "MANUAL", tipoCambio: 1750 }), params("ord-1"))
    expect(res.status).toBe(400)
  })

  it("aplica: manda todas las líneas recalculadas desde el origen", async () => {
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { success: true, totalAnterior: 70000, totalNuevo: 74000, lineas: 2 }, error: null } as any)
    const res = await postCambio(createPostRequest({ modo: "MANUAL", tipoCambio: "1750", motivo: "Pactado" }), params("ord-1"))
    const { status, body } = await parseResponse(res)
    expect(status).toBe(200)
    expect(body).toMatchObject({ success: true, tipoCambio: 1750, totalNuevo: 74000 })
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith("recotizar_orden", expect.objectContaining({
      p_tipo_cambio_anterior: 1700,
      p_tipo_cambio_nuevo: 1750,
      p_tipo_cambio_fuente: "MANUAL",
      p_modo: "MANUAL",
      p_motivo: "Pactado",
      p_lineas: [
        { tabla: "repuesto", id: "r1", precio_local: 17500 },
        { tabla: "servicio", id: "s1", precio_local: 35000 },
      ],
    }))
  })

  it("un error de la RPC (líneas cambiaron) sale como 409", async () => {
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { error: "Las líneas cambiaron", code: "LINEAS_CAMBIARON" }, error: null } as any)
    const res = await postCambio(createPostRequest({ modo: "HOY" }), params("ord-1"))
    expect(res.status).toBe(409)
  })

  it("con la función apagada: 409", async () => {
    vi.mocked(cargarConfigMoneda).mockResolvedValue({ config: { ...config, habilitada: false }, fila: null } as any)
    const res = await postCambio(createPostRequest({ modo: "HOY", vistaPrevia: true }), params("ord-1"))
    expect(res.status).toBe(409)
  })
})
