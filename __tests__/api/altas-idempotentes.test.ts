// @vitest-environment node
/**
 * Auditoría 2026-12-09:
 *  - 2.19: el reintento de la cola offline de una orden, un cliente o una
 *    recepción no crea un duplicado (misma idempotencyKey → mismo resultado).
 *  - 3.40: el checklist de ingreso y la firma viajan en el mismo pedido que
 *    crea la orden, así no se pierden cuando la orden se cargó sin conexión.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("@/lib/referencias-cliente", () => ({ validarClienteYSector: vi.fn().mockResolvedValue(null) }))
import { mockAuthSuccess, createChainMock, createPostRequest, parseResponse } from "./helpers"
import { crearTablaIdempotencia } from "../helpers/fake-pago-idempotency"

// El aviso de teléfono repetido tiene sus propios tests (clientes-telefono-repetido).
vi.mock("@/lib/clientes/buscar-telefono-repetido", async (original) => ({
  ...(await original<typeof import("@/lib/clientes/buscar-telefono-repetido")>()),
  avisoTelefonoRepetido: vi.fn().mockResolvedValue(null),
}))
vi.mock("@/lib/operadores", () => ({ resolveOperador: vi.fn().mockResolvedValue("user-1") }))
vi.mock("@/lib/plan-limits", () => ({
  enforcePlanLimit: vi.fn().mockResolvedValue(null),
  isPlanLimitError: vi.fn().mockReturnValue(false),
  planLimitErrorResponse: vi.fn(),
}))
vi.mock("@/lib/counters", () => ({
  getNextOrderNumberByType: vi.fn().mockResolvedValue({ codigo: "CEL-001", numero: 1 }),
}))
vi.mock("@/lib/audit", () => ({
  createAuditLogger: vi.fn(() => ({ create: vi.fn().mockResolvedValue(undefined), update: vi.fn() })),
}))
vi.mock("@/lib/storage", () => ({ uploadOrderPhoto: vi.fn(), base64ToBuffer: vi.fn() }))
vi.mock("@/lib/notifications/queue", () => ({ queueNotification: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/tipos-dispositivo-config", () => ({ tipoValidaImei: vi.fn().mockResolvedValue(false) }))
vi.mock("@/lib/sucursal", () => ({
  sucursalParaEscritura: vi.fn().mockResolvedValue("suc-1"),
  sucursalParaLectura: vi.fn().mockResolvedValue({ verTodas: true, sucursalId: null }),
}))
vi.mock("@/lib/push/send", () => ({ sendPushToUsers: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/onboarding/practica", () => ({ deletePracticeData: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/subscriptions", () => ({ hasPlanFeature: vi.fn().mockResolvedValue(true) }))

import { POST as crearOrden } from "@/app/api/ordenes/route"
import { POST as crearCliente } from "@/app/api/clientes/route"
import { POST as crearRecepcion } from "@/app/api/recepciones/route"
import { enforcePlanLimit } from "@/lib/plan-limits"
import { supabaseAdmin } from "@/lib/supabase"

const ORDEN = {
  clienteId: "c1",
  dispositivo: "iPhone 14",
  tipoDispositivo: "CELULAR",
  problemaReportado: "No enciende",
}

const FILA_ORDEN = {
  id: "o-new",
  numero_orden: 1,
  codigo_orden: "CEL-001",
  cliente_id: "c1",
  organization_id: "org-1",
  tipo_dispositivo: "CELULAR",
  dispositivo: "iPhone 14",
  problema_reportado: "No enciende",
  estado: "RECIBIDO",
  fecha_ingreso: "2024-01-01",
  fecha_prometida: null,
  public_token: "abc123",
  recibido_por: "user-1",
  clientes: { id: "c1", nombre: "Juan", email: null, telefono: null },
}

const CHECKLIST = {
  templateId: "tpl-1",
  valores: { enciende: true, pantalla: "rota" },
  notas: "Sin cargador",
  firmaCliente: "BASE64FIRMA",
  firmaMime: "image/png",
}

let idempotencia: ReturnType<typeof crearTablaIdempotencia>
let tablas: Record<string, any>

function montar(extra: Record<string, any> = {}) {
  idempotencia = crearTablaIdempotencia()
  tablas = {
    ordenes_servicio: createChainMock(FILA_ORDEN),
    organizations: createChainMock({ nombre: "Taller", danos_recepcion_obligatorio: false }),
    orden_eventos: createChainMock(null),
    ...extra,
  }
  vi.mocked(supabaseAdmin.from).mockImplementation(((tabla: string) => {
    if (tabla === "pago_idempotency") return idempotencia.chain()
    return tablas[tabla] || createChainMock(null, { message: `No mock for table: ${tabla}` })
  }) as any)
}

/** checklist_recepcion: no existe todavía (maybeSingle → null) y el insert devuelve la fila. */
function checklistRecepcion(errorAlInsertar: unknown = null) {
  const chain = createChainMock(
    errorAlInsertar ? null : { id: "chk-1", orden_id: "o-new", template_id: "tpl-1" },
    errorAlInsertar
  )
  chain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
  return chain
}

const URL_ORDENES = "http://localhost/api/ordenes"

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "log").mockImplementation(() => {})
  mockAuthSuccess({ role: "ADMIN", userId: "user-1" })
  vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: null, error: null } as any)
  vi.mocked(enforcePlanLimit).mockResolvedValue(null)
})

describe("POST /api/ordenes — reintento con la misma idempotencyKey (2.19)", () => {
  it("crea una sola orden y devuelve la misma en el reintento", async () => {
    montar()
    const body = { ...ORDEN, idempotencyKey: "clave-orden-1" }

    const primero = await parseResponse(await crearOrden(createPostRequest(body, URL_ORDENES)))
    const segundo = await parseResponse(await crearOrden(createPostRequest(body, URL_ORDENES)))

    expect(primero.status).toBe(201)
    expect(segundo.status).toBe(201)
    // Al reintento le llega un resumen: la misma orden, sin los datos del cliente.
    expect(segundo.body).toEqual({
      id: "o-new",
      numeroOrden: 1,
      codigoOrden: "CEL-001",
      estadoFisicoGuardado: false,
      reintento: true,
    })
    expect(primero.body.cliente).toBeDefined()
    expect(JSON.stringify([...idempotencia.filas.values()])).not.toContain("Juan")
    expect(tablas.ordenes_servicio.insert).toHaveBeenCalledTimes(1)
  })

  it("el reintento no se frena por el límite del plan: la orden ya existe", async () => {
    montar()
    const body = { ...ORDEN, idempotencyKey: "clave-orden-2" }
    await crearOrden(createPostRequest(body, URL_ORDENES))

    const { NextResponse } = await import("next/server")
    vi.mocked(enforcePlanLimit).mockResolvedValue(
      NextResponse.json({ error: "Límite de órdenes alcanzado" }, { status: 403 }) as any
    )
    const reintento = await parseResponse(await crearOrden(createPostRequest(body, URL_ORDENES)))

    expect(reintento.status).toBe(201)
    expect(reintento.body.id).toBe("o-new")
  })

  it("sin clave se comporta como siempre: dos pedidos, dos órdenes", async () => {
    montar()

    await crearOrden(createPostRequest(ORDEN, URL_ORDENES))
    await crearOrden(createPostRequest(ORDEN, URL_ORDENES))

    expect(tablas.ordenes_servicio.insert).toHaveBeenCalledTimes(2)
    expect(idempotencia.filas.size).toBe(0)
  })

  it("un pedido rechazado por validación libera la clave", async () => {
    montar()
    const invalido = { ...ORDEN, dispositivo: "", idempotencyKey: "clave-orden-3" }

    const rechazo = await parseResponse(await crearOrden(createPostRequest(invalido, URL_ORDENES)))
    expect(rechazo.status).toBe(400)
    expect(idempotencia.filas.size).toBe(0)

    const corregido = await parseResponse(
      await crearOrden(createPostRequest({ ...ORDEN, idempotencyKey: "clave-orden-3" }, URL_ORDENES))
    )
    expect(corregido.status).toBe(201)
  })
})

describe("POST /api/ordenes — checklist y firma en el mismo pedido (3.40)", () => {
  it("guarda el checklist con la firma junto con la orden", async () => {
    const checklist = checklistRecepcion()
    montar({ checklist_recepcion: checklist, checklist_templates: createChainMock({ id: "tpl-1" }) })

    const { status, body } = await parseResponse(
      await crearOrden(createPostRequest({ ...ORDEN, checklist: CHECKLIST }, URL_ORDENES))
    )

    expect(status).toBe(201)
    expect(body.checklistGuardado).toBe(true)
    expect(checklist.insert).toHaveBeenCalledWith({
      orden_id: "o-new",
      template_id: "tpl-1",
      valores: JSON.stringify(CHECKLIST.valores),
      notas: "Sin cargador",
      firma_cliente: "BASE64FIRMA",
      firma_mime: "image/png",
    })
  })

  it("acepta solo la firma, sin ítems marcados", async () => {
    const checklist = checklistRecepcion()
    montar({ checklist_recepcion: checklist, checklist_templates: createChainMock({ id: "tpl-1" }) })

    const { body } = await parseResponse(
      await crearOrden(
        createPostRequest(
          { ...ORDEN, checklist: { templateId: "tpl-1", valores: {}, firmaCliente: "BASE64FIRMA", firmaMime: "image/png" } },
          URL_ORDENES
        )
      )
    )

    expect(body.checklistGuardado).toBe(true)
    expect(checklist.insert).toHaveBeenCalledWith(
      expect.objectContaining({ orden_id: "o-new", firma_cliente: "BASE64FIRMA" })
    )
  })

  it("el template tiene que ser de la organización", async () => {
    const checklist = checklistRecepcion()
    const templates = createChainMock(null, { message: "no rows" })
    montar({ checklist_recepcion: checklist, checklist_templates: templates })

    const { status, body } = await parseResponse(
      await crearOrden(createPostRequest({ ...ORDEN, checklist: CHECKLIST }, URL_ORDENES))
    )

    expect(status).toBe(201)
    expect(body.checklistGuardado).toBe(false)
    expect(templates.eq).toHaveBeenCalledWith("organization_id", "org-1")
    expect(checklist.insert).not.toHaveBeenCalled()
  })

  it("si el checklist falla, la orden se crea igual y lo informa para que el formulario reintente", async () => {
    montar({
      checklist_recepcion: checklistRecepcion({ message: "boom", code: "XX000" }),
      checklist_templates: createChainMock({ id: "tpl-1" }),
    })

    const { status, body } = await parseResponse(
      await crearOrden(createPostRequest({ ...ORDEN, checklist: CHECKLIST }, URL_ORDENES))
    )

    expect(status).toBe(201)
    expect(body.id).toBe("o-new")
    expect(body.checklistGuardado).toBe(false)
  })

  it("sin checklist en el pedido no informa nada (el formulario viejo sigue mandándolo aparte)", async () => {
    montar()

    const { body } = await parseResponse(await crearOrden(createPostRequest(ORDEN, URL_ORDENES)))

    expect(body).not.toHaveProperty("checklistGuardado")
  })

  it("el reintento offline de una orden con checklist no lo guarda dos veces", async () => {
    const checklist = checklistRecepcion()
    montar({ checklist_recepcion: checklist, checklist_templates: createChainMock({ id: "tpl-1" }) })
    const body = { ...ORDEN, checklist: CHECKLIST, idempotencyKey: "clave-orden-4" }

    await crearOrden(createPostRequest(body, URL_ORDENES))
    const reintento = await parseResponse(await crearOrden(createPostRequest(body, URL_ORDENES)))

    expect(reintento.body.checklistGuardado).toBe(true)
    expect(checklist.insert).toHaveBeenCalledTimes(1)
  })
})

describe("POST /api/clientes — reintento con la misma idempotencyKey (2.19)", () => {
  const CLIENTE = { nombre: "Ana", telefono: "1155550000" }

  it("crea un solo cliente y devuelve el mismo en el reintento", async () => {
    const clientes = createChainMock({ id: "cli-1", nombre: "Ana", telefono: "1155550000", organization_id: "org-1" })
    montar({ clientes })
    const body = { ...CLIENTE, idempotencyKey: "clave-cliente-1" }
    const url = "http://localhost/api/clientes"

    const primero = await parseResponse(await crearCliente(createPostRequest(body, url)))
    const segundo = await parseResponse(await crearCliente(createPostRequest(body, url)))

    expect(primero.status).toBe(201)
    expect(segundo.status).toBe(201)
    expect(primero.body.id).toBe("cli-1")
    expect(segundo.body).toEqual({ id: "cli-1", reintento: true })
    expect(JSON.stringify([...idempotencia.filas.values()])).not.toContain("1155550000")
    expect(clientes.insert).toHaveBeenCalledTimes(1)
    // La clave no se guarda como dato del cliente.
    expect(clientes.insert.mock.calls[0][0]).not.toHaveProperty("idempotencyKey")
    expect(clientes.insert.mock.calls[0][0]).not.toHaveProperty("idempotency_key")
  })

  it("un 'teléfono duplicado' libera la clave", async () => {
    montar({ clientes: createChainMock(null, { code: "23505", message: "duplicate" }) })

    const res = await parseResponse(
      await crearCliente(
        createPostRequest({ ...CLIENTE, idempotencyKey: "clave-cliente-2" }, "http://localhost/api/clientes")
      )
    )

    expect(res.status).toBe(400)
    expect(idempotencia.filas.size).toBe(0)
  })
})

describe("POST /api/recepciones — reintento con la misma idempotencyKey (2.19)", () => {
  it("un rechazo de validación libera la clave, y la clave no rompe el schema", async () => {
    montar()

    const res = await parseResponse(
      await crearRecepcion(
        createPostRequest(
          { clienteId: "c1", terminosAceptados: true, equipos: [], idempotencyKey: "clave-recepcion-1" },
          "http://localhost/api/recepciones"
        )
      )
    )

    expect(res.status).toBe(400)
    expect(res.body.error).toContain("al menos 2 equipos")
    expect(idempotencia.filas.size).toBe(0)
  })
})
