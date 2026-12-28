// @vitest-environment node
/**
 * Tanda B de garantías (migración 445): la unidad reclamada y resolver un
 * reclamo de venta por cambio o reintegro. Lo que pasa adentro de la base
 * (stock, caja, cuenta corriente) lo prueba verify/445_probes.sql; acá,
 * permisos, alcance, validación, qué se le pide a la base y qué se responde.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, parseResponse } from "./helpers"
import { montarTaller, ORG, S1, S2 } from "./garantias-reclamos-fixture"

const auditoria = vi.hoisted(() => ({ create: vi.fn(async () => undefined) }))
vi.mock("@/lib/counters", () => ({
  getNextOrderNumberByType: vi.fn(async () => ({ codigo: "CEL099", numero: 99 })),
}))
vi.mock("@/lib/audit", () => ({ createAuditLogger: vi.fn(() => auditoria) }))
vi.mock("@/lib/notifications/queue", () => ({ queueNotification: vi.fn(async () => undefined) }))
vi.mock("@/lib/webhooks/dispatcher", () => ({ emitWebhookEvent: vi.fn(async () => undefined) }))

import { POST as registrar, GET as leer } from "@/app/api/garantias/reclamos/route"
import { PUT as decidir } from "@/app/api/garantias/reclamos/[id]/route"
import { GET as leerOpciones } from "@/app/api/garantias/reclamos/[id]/opciones/route"
import { GET as leerUnidades } from "@/app/api/garantias/venta/[id]/unidades/route"
import { supabaseAdmin } from "@/lib/supabase"
import { emitWebhookEvent } from "@/lib/webhooks/dispatcher"

const ADMIN = { role: "ADMIN", userId: "admin-1", sucursalId: S1 }
const VENDEDOR = { role: "VENDEDOR", userId: "vend-1", sucursalId: S1 }
const DE_OTRA_SUCURSAL = { role: "VENDEDOR", userId: "vend-2", sucursalId: S2 }
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const json = (method: string, body: unknown) =>
  new Request("http://localhost/api/x", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
const GET = () => new Request("http://localhost/api/x")

const como = (auth: typeof ADMIN) => mockAuthSuccess({ ...auth, organizationId: ORG })
const registrarVenta = async (auth: typeof ADMIN, body: Record<string, unknown> = {}) => {
  como(auth)
  return parseResponse(
    await registrar(json("POST", { origen: "VENTA", garantiaId: "gv-1", descripcion: "No enciende", causa: "FALLA_NUEVA", ...body }))
  )
}
const decidirR = async (auth: typeof ADMIN, resolucion: Record<string, unknown>, mas: Record<string, unknown> = {}) => {
  como(auth)
  return parseResponse(await decidir(json("PUT", { accion: "aceptar", resolucion, ...mas }), ctx("r1")))
}
const opciones = async (auth: typeof ADMIN) => {
  como(auth)
  return parseResponse(await leerOpciones(GET(), ctx("r1")))
}
const unidades = async (auth: typeof ADMIN) => {
  como(auth)
  return parseResponse(await leerUnidades(GET(), ctx("gv-1")))
}

const RECLAMO = { id: "r1", garantia_venta_id: "gv-1", descripcion: "No enciende", estado: "PENDIENTE", cantidad: 1 }
const VENDIDA = { id: "s1", numero_serie: "SN-1", venta_id: "ven-1", estado: "VENDIDO" }
const VENDIDA_2 = { id: "s2", numero_serie: "SN-2", venta_id: "ven-1", estado: "GARANTIA_ACTIVA" }
const LIBRE = { id: "s9", numero_serie: "SN-9", venta_id: null, estado: "DISPONIBLE" }

const rpc = () => vi.mocked(supabaseAdmin.rpc)
const rpcResponde = (data: unknown, error: unknown = null) => rpc().mockResolvedValue({ data, error } as never)

beforeEach(() => {
  vi.clearAllMocks()
  rpc().mockReset()
})

describe("qué unidad se reclama", () => {
  it("sin series: la cantidad que el cliente tiene, 1 por defecto", async () => {
    const db = montarTaller({ cantidadVendida: 3, devueltas: 1 })
    expect((await unidades(VENDEDOR)).body).toEqual({ series: [], disponible: 2 })
    expect((await registrarVenta(VENDEDOR)).status).toBe(201)
    expect(db.tablas.reclamos_garantia[0]).toMatchObject({ cantidad: 1, serie_id: null })
  })

  it("más unidades de las que tiene: 400 y nada escrito", async () => {
    const db = montarTaller({ cantidadVendida: 3, devueltas: 1 })
    const r = await registrarVenta(VENDEDOR, { cantidad: 3 })
    expect(r.status).toBe(400)
    expect(r.body.code).toBe("CANTIDAD_INVALIDA")
    expect(db.escrituras).toHaveLength(0)
    expect((await registrarVenta(VENDEDOR, { cantidad: 2 })).status).toBe(201)
    expect(db.tablas.reclamos_garantia[0].cantidad).toBe(2)
  })

  it("con series: hay que elegir una de esta venta", async () => {
    const db = montarTaller({ cantidadVendida: 2, series: [VENDIDA, VENDIDA_2, LIBRE] })
    expect((await unidades(VENDEDOR)).body.series).toEqual([
      { id: "s1", numero: "SN-1" },
      { id: "s2", numero: "SN-2" },
    ])
    expect((await registrarVenta(VENDEDOR)).body.code).toBe("SERIE_REQUERIDA")
    expect((await registrarVenta(VENDEDOR, { serieId: "s9" })).body.code).toBe("SERIE_INVALIDA")
    expect(db.escrituras).toHaveLength(0)
    expect((await registrarVenta(VENDEDOR, { serieId: "s2" })).status).toBe(201)
    expect(db.tablas.reclamos_garantia[0]).toMatchObject({ serie_id: "s2", cantidad: 1 })
  })

  it("todo devuelto: 409", async () => {
    montarTaller({ devueltas: 1 })
    expect((await registrarVenta(VENDEDOR)).body.code).toBe("UNIDAD_NO_DISPONIBLE")
  })

  it("la línea de tiempo muestra la serie reclamada", async () => {
    montarTaller({ series: [VENDIDA], reclamos: [{ ...RECLAMO, serie_id: "s1" }] })
    como(VENDEDOR)
    const { body } = await parseResponse(await leer(new Request("http://localhost/api/garantias/reclamos?ventaId=ven-1")))
    expect(body.garantias[0].reclamos[0]).toMatchObject({ unidad: { numeroSerie: "SN-1", cantidad: 1 }, tipoResolucion: null })
  })

  it("las unidades de una venta de otra sucursal no se ven", async () => {
    montarTaller()
    expect((await unidades(DE_OTRA_SUCURSAL)).status).toBe(404)
  })
})

describe("opciones para resolver (solo ADMIN)", () => {
  it("VENDEDOR: 403", async () => {
    montarTaller({ reclamos: [RECLAMO] })
    expect((await opciones(VENDEDOR)).status).toBe(403)
  })

  it("una reparación no tiene opciones: 400", async () => {
    montarTaller({ reclamos: [{ id: "r1", garantia_id: "gar-1", descripcion: "x", estado: "PENDIENTE" }] })
    expect((await opciones(ADMIN)).body.code).toBe("RESOLUCION_INVALIDA")
  })

  it("lo reservado no cuenta para el cambio; el reintegro es lo que vale la unidad", async () => {
    montarTaller({ cantidadVendida: 2, producto: { stock: 3, stock_reservado: 2 }, reclamos: [RECLAMO] })
    const { body } = await opciones(ADMIN)
    expect(body.bloqueo).toBeNull()
    expect(body.cambio).toEqual({ disponible: 1, llevaSerie: false, series: [], motivo: null })
    expect(body.reintegro).toEqual({ valor: 1000, aplicadoDeuda: 0, reembolso: 1000, tieneCliente: true })
  })

  it("sin stock libre no se puede cambiar", async () => {
    montarTaller({ producto: { stock: 2, stock_reservado: 2 }, reclamos: [RECLAMO] })
    expect((await opciones(ADMIN)).body.cambio.motivo).toBe("No hay stock para el cambio.")
  })

  it("venta fiada: primero se descuenta la deuda", async () => {
    montarTaller({ venta: { monto_abonado: 300 }, reclamos: [RECLAMO] })
    expect((await opciones(ADMIN)).body.reintegro).toMatchObject({ valor: 1000, aplicadoDeuda: 700, reembolso: 300 })
  })

  it("con series ofrece solo las disponibles, y las vendidas para elegir la que falló", async () => {
    montarTaller({ series: [VENDIDA, LIBRE], producto: { trackea_series: true }, reclamos: [RECLAMO] })
    const { body } = await opciones(ADMIN)
    expect(body.cambio.series).toEqual([{ id: "s9", numero: "SN-9" }])
    expect(body.seriesVendidas).toEqual([{ id: "s1", numero: "SN-1" }])
  })

  it("venta anulada o unidad ya devuelta: bloqueado y sin plata", async () => {
    montarTaller({ ventaAnulada: true, reclamos: [RECLAMO] })
    expect((await opciones(ADMIN)).body).toMatchObject({ bloqueo: "La venta está anulada.", reintegro: { valor: 0 } })
    montarTaller({ devueltas: 1, reclamos: [RECLAMO] })
    expect((await opciones(ADMIN)).body.bloqueo).toBe("El cliente ya devolvió esas unidades.")
  })
})

describe("cambio", () => {
  const OK = { ventaId: "ven-1", movimientoId: "mov-1", cantidad: 1, numeroSerieReemplazo: "SN-9", costoReemplazo: 400 }

  it("VENDEDOR no resuelve: 403 y no se llama a la base", async () => {
    montarTaller({ reclamos: [RECLAMO] })
    expect((await decidirR(VENDEDOR, { tipo: "CAMBIO" })).status).toBe(403)
    expect(rpc()).not.toHaveBeenCalled()
  })

  it("pide el cambio con la organización y el usuario de la sesión, y devuelve el aviso para el cliente", async () => {
    const db = montarTaller({ reclamos: [RECLAMO] })
    rpcResponde(OK)
    const r = await decidirR(ADMIN, { tipo: "CAMBIO", serieFalladaId: "s1", serieReemplazoId: "s9" }, { causa: "FALLA_NUEVA" })
    expect(r.status).toBe(200)
    expect(rpc()).toHaveBeenCalledTimes(1)
    expect(rpc()).toHaveBeenCalledWith("resolver_reclamo_venta_cambio", {
      p_org_id: ORG,
      p_reclamo_id: "r1",
      p_user_id: "admin-1",
      p_serie_fallada_id: "s1",
      p_serie_reemplazo_id: "s9",
      p_causa: "FALLA_NUEVA",
    })
    expect(r.body.orden).toBeNull()
    expect(r.body.avisoCliente.texto).toContain("Te lo cambiamos por otro igual (serie SN-9), sin cargo.")
    expect(r.body.avisoCliente.whatsappUrl).toMatch(/^https:\/\/(wa\.me|api\.whatsapp\.com)\//)
    // Todo pasa adentro de la función: la ruta no escribe ni crea una orden ni una venta.
    expect(db.escrituras).toHaveLength(0)
    expect(db.tablas.ventas).toHaveLength(1)
    expect(emitWebhookEvent).not.toHaveBeenCalled()
    expect(auditoria.create).toHaveBeenCalledWith("movimientos_inventario", "mov-1", expect.objectContaining({ reclamo_id: "r1" }))
  })

  it.each([
    ["STOCK_INSUFICIENTE: No hay stock para el cambio.", 409, "STOCK_INSUFICIENTE"],
    ["RECLAMO_YA_DECIDIDO: Ese reclamo ya se decidió.", 409, "RECLAMO_YA_DECIDIDO"],
    ["SERIE_REEMPLAZO_REQUERIDA: Elegí la serie que entregás.", 400, "SERIE_REEMPLAZO_REQUERIDA"],
    ["RECLAMO_NO_ENCONTRADO: Reclamo no encontrado.", 404, "RECLAMO_NO_ENCONTRADO"],
  ])("el error de la base %s llega con su texto", async (message, status, code) => {
    montarTaller({ reclamos: [RECLAMO] })
    rpcResponde(null, { code: "P0001", message })
    const r = await decidirR(ADMIN, { tipo: "CAMBIO" })
    expect(r.status).toBe(status)
    expect(r.body).toMatchObject({ code, error: message.split(": ")[1] })
    expect(auditoria.create).not.toHaveBeenCalled()
  })

  it("sin la migración aplicada: 503, no un cambio a medias", async () => {
    montarTaller({ reclamos: [RECLAMO] })
    rpcResponde(null, { code: "PGRST202", message: "Could not find the function" })
    expect((await decidirR(ADMIN, { tipo: "CAMBIO" })).status).toBe(503)
  })

  it("un error inesperado no muestra el texto de la base", async () => {
    montarTaller({ reclamos: [RECLAMO] })
    rpcResponde(null, { code: "XX000", message: "relation interna" })
    const r = await decidirR(ADMIN, { tipo: "CAMBIO" })
    expect(r.status).toBe(500)
    expect(JSON.stringify(r.body)).not.toContain("relation interna")
  })

  it("una reparación no se cambia ni se reintegra: 400 y la base no se toca", async () => {
    montarTaller({ reclamos: [{ id: "r1", garantia_id: "gar-1", descripcion: "x", estado: "PENDIENTE" }] })
    for (const tipo of ["CAMBIO", "REINTEGRO"]) {
      expect((await decidirR(ADMIN, { tipo, metodoReembolso: tipo === "REINTEGRO" ? "EFECTIVO" : undefined })).body.code).toBe("RESOLUCION_INVALIDA")
    }
    expect(rpc()).not.toHaveBeenCalled()
  })

  it("un reclamo ya resuelto o de otra organización no llega a la base", async () => {
    montarTaller({ reclamos: [{ ...RECLAMO, estado: "RESUELTO" }] })
    expect((await decidirR(ADMIN, { tipo: "CAMBIO" })).status).toBe(409)
    montarTaller({ reclamos: [{ ...RECLAMO, organization_id: "org-otra" }] })
    expect((await decidirR(ADMIN, { tipo: "CAMBIO" })).status).toBe(404)
    expect(rpc()).not.toHaveBeenCalled()
  })

  it("si falla la auditoría, el cambio ya hecho no se muestra como error", async () => {
    montarTaller({ reclamos: [RECLAMO] })
    rpcResponde(OK)
    auditoria.create.mockRejectedValueOnce(new Error("x"))
    expect((await decidirR(ADMIN, { tipo: "CAMBIO" })).status).toBe(200)
  })
})

describe("reintegro", () => {
  const OK = {
    id: "dev-9",
    numero: "D-9",
    tipo: "TOTAL",
    ventaId: "ven-1",
    montoDevolucion: 1000,
    montoAplicadoDeuda: 0,
    montoReembolso: 1000,
    metodoReembolso: "EFECTIVO",
  }

  it("un solo llamado a la base: el egreso de caja no se registra otra vez desde la ruta", async () => {
    const db = montarTaller({ reclamos: [RECLAMO] })
    rpcResponde(OK)
    const r = await decidirR(ADMIN, { tipo: "REINTEGRO", metodoReembolso: "EFECTIVO" })
    expect(r.status).toBe(200)
    expect(rpc().mock.calls.map((c) => c[0])).toEqual(["resolver_reclamo_venta_reintegro"])
    expect(rpc().mock.calls[0][1]).toMatchObject({ p_org_id: ORG, p_metodo_reembolso: "EFECTIVO", p_user_id: "admin-1" })
    expect(db.escrituras).toHaveLength(0)
    expect(r.body.avisoCliente.texto).toMatch(/Te reintegramos \$\s?1\.000/)
    expect(emitWebhookEvent).toHaveBeenCalledWith(ORG, "venta.devolucion", expect.objectContaining({ id: "dev-9", montoDevolucion: 1000 }))
    expect(auditoria.create).toHaveBeenCalledWith("devoluciones_venta", "dev-9", expect.objectContaining({ reclamo_id: "r1" }))
  })

  it("si solo bajó la deuda, el aviso no dice que se le devolvió plata", async () => {
    montarTaller({ reclamos: [RECLAMO] })
    rpcResponde({ ...OK, montoAplicadoDeuda: 1000, montoReembolso: 0, metodoReembolso: null })
    const { body } = await decidirR(ADMIN, { tipo: "REINTEGRO" })
    expect(body.avisoCliente.texto).toContain("Descontamos su valor de lo que tenías pendiente de pago.")
    expect(body.avisoCliente.texto).not.toContain("reintegramos")
  })

  it("a cuenta corriente sin cliente: 400 con un texto claro", async () => {
    montarTaller({ reclamos: [RECLAMO] })
    rpcResponde(null, { code: "P0001", message: "Para devolver a cuenta corriente la venta tiene que tener un cliente" })
    const r = await decidirR(ADMIN, { tipo: "REINTEGRO", metodoReembolso: "CUENTA_CORRIENTE" })
    expect(r.status).toBe(400)
    expect(r.body.code).toBe("VENTA_SIN_CLIENTE")
  })

  it("un medio que no existe no llega a la base", async () => {
    montarTaller({ reclamos: [RECLAMO] })
    expect((await decidirR(ADMIN, { tipo: "REINTEGRO", metodoReembolso: "BITCOIN" })).status).toBe(400)
    expect(rpc()).not.toHaveBeenCalled()
  })
})

it("re-ingreso explícito de una venta: sigue creando la orden, con la serie que volvió", async () => {
  const db = montarTaller({ series: [VENDIDA], reclamos: [{ ...RECLAMO, serie_id: "s1" }] })
  const r = await decidirR(ADMIN, { tipo: "REINGRESO" })
  expect(r.status).toBe(200)
  expect(r.body.avisoCliente).toBeNull()
  expect(db.tablas.ordenes_servicio).toHaveLength(2)
  expect(JSON.stringify(db.tablas.ordenes_servicio[1])).toContain("Serie SN-1")
  expect(rpc()).not.toHaveBeenCalled()
})
