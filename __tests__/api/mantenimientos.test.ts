import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createChainMock, createGetRequest, createPostRequest, mockAuthSuccess, mockSupabaseFrom, parseResponse } from "./helpers"

vi.mock("@/lib/sucursal", async (original) => ({
  ...(await original<typeof import("@/lib/sucursal")>()),
  sucursalParaEscritura: vi.fn().mockResolvedValue("suc-1"),
}))

import { GET, POST } from "@/app/api/mantenimientos/route"
import { DELETE, PATCH, PUT } from "@/app/api/mantenimientos/[id]/route"

const SERVICIO = { id: "s1", nombre: "Mantenimiento mensual", precio: "40000.00", moneda: null, variantes: [], deleted_at: null }
const FILA = {
  id: "m1", organization_id: "org-1", cliente_id: "c1", sucursal_id: "suc-1", servicio_id: "s1", variante: null,
  tipo_dispositivo: "COMPUTADORA", descripcion: "PCs de la oficina", precio_fijo: null, precio_fijo_moneda: null,
  tecnico_id: null, dia_del_mes: 5, cada_meses: 1, proxima_fecha: "2027-01-05", activo: true, aviso_sin_cupo_fecha: null,
  servicios: SERVICIO, clientes: { tipo_precio: "MINORISTA", descuento_pct: null }, tecnico: null,
}
const CUERPO = {
  clienteId: "c1", servicioId: "s1", tipoDispositivo: "COMPUTADORA", descripcion: "PCs de la oficina",
  proximaFecha: "2027-01-05", cadaMeses: 1,
}
const ctx = { params: Promise.resolve({ id: "m1" }) }
const pedido = (method: string, body: unknown) =>
  new Request("http://localhost/api/mantenimientos/m1", { method, body: JSON.stringify(body) })

function preparar(tablas: Record<string, ReturnType<typeof createChainMock>> = {}) {
  const t = {
    mantenimientos: createChainMock(FILA),
    clientes: createChainMock({ id: "c1" }),
    servicios: createChainMock(SERVICIO),
    organizations: createChainMock({ zona_horaria: "America/Argentina/Buenos_Aires" }),
    ordenes_servicio: createChainMock(null),
    users: createChainMock({ id: "t1", rol: "TECNICO", sucursal_id: "suc-1" }),
    ...tablas,
  }
  mockSupabaseFrom(t)
  return t
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ["Date"] })
  // 23:30 del 28/12 en Buenos Aires: en UTC ya es 29.
  vi.setSystemTime(new Date("2026-12-29T02:30:00Z"))
  mockAuthSuccess()
})
afterEach(() => vi.useRealTimers())

describe("/api/mantenimientos", () => {
  it("es solo para administradores", async () => {
    mockAuthSuccess({ role: "VENDEDOR" })
    preparar()
    expect((await GET(createGetRequest("http://localhost/api/mantenimientos?clienteId=c1"))).status).toBe(403)
    expect((await POST(createPostRequest(CUERPO))).status).toBe(403)
    expect((await PUT(pedido("PUT", CUERPO), ctx)).status).toBe(403)
    expect((await PATCH(pedido("PATCH", { activo: false }), ctx)).status).toBe(403)
    expect((await DELETE(pedido("DELETE", {}), ctx)).status).toBe(403)
  })

  it("lista los del cliente, dentro de la organización, con el precio que tendría la orden", async () => {
    const t = preparar({ mantenimientos: createChainMock([{ ...FILA, clientes: { tipo_precio: "MAYORISTA", descuento_pct: 10 } }]) })
    const { status, body } = await parseResponse(await GET(createGetRequest("http://localhost/api/mantenimientos?clienteId=c1")))
    expect(status).toBe(200)
    expect(body.data[0]).toMatchObject({
      id: "m1", servicio: "Mantenimiento mensual", descripcion: "PCs de la oficina", precio: 36000, moneda: null,
      precioFijo: null, diaDelMes: 5, cadaMeses: 1, proximaFecha: "2027-01-05", activo: true,
    })
    expect(t.mantenimientos.eq).toHaveBeenCalledWith("organization_id", "org-1")
    expect(t.mantenimientos.eq).toHaveBeenCalledWith("cliente_id", "c1")
  })

  it("guarda el día elegido aparte de la fecha y en qué moneda está el precio fijo", async () => {
    const t = preparar({ servicios: createChainMock({ ...SERVICIO, moneda: "USD" }) })
    const res = await POST(createPostRequest({ ...CUERPO, proximaFecha: "2027-01-31", precioFijo: 30 }))
    expect(res.status).toBe(201)
    expect(t.mantenimientos.insert).toHaveBeenCalledWith(expect.objectContaining({
      organization_id: "org-1", sucursal_id: "suc-1", cliente_id: "c1", servicio_id: "s1", created_by: "user-1",
      proxima_fecha: "2027-01-31", dia_del_mes: 31, cada_meses: 1, precio_fijo: 30, precio_fijo_moneda: "USD",
    }))
  })

  it("acepta hoy según el taller y rechaza ayer", async () => {
    preparar()
    expect((await POST(createPostRequest({ ...CUERPO, proximaFecha: "2026-12-28" }))).status).toBe(201)
    const { status, body } = await parseResponse(await POST(createPostRequest({ ...CUERPO, proximaFecha: "2026-12-27" })))
    expect(status).toBe(400)
    expect(body.error).toBe("La fecha tiene que ser de hoy en adelante")
  })

  it.each([
    ["una frecuencia que no existe", { cadaMeses: 4 }],
    ["una fecha que no existe", { proximaFecha: "2027-02-30" }],
    ["sin descripción", { descripcion: "  " }],
    ["un precio negativo", { precioFijo: -1 }],
  ])("rechaza %s", async (_caso, cambios) => {
    const t = preparar()
    expect((await POST(createPostRequest({ ...CUERPO, ...cambios }))).status).toBe(400)
    expect(t.mantenimientos.insert).not.toHaveBeenCalled()
  })

  it.each([
    ["cliente", { clientes: createChainMock(null) }, {}],
    ["servicio", { servicios: createChainMock(null) }, {}],
    ["técnico", { users: createChainMock(null) }, { tecnicoId: "ajeno" }],
  ])("no acepta un %s de otro taller", async (_que, tablas, cambios) => {
    const t = preparar(tablas)
    expect((await POST(createPostRequest({ ...CUERPO, ...cambios }))).status).toBe(400)
    expect(t.mantenimientos.insert).not.toHaveBeenCalled()
  })

  it("no acepta un modelo que el servicio no tiene", async () => {
    preparar({ servicios: createChainMock({ ...SERVICIO, variantes: [{ nombre: "Notebook", precio: 10 }] }) })
    expect((await POST(createPostRequest({ ...CUERPO, variante: "Servidor" }))).status).toBe(400)
    expect((await POST(createPostRequest({ ...CUERPO, variante: "Notebook" }))).status).toBe(201)
  })
})

describe("/api/mantenimientos/[id]", () => {
  it("sin fecha en el pedido no la toca: la ficha pudo quedar abierta de antes de que se creara la orden", async () => {
    const t = preparar({ mantenimientos: createChainMock({ ...FILA, dia_del_mes: 31, proxima_fecha: "2027-02-28" }) })
    const { proximaFecha: _, clienteId: __, ...sinFecha } = CUERPO
    expect((await PUT(pedido("PUT", { ...sinFecha, descripcion: "Otra" }), ctx)).status).toBe(200)
    const cambios = t.mantenimientos.update.mock.calls[0][0]
    expect(cambios).toMatchObject({ descripcion: "Otra" })
    expect(cambios).not.toHaveProperty("proxima_fecha")
    expect(cambios).not.toHaveProperty("dia_del_mes")
  })

  it("no deja volver a un día que ya creó su orden, y dice cuál es", async () => {
    const t = preparar({ ordenes_servicio: createChainMock({ codigo_orden: "PC090", numero_orden: 90 }) })
    const { status, body } = await parseResponse(await PUT(pedido("PUT", { ...CUERPO, proximaFecha: "2026-12-28" }), ctx))
    expect(status).toBe(409)
    expect(body.error).toBe("Ese día ya se creó la orden PC090. Elegí otra fecha, o borrá esa orden para que se cree de nuevo.")
    expect(t.mantenimientos.update).not.toHaveBeenCalled()
    expect(t.ordenes_servicio.eq).toHaveBeenCalledWith("mantenimiento_id", "m1")
    expect(t.ordenes_servicio.eq).toHaveBeenCalledWith("mantenimiento_fecha", "2026-12-28")
  })

  it("editar sin cambiar la fecha conserva el día elegido, aunque el mes corto lo haya recortado", async () => {
    const t = preparar({ mantenimientos: createChainMock({ ...FILA, dia_del_mes: 31, proxima_fecha: "2027-02-28" }) })
    expect((await PUT(pedido("PUT", { ...CUERPO, descripcion: "Otra", proximaFecha: "2027-02-28" }), ctx)).status).toBe(200)
    expect(t.mantenimientos.update.mock.calls[0][0]).not.toHaveProperty("dia_del_mes")
    expect(t.mantenimientos.eq).toHaveBeenCalledWith("organization_id", "org-1")
  })

  it("al cambiar la fecha cambia también el día", async () => {
    const t = preparar()
    expect((await PUT(pedido("PUT", { ...CUERPO, proximaFecha: "2027-03-20" }), ctx)).status).toBe(200)
    expect(t.mantenimientos.update).toHaveBeenCalledWith(expect.objectContaining({ dia_del_mes: 20, proxima_fecha: "2027-03-20" }))
  })

  it("deja editar uno atrasado sin obligar a cambiar la fecha", async () => {
    preparar({ mantenimientos: createChainMock({ ...FILA, proxima_fecha: "2026-12-05" }) })
    expect((await PUT(pedido("PUT", { ...CUERPO, proximaFecha: "2026-12-05" }), ctx)).status).toBe(200)
  })

  it("reanudar uno viejo lo lleva a la primera fecha que no pasó", async () => {
    const t = preparar({ mantenimientos: createChainMock({ ...FILA, activo: false, proxima_fecha: "2026-08-05" }) })
    expect((await PATCH(pedido("PATCH", { activo: true }), ctx)).status).toBe(200)
    expect(t.mantenimientos.update).toHaveBeenCalledWith(expect.objectContaining({ activo: true, proxima_fecha: "2027-01-05" }))
  })

  it("pausar no toca la fecha", async () => {
    const t = preparar()
    expect((await PATCH(pedido("PATCH", { activo: false }), ctx)).status).toBe(200)
    expect(t.mantenimientos.update.mock.calls[0][0]).not.toHaveProperty("proxima_fecha")
  })

  it("responde 404 si no es del taller", async () => {
    preparar({ mantenimientos: createChainMock(null) })
    expect((await PUT(pedido("PUT", CUERPO), ctx)).status).toBe(404)
    expect((await PATCH(pedido("PATCH", { activo: false }), ctx)).status).toBe(404)
    expect((await DELETE(pedido("DELETE", {}), ctx)).status).toBe(404)
  })
})
