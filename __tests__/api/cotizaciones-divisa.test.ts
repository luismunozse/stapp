// @vitest-environment node
/**
 * Multimoneda S7: presupuestos con líneas en divisa. Alta, edición, "Cambiar cotización" y herencia
 * al duplicar, revisar y convertir. La configuración y la cotización del día se mockean; la
 * conversión es la real.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createPostRequest, parseResponse } from "./helpers"

vi.mock("@/lib/subscriptions", () => ({ hasPlanFeature: vi.fn().mockResolvedValue(true) }))
vi.mock("@/lib/audit", () => ({ createAuditLogger: () => ({ create: vi.fn(), update: vi.fn() }) }))
vi.mock("@/lib/counters", () => ({
  getNextQuoteNumber: vi.fn().mockResolvedValue("COT-9"),
  getNextOrderNumberByType: vi.fn().mockResolvedValue({ codigo: "CEL-001", numero: 1 }),
}))
vi.mock("@/lib/sucursal", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/sucursal")>()),
  sucursalParaEscritura: vi.fn().mockResolvedValue("suc-1"),
  sucursalParaLectura: vi.fn().mockResolvedValue({ verTodas: true, sucursalId: null }),
}))
vi.mock("@/lib/operadores", () => ({ resolveOperador: vi.fn().mockResolvedValue(null) }))
vi.mock("@/lib/onboarding/practica", () => ({
  deletePracticeData: vi.fn().mockResolvedValue(undefined),
  rejectIfPractica: vi.fn().mockResolvedValue(null),
}))
vi.mock("@/lib/caja/sesion-abierta", () => ({ bloqueoCajaCerrada: vi.fn().mockResolvedValue(null) }))
vi.mock("@/lib/currency/tipo-cambio.server", () => ({ cargarConfigMoneda: vi.fn(), resolverTipoCambio: vi.fn() }))

import { cargarConfigMoneda, resolverTipoCambio } from "@/lib/currency/tipo-cambio.server"
import { cotizacionParaOrden } from "@/lib/currency/orden-divisa.server"
import { cargarPedidoParaVenta } from "@/lib/catalogo/pedido-para-venta"
import { POST } from "@/app/api/cotizaciones/route"
import { GET, PUT } from "@/app/api/cotizaciones/[id]/route"
import { POST as postCambio } from "@/app/api/cotizaciones/[id]/cotizacion-cambio/route"
import { POST as postDuplicar } from "@/app/api/cotizaciones/[id]/duplicar/route"
import { POST as postRevisar } from "@/app/api/cotizaciones/[id]/revisar/route"
import { POST as postConvertirOrden } from "@/app/api/cotizaciones/[id]/convertir-orden/route"
import { POST as postConvertirVenta } from "@/app/api/cotizaciones/[id]/convertir-venta/route"

const params = { params: Promise.resolve({ id: "cot-1" }) }
const PRODUCTO_USD = { id: "x-1", nombre: "Pantalla", moneda: "USD", precio_compra: 6 }
const PRODUCTO_LOCAL = { id: "x-2", nombre: "Cable", moneda: null, precio_compra: 500 }
const FECHA = "2026-12-20T12:00:00.000Z"

function configurar(habilitada: boolean, valor: number | null = 1700) {
  vi.mocked(cargarConfigMoneda).mockResolvedValue({
    config: { habilitada, monedaExtranjera: "USD", monedaLocal: "ARS", redondeoConversion: 0, fuente: "BLUE" },
    fila: null,
  } as any)
  vi.mocked(resolverTipoCambio).mockResolvedValue(
    (valor === null ? { disponible: false } : { disponible: true, valor, fuente: "BLUE", moneda: "USD", en: FECHA, estado: "vivo" }) as any
  )
}

const insertado = (chain: any) => chain.insert.mock.calls[0]?.[0]

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthSuccess({ userId: "u-1" })
  vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: 0, error: null } as any)
  configurar(true)
})

// ── Alta ─────────────────────────────────────────────────────────────────────
describe("POST /api/cotizaciones", () => {
  function montar(inventario: object[] = [PRODUCTO_USD]) {
    const cot = createChainMock({ id: "cot-1", items_cotizacion: [] })
    const items = createChainMock([])
    mockSupabaseFrom({
      clientes: createChainMock({ id: "cli-1" }),
      cotizaciones: cot,
      items_cotizacion: items,
      inventario: createChainMock(inventario),
      servicios: createChainMock([]),
      organizations: createChainMock({}),
    })
    return { cot, items }
  }
  const crear = (items: object[], extra: object = {}) =>
    POST(createPostRequest({ clienteId: "cli-1", items, ...extra }))
  const usd = { descripcion: "Pantalla", cantidad: 2, precioUnitario: 1, inventarioId: "x-1", moneda: "USD", precioOrigen: 10 }

  it("producto en USD: el servidor convierte precio y costo e ignora los del cliente", async () => {
    const { cot, items } = montar()
    const res = await crear([{ ...usd, costoUnitario: 6 }], { ivaPorcentaje: 21, tipoCambio: 999 })
    expect(res.status).toBe(201)
    expect(insertado(items)[0]).toMatchObject({
      precio_unitario: 17000, costo_unitario: 10200, subtotal: 34000,
      moneda_origen: "USD", precio_origen: 10, tipo_cambio: 1700,
    })
    expect(insertado(cot)).toMatchObject({
      subtotal: 34000, tipo_cambio: 1700, tipo_cambio_fuente: "BLUE", tipo_cambio_en: FECHA,
    })
    expect(insertado(cot).total).toBeCloseTo(41140, 2)
  })

  it("mezcla: la línea local no lleva foto de origen", async () => {
    const { cot, items } = montar()
    const res = await crear([
      { descripcion: "Mano de obra", cantidad: 1, precioUnitario: 5000, costoUnitario: 100 },
      { descripcion: "Importado", cantidad: 1, precioUnitario: 1, moneda: "USD", precioOrigen: 5, costoUnitario: 3000 },
    ])
    expect(res.status).toBe(201)
    const [local, divisa] = insertado(items)
    expect(local).toMatchObject({ precio_unitario: 5000, costo_unitario: 100 })
    expect(local).not.toHaveProperty("moneda_origen")
    // El costo de una línea manual siempre se carga en moneda local.
    expect(divisa).toMatchObject({ precio_unitario: 8500, costo_unitario: 3000, moneda_origen: "USD" })
    expect(insertado(cot).total).toBe(13500)
  })

  it.each([true, false])("todo en moneda local (función habilitada: %s): mismo guardado de siempre, sin mirar la configuración", async (habilitada) => {
    configurar(habilitada)
    const { cot, items } = montar([PRODUCTO_LOCAL])
    const res = await crear([{ descripcion: "Cable", cantidad: 1, precioUnitario: 900, inventarioId: "x-2" }], { tipoCambio: 1250 })
    expect(res.status).toBe(201)
    expect(cargarConfigMoneda).not.toHaveBeenCalled()
    expect(insertado(cot).tipo_cambio).toBe(1250)
    expect(insertado(cot)).not.toHaveProperty("tipo_cambio_fuente")
    expect(Object.keys(insertado(items)[0]).sort()).toEqual([
      "cantidad", "costo_unitario", "cotizacion_id", "descripcion", "descuento_tipo", "descuento_valor",
      "inventario_id", "precio_unitario", "servicio_id", "subtotal", "tipo_repuesto", "unidad",
    ])
  })

  it("función apagada: el mismo 409 de siempre, y tampoco entra una línea manual en divisa", async () => {
    configurar(false)
    const { cot } = montar()
    const conProducto = await parseResponse(await crear([usd]))
    expect(conProducto).toMatchObject({ status: 409, body: { code: "ITEM_EN_DIVISA" } })
    expect(conProducto.body).not.toHaveProperty("motivo")
    const manual = await parseResponse(await crear([{ descripcion: "X", cantidad: 1, precioUnitario: 1, moneda: "USD", precioOrigen: 5 }]))
    expect(manual).toMatchObject({ status: 409, body: { motivo: "DESHABILITADA" } })
    expect(cot.insert).not.toHaveBeenCalled()
  })

  it("sin cotización: 409 con el motivo y sin guardar", async () => {
    configurar(true, null)
    const { cot } = montar()
    expect(await parseResponse(await crear([usd]))).toMatchObject({ status: 409, body: { code: "ITEM_EN_DIVISA", motivo: "SIN_COTIZACION" } })
    expect(cot.insert).not.toHaveBeenCalled()
  })
})

// ── Edición ──────────────────────────────────────────────────────────────────
const FILA_USD = {
  id: "it-1", descripcion: "Pantalla", cantidad: 1, inventario_id: "x-1", servicio_id: null,
  precio_unitario: "17000.00", costo_unitario: "10200.00", moneda_origen: "USD", precio_origen: "10.00", tipo_cambio: "1700.000000",
}
const FILA_LOCAL = { id: "it-2", descripcion: "Mano de obra", cantidad: 1, inventario_id: null, servicio_id: null, precio_unitario: 5000, costo_unitario: 100, moneda_origen: null }

describe("PUT /api/cotizaciones/[id]", () => {
  function montar(filas: object[], cabecera: object = {}) {
    const cot = createChainMock({
      id: "cot-1", estado: "BORRADOR", tipo: "ORDEN", organization_id: "org-1", orden_id: null,
      items_cotizacion: filas, ...cabecera,
    })
    const items = createChainMock(filas)
    mockSupabaseFrom({
      cotizaciones: cot, items_cotizacion: items,
      inventario: createChainMock([PRODUCTO_USD, PRODUCTO_LOCAL]), servicios: createChainMock([]), organizations: createChainMock({}),
    })
    return { cot, items }
  }
  const conCotizacion = { tipo_cambio: 1700, tipo_cambio_fuente: "BLUE" }
  const editar = (body: object) => PUT(createPostRequest(body), params)
  const actualizado = (chain: any) => chain.update.mock.calls[0][0]
  const lineaUsd = { id: "it-1", descripcion: "Pantalla", cantidad: 3, precioUnitario: 1, inventarioId: "x-1", moneda: "USD", precioOrigen: 10 }

  it("con otra cotización del día, el presupuesto sigue con la suya, también para líneas nuevas", async () => {
    configurar(true, 1900)
    const { cot, items } = montar([FILA_USD], conCotizacion)
    const res = await editar({ items: [lineaUsd, { descripcion: "Extra", cantidad: 1, precioUnitario: 1, moneda: "USD", precioOrigen: 5 }], tipoCambio: 999 })
    expect(res.status).toBe(200)
    expect(resolverTipoCambio).not.toHaveBeenCalled()
    expect(insertado(items)).toMatchObject([
      { precio_unitario: 17000, costo_unitario: 10200, subtotal: 51000, moneda_origen: "USD", precio_origen: 10, tipo_cambio: 1700 },
      { precio_unitario: 8500, moneda_origen: "USD", precio_origen: 5, tipo_cambio: 1700 },
    ])
    expect(actualizado(cot)).toMatchObject({ total: 59500, tipo_cambio: 1700, tipo_cambio_fuente: "BLUE" })
    expect(actualizado(cot)).not.toHaveProperty("tipo_cambio_en")
  })

  it("un cliente que no manda la moneda no pierde la foto de origen", async () => {
    const { items } = montar([FILA_USD], conCotizacion)
    const res = await editar({ items: [{ id: "id-viejo", descripcion: "Pantalla", cantidad: 1, precioUnitario: 17000, inventarioId: "x-1" }] })
    expect(res.status).toBe(200)
    expect(insertado(items)[0]).toMatchObject({ precio_unitario: 17000, moneda_origen: "USD", precio_origen: 10, tipo_cambio: 1700 })
  })

  it("primera línea en divisa de un presupuesto local: fija la cotización de hoy", async () => {
    const { cot, items } = montar([FILA_LOCAL], { tipo_cambio: 1250 })
    const res = await editar({ items: [{ id: "it-2", descripcion: "Mano de obra", cantidad: 1, precioUnitario: 5000, costoUnitario: 100 }, { ...lineaUsd, id: undefined }] })
    expect(res.status).toBe(200)
    expect(insertado(items)[0]).not.toHaveProperty("moneda_origen")
    expect(actualizado(cot)).toMatchObject({ total: 56000, tipo_cambio: 1700, tipo_cambio_fuente: "BLUE", tipo_cambio_en: FECHA })
  })

  it("quitar la última línea en divisa limpia la cotización", async () => {
    const { cot } = montar([FILA_USD, FILA_LOCAL], conCotizacion)
    const res = await editar({ items: [{ id: "it-2", descripcion: "Mano de obra", cantidad: 1, precioUnitario: 5000 }] })
    expect(res.status).toBe(200)
    expect(actualizado(cot)).toMatchObject({ tipo_cambio: null, tipo_cambio_fuente: null, tipo_cambio_en: null })
  })

  it("función apagada: se puede guardar un presupuesto que ya tenía divisa, sin agregarle otra", async () => {
    configurar(false)
    const { items } = montar([FILA_USD], conCotizacion)
    expect((await editar({ items: [lineaUsd] })).status).toBe(200)
    expect(insertado(items)[0]).toMatchObject({ precio_unitario: 17000, moneda_origen: "USD" })

    const otra = montar([FILA_USD], conCotizacion)
    const res = await parseResponse(await editar({ items: [lineaUsd, { descripcion: "X", cantidad: 1, precioUnitario: 1, moneda: "USD", precioOrigen: 5 }] }))
    expect(res).toMatchObject({ status: 409, body: { motivo: "DESHABILITADA" } })
    expect(otra.items.delete).not.toHaveBeenCalled()
  })

  it("todo local: no mira la configuración y guarda las mismas columnas", async () => {
    const { cot, items } = montar([FILA_LOCAL], { tipo_cambio: 1250 })
    expect((await editar({ items: [{ id: "it-2", descripcion: "Mano de obra", cantidad: 1, precioUnitario: 5000 }], tipoCambio: 1300 })).status).toBe(200)
    expect(cargarConfigMoneda).not.toHaveBeenCalled()
    expect(insertado(items)[0]).not.toHaveProperty("moneda_origen")
    expect(actualizado(cot).tipo_cambio).toBe(1300)
    expect(actualizado(cot)).not.toHaveProperty("tipo_cambio_fuente")
  })

  it("el tipo de cambio libre no pisa la cotización de las líneas en divisa", async () => {
    const { cot } = montar([FILA_USD], conCotizacion)
    expect((await editar({ notas: "x", tipoCambio: 999 })).status).toBe(200)
    expect(actualizado(cot)).not.toHaveProperty("tipo_cambio")
  })
})

describe("GET /api/cotizaciones/[id]", () => {
  it("la foto de origen viaja solo en las líneas en divisa", async () => {
    mockSupabaseFrom({ cotizaciones: createChainMock({ id: "cot-1", items_cotizacion: [FILA_USD, FILA_LOCAL] }), organizations: createChainMock({}) })
    const { body } = await parseResponse(await GET(new Request("http://localhost/x"), params))
    expect(body.items[0]).toMatchObject({ monedaOrigen: "USD", precioOrigen: 10, tipoCambio: 1700 })
    expect(body.items[1]).not.toHaveProperty("monedaOrigen")
    expect(body.items[1]).not.toHaveProperty("tipoCambio")
  })
})

// ── Cambiar cotización ───────────────────────────────────────────────────────
describe("POST /api/cotizaciones/[id]/cotizacion-cambio", () => {
  const presupuesto = (extra: object = {}) =>
    mockSupabaseFrom({
      cotizaciones: createChainMock({
        id: "cot-1", estado: "ENVIADA", created_by: "u-1", tipo_cambio: 1700, iva_porcentaje: 21,
        items_cotizacion: [{ ...FILA_USD, cantidad: 2, descuento_tipo: "porcentaje", descuento_valor: 10 }, FILA_LOCAL], ...extra,
      }),
    })
  const cambiar = (body: object) => postCambio(createPostRequest(body), params)

  it("vista previa: total con descuentos e IVA, sin tocar nada", async () => {
    configurar(true, 1800)
    presupuesto()
    const { status, body } = await parseResponse(await cambiar({ modo: "HOY", vistaPrevia: true }))
    expect(status).toBe(200)
    // (2 x 17000 - 10% + 5000) x 1,21 → (2 x 18000 - 10% + 5000) x 1,21
    expect(body).toMatchObject({ moneda: "USD", tipoCambioAnterior: 1700, tipoCambio: 1800, totalAnterior: 43076, totalNuevo: 45254 })
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled()
  })

  it("la de hoy: manda todas las líneas en divisa recalculadas desde el origen", async () => {
    configurar(true, 1800)
    presupuesto()
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { success: true, totalAnterior: 1, totalNuevo: 2, lineas: 1 }, error: null } as any)
    expect((await cambiar({ modo: "HOY" })).status).toBe(200)
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith("recotizar_cotizacion", {
      p_cotizacion_id: "cot-1", p_organization_id: "org-1", p_tipo_cambio_anterior: 1700, p_tipo_cambio_nuevo: 1800,
      p_tipo_cambio_fuente: "BLUE", p_modo: "HOY", p_motivo: null, p_usuario_id: "u-1",
      p_lineas: [{ id: "it-1", precio_local: 18000 }],
    })
  })

  it("manual: exige un valor válido y un motivo", async () => {
    presupuesto()
    expect(await parseResponse(await cambiar({ modo: "MANUAL", tipoCambio: 0, motivo: "x" }))).toMatchObject({ status: 400, body: { code: "COTIZACION_INVALIDA" } })
    expect(await parseResponse(await cambiar({ modo: "MANUAL", tipoCambio: 1750 }))).toMatchObject({ status: 400, body: { code: "MOTIVO" } })
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled()
  })

  it.each([
    [{ estado: "ACEPTADA" }], [{ estado: "RECHAZADA" }], [{ convertida_a_orden_id: "o" }], [{ venta_id: "v" }], [{ reemplazada_por: "r" }],
  ])("congelado %j: 409", async (extra) => {
    presupuesto(extra)
    expect(await parseResponse(await cambiar({ modo: "HOY" }))).toMatchObject({ status: 409, body: { code: "ESTADO" } })
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled()
  })

  it("función apagada, sin líneas en divisa y sin cotización: 409", async () => {
    presupuesto({ items_cotizacion: [FILA_LOCAL] })
    expect(await parseResponse(await cambiar({ modo: "HOY" }))).toMatchObject({ status: 409, body: { code: "SIN_LINEAS" } })
    configurar(true, null)
    presupuesto()
    expect(await parseResponse(await cambiar({ modo: "HOY" }))).toMatchObject({ status: 409, body: { code: "SIN_COTIZACION" } })
    configurar(false)
    expect(await parseResponse(await cambiar({ modo: "HOY" }))).toMatchObject({ status: 409, body: { code: "DESHABILITADA" } })
  })

  it("un técnico no cambia el presupuesto de otro", async () => {
    mockAuthSuccess({ role: "TECNICO", userId: "u-2" })
    presupuesto()
    expect((await cambiar({ modo: "HOY" })).status).toBe(403)
  })

  it("los errores de la base llegan con su código", async () => {
    presupuesto()
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { error: "Las líneas cambiaron", code: "LINEAS_CAMBIARON" }, error: null } as any)
    expect(await parseResponse(await cambiar({ modo: "HOY" }))).toMatchObject({ status: 409, body: { code: "LINEAS_CAMBIARON" } })
  })
})

// ── Herencia ─────────────────────────────────────────────────────────────────
describe("herencia de la cotización", () => {
  const CABECERA = {
    id: "cot-1", numero_cotizacion: "COT-1", organization_id: "org-1", tipo: "ORDEN", estado: "ACEPTADA", total: 17000, subtotal: 17000, iva: 0,
    tipo_cambio: 1700, tipo_cambio_fuente: "BLUE", tipo_cambio_en: FECHA, clientes: { id: "c1", nombre: "Cliente" }, cliente_id: "c1",
  }
  const FOTO = { moneda_origen: "USD", precio_origen: "10.00", tipo_cambio: "1700.000000", precio_unitario: "17000.00", costo_unitario: "10200.00" }
  // Hoy vale otra cosa: ninguna conversión la tiene que consultar.
  beforeEach(() => configurar(true, 1900))

  it.each([["duplicar", postDuplicar], ["revisar", postRevisar]] as const)("%s copia la foto y la cotización", async (_n, ruta) => {
    const cot = createChainMock({ ...CABECERA, items_cotizacion: [FILA_USD, FILA_LOCAL] })
    const items = createChainMock([FILA_USD, FILA_LOCAL])
    mockSupabaseFrom({ cotizaciones: cot, items_cotizacion: items, organizations: createChainMock({}) })
    expect((await ruta(createPostRequest({}), params)).status).toBe(201)
    expect(insertado(cot)).toMatchObject({ tipo_cambio: 1700, tipo_cambio_fuente: "BLUE", tipo_cambio_en: FECHA })
    expect(insertado(items)[0]).toMatchObject(FOTO)
    expect(insertado(items)[1]).not.toHaveProperty("moneda_origen")
    expect(resolverTipoCambio).not.toHaveBeenCalled()
  })

  it("duplicar uno local no copia el tipo de cambio libre (como siempre)", async () => {
    const cot = createChainMock({ ...CABECERA, tipo_cambio_fuente: null, items_cotizacion: [FILA_LOCAL] })
    mockSupabaseFrom({ cotizaciones: cot, items_cotizacion: createChainMock([]), organizations: createChainMock({}) })
    await postDuplicar(createPostRequest({}), params)
    expect(insertado(cot)).not.toHaveProperty("tipo_cambio")
  })

  function montarConversionAOrden(cabecera: object, lineasEnDivisa: number) {
    const cot: any = createChainMock({
      ...CABECERA, tipo: "PRESUPUESTO", convertida_a_orden_id: null,
      equipo_snapshot: { dispositivo: "X", problemaReportado: "Y", tipoDispositivo: "CELULAR" }, ...cabecera,
    })
    cot.update = vi.fn().mockReturnValue(createChainMock([{ id: "cot-1" }]))
    const orden = createChainMock({ id: "ord-1" })
    const items = createChainMock(null, null, lineasEnDivisa)
    mockSupabaseFrom({ cotizaciones: cot, ordenes_servicio: orden, items_cotizacion: items, orden_eventos: createChainMock(null) })
    return { orden, items }
  }

  it("convertir a orden: la orden nace con la cotización del presupuesto", async () => {
    const { orden } = montarConversionAOrden({}, 1)
    expect((await postConvertirOrden(createPostRequest({}), params)).status).toBe(201)
    expect(insertado(orden)).toMatchObject({ presupuesto: 17000, tipo_cambio: 1700, tipo_cambio_fuente: "BLUE" })
    expect(resolverTipoCambio).not.toHaveBeenCalled()
  })

  it("convertir a orden uno local con tipo de cambio libre: la orden no lo recibe ni se consulta nada más", async () => {
    const { orden, items } = montarConversionAOrden({ tipo_cambio: 1250, tipo_cambio_fuente: null }, 0)
    expect((await postConvertirOrden(createPostRequest({}), params)).status).toBe(201)
    expect(insertado(orden)).not.toHaveProperty("tipo_cambio")
    expect(items.select).not.toHaveBeenCalled()
  })

  it("convertir a venta: la línea pasa con la cotización, el importe y el costo del presupuesto", async () => {
    mockSupabaseFrom({
      cotizaciones: createChainMock({ ...CABECERA, items_cotizacion: [FILA_USD, FILA_LOCAL] }),
      ventas: createChainMock([]),
    })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { ventaId: "v-1" }, error: null } as any)
    const res = await postConvertirVenta(
      createPostRequest({ metodoPago: "EFECTIVO", items: [{ cotizacionItemId: "it-1" }, { cotizacionItemId: "it-2" }] }), params
    )
    expect(res.status).toBe(201)
    const [fn, args] = vi.mocked(supabaseAdmin.rpc).mock.calls[0] as [string, any]
    expect(fn).toBe("convertir_cotizacion_venta_atomica")
    expect(args.p_items[0]).toMatchObject({
      precioUnitario: 17000, monedaOrigen: "USD", precioOrigen: 10, tipoCambio: 1700, tipoCambioFuente: "BLUE", costoUnitario: 10200,
    })
    expect(args.p_items[1]).not.toHaveProperty("monedaOrigen")
    expect(resolverTipoCambio).not.toHaveBeenCalled()
  })

  it("una línea nueva en la orden convertida usa la cotización heredada; en otra, la de hoy", async () => {
    const tablas = (heredadas: number) => ({
      ordenes_servicio: createChainMock({ tipo_cambio: 1700, tipo_cambio_fuente: "BLUE" }),
      repuestos_orden: createChainMock(null, null, 0),
      servicios_orden: createChainMock(null, null, 0),
      cotizaciones: createChainMock(null, null, heredadas),
    })
    const pedir = () => cotizacionParaOrden({ ordenId: "o", organizationId: "org-1", moneda: "USD", nombre: "X" })
    mockSupabaseFrom(tablas(1))
    expect(await pedir()).toMatchObject({ ok: true, cotizacion: { tipoCambio: 1700 } })
    mockSupabaseFrom(tablas(0))
    expect(await pedir()).toMatchObject({ ok: true, cotizacion: { tipoCambio: 1900 } })
  })

  it("un pedido del catálogo con líneas en divisa no se cobra en el POS (usaría la cotización de hoy)", async () => {
    const cargar = (filas: object[]) => {
      mockSupabaseFrom({
        cotizaciones: createChainMock({ id: "p", numero_cotizacion: "COT-1", estado: "ENVIADA", origen: "CATALOGO_PUBLICO", items_cotizacion: filas }),
      })
      return cargarPedidoParaVenta("org-1", "p")
    }
    expect(await cargar([FILA_USD])).toMatchObject({ ok: false, status: 409 })
    expect(await cargar([FILA_LOCAL])).toMatchObject({ ok: true })
  })
})
