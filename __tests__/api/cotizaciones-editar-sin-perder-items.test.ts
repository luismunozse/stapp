/**
 * Editar un presupuesto cambia todos sus items. Si algo falla a mitad de camino,
 * tiene que avisar y conservar los de antes: respondía "guardado" y lo dejaba sin
 * ningún item, con el total nuevo.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"
import { mockAuthSuccess, createChainMock, createGetRequest, mockSupabaseFrom, parseResponse } from "./helpers"

vi.mock("@/lib/subscriptions", () => ({ hasPlanFeature: vi.fn().mockResolvedValue(true) }))
vi.mock("@/lib/audit", () => ({ createAuditLogger: vi.fn(() => ({ update: vi.fn().mockResolvedValue(undefined) })) }))

import { PUT } from "@/app/api/cotizaciones/[id]/route"
import { GET as LISTAR } from "@/app/api/cotizaciones/route"

type Fila = Record<string, any>
const FALLA = { code: "08006", message: "connection failure" }

/** Tabla items_cotizacion en memoria. `falla` recibe cada escritura y decide si da error. */
function tablaItems(inicial: Fila[], falla: (op: "insert" | "delete", n: number) => boolean = () => false) {
  let filas = [...inicial]
  let serie = 0
  const cuenta = { insert: 0, delete: 0 }
  const builder = () => {
    let op: "select" | "insert" | "delete" = "select"
    let nuevas: Fila[] = []
    const filtros: Array<(f: Fila) => boolean> = []
    const q: any = {
      select: () => q,
      insert: (v: Fila[]) => { op = "insert"; nuevas = v; return q },
      delete: () => { op = "delete"; return q },
      eq: (c: string, v: unknown) => { filtros.push((f) => f[c] === v); return q },
      in: (c: string, v: unknown[]) => { filtros.push((f) => v.includes(f[c])); return q },
      then: (ok: any, mal: any) => Promise.resolve().then(() => {
        if (op === "select") return { data: filas.filter((f) => filtros.every((x) => x(f))), error: null }
        if (falla(op, ++cuenta[op])) return { data: null, error: FALLA }
        if (op === "delete") { filas = filas.filter((f) => !filtros.every((x) => x(f))); return { data: null, error: null } }
        const creadas = nuevas.map((f) => ({ id: `nuevo-${++serie}`, ...f }))
        filas.push(...creadas)
        return { data: creadas.map(({ id }) => ({ id })), error: null }
      }).then(ok, mal),
    }
    return q
  }
  return { builder, descripciones: () => filas.map((f) => f.descripcion), ids: () => filas.map((f) => f.id) }
}

const VIEJOS = [
  { id: "it-1", cotizacion_id: "cot-1", descripcion: "Embrague", cantidad: 1, precio_unitario: 100, subtotal: 100 },
  { id: "it-2", cotizacion_id: "cot-1", descripcion: "Aceite", cantidad: 1, precio_unitario: 50, subtotal: 50 },
]
const FILA = {
  id: "cot-1", estado: "ENVIADA", tipo: "ORDEN", origen: null, organization_id: "org-1", created_by: "user-1", orden_id: null,
  iva_porcentaje: 0, descuento_global_tipo: "porcentaje", descuento_global_valor: 0, venta_id: null, convertida_a_orden_id: null,
  reemplazada_por: null, fecha_vencimiento: null, numero_cotizacion: "COT-1", total: 150, items_cotizacion: VIEJOS,
}

function preparar(items: ReturnType<typeof tablaItems>, fila: Fila = {}, errorCabecera: unknown = null) {
  const cot = createChainMock([{ id: "cot-1" }], errorCabecera)
  cot.single = vi.fn().mockResolvedValue({ data: { ...FILA, ...fila }, error: null })
  mockSupabaseFrom({ cotizaciones: cot, organizations: createChainMock({ cotizacion_validez_dias: 30 }) })
  const otras = vi.mocked(supabaseAdmin.from).getMockImplementation()!
  vi.mocked(supabaseAdmin.from).mockImplementation(((t: string) => (t === "items_cotizacion" ? items.builder() : otras(t as any))) as any)
  return cot
}

const put = async (body: Fila = {}) =>
  parseResponse(
    await PUT(
      new Request("http://localhost/api/cotizaciones/cot-1", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: [{ descripcion: "Nuevo", cantidad: 1, precioUnitario: 80 }], ...body }),
      }),
      { params: Promise.resolve({ id: "cot-1" }) }
    )
  )

describe("PUT /api/cotizaciones/[id] — un guardado fallido no pierde items", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess()
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: null, error: null } as any)
  })

  it("sin fallas, quedan solo los nuevos", async () => {
    const items = tablaItems(VIEJOS)
    preparar(items)
    expect((await put()).status).toBe(200)
    expect(items.descripciones()).toEqual(["Nuevo"])
  })

  it.each(["BORRADOR", "ENVIADA"])("%s: si no se pueden guardar los nuevos, avisa y conserva los de antes y el total", async (estado) => {
    const items = tablaItems(VIEJOS, (op) => op === "insert")
    const cot = preparar(items, { estado })
    const { status, body } = await put()
    expect(status).toBe(500)
    expect(body.error).toMatch(/quedó como estaba/)
    expect(items.ids()).toEqual(["it-1", "it-2"])
    expect(cot.update).not.toHaveBeenCalled()
  })

  it("si no se pueden sacar los de antes, no quedan duplicados", async () => {
    const items = tablaItems(VIEJOS, (op, n) => op === "delete" && n === 1)
    const cot = preparar(items)
    expect((await put()).status).toBe(500)
    expect(items.ids()).toEqual(["it-1", "it-2"])
    expect(cot.update).not.toHaveBeenCalled()
  })

  it("si falla el guardado del total, vuelven los items de antes", async () => {
    const items = tablaItems(VIEJOS)
    preparar(items, {}, FALLA)
    expect((await put()).status).toBe(500)
    expect(items.ids()).toEqual(["it-1", "it-2"])
  })

  it("aceptado que vuelve a pedir firma: conserva los items y aclara que hay que firmar de nuevo", async () => {
    const items = tablaItems(VIEJOS, (op) => op === "insert")
    preparar(items, { estado: "ACEPTADA" })
    const { status, body } = await put({ modoAceptada: "PEDIR_FIRMA" })
    expect(status).toBe(500)
    expect(body.error).toMatch(/firmar/)
    expect(items.ids()).toEqual(["it-1", "it-2"])
  })

  it("aceptado que mantiene la firma: si falla el total, vuelven los items y su reserva de stock", async () => {
    const items = tablaItems(VIEJOS)
    preparar(items, { estado: "ACEPTADA" }, FALLA)
    expect((await put({ modoAceptada: "MANTENER" })).status).toBe(500)
    expect(items.ids()).toEqual(["it-1", "it-2"])
    expect(vi.mocked(supabaseAdmin.rpc).mock.calls.filter(([f]) => f === "reservar_items_cotizacion")).toHaveLength(2)
  })

  it("un informe técnico sin items se guarda igual", async () => {
    const items = tablaItems(VIEJOS)
    preparar(items)
    const { status } = await put({ items: [], veredicto: "IRREPARABLE", diagnosticoTecnico: "Motor fundido", causaDano: "DESGASTE" })
    expect(status).toBe(200)
    expect(items.ids()).toEqual([])
  })
})

describe("GET /api/cotizaciones — la lista alimenta el formulario de edición", () => {
  it("trae el servicio vinculado de cada item: sin él, editar lo borraba", async () => {
    vi.clearAllMocks()
    mockAuthSuccess()
    mockSupabaseFrom({
      cotizaciones: createChainMock([{ ...FILA, items_cotizacion: [{ ...VIEJOS[0], servicio_id: "s1" }] }], null, 1),
      organizations: createChainMock({}),
    })
    const { body } = await parseResponse(await LISTAR(createGetRequest("http://localhost/api/cotizaciones?ordenId=o1")))
    const lista = Array.isArray(body) ? body : body.cotizaciones ?? body.data
    expect(lista[0].items[0].servicioId).toBe("s1")
  })
})
