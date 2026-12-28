// @vitest-environment node
/** Reclamo al proveedor (RMA) por una garantía aceptada (tanda C, migración 446). */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, parseResponse } from "./helpers"
import { dia, montarTaller, ORG, S1 } from "./garantias-reclamos-fixture"

const auditoria = vi.hoisted(() => ({
  create: vi.fn(async () => undefined),
  update: vi.fn(async () => undefined),
  delete: vi.fn(async () => undefined),
}))
vi.mock("@/lib/audit", () => ({ createAuditLogger: vi.fn(() => auditoria) }))

import { GET, POST } from "@/app/api/garantias/reclamos/[id]/proveedor/route"
import { PUT, DELETE } from "@/app/api/garantias/reclamos/[id]/proveedor/[rmaId]/route"

const req = (method: string, body?: unknown) =>
  new Request("http://localhost/api/x", {
    method,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  })
const como = (role: string) => mockAuthSuccess({ role, userId: "admin-1", sucursalId: S1, organizationId: ORG })
const ctx = { params: Promise.resolve({ id: "r1" }) }
const ctxRma = (rmaId = "p1") => ({ params: Promise.resolve({ id: "r1", rmaId }) })

const ACEPTADO = { id: "r1", garantia_id: "gar-1", descripcion: "x", estado: "ACEPTADO" }
const NUEVO = { clave: "k1", proveedorId: "prov-1", descripcion: "Pantalla", estado: "PENDIENTE", montoReclamado: 400, inventarioId: "inv-1" }

const leer = async (role = "ADMIN") => (como(role), parseResponse(await GET(req("GET"), ctx)))
const crear = async (body: Record<string, unknown> = {}, role = "ADMIN") => (
  como(role), parseResponse(await POST(req("POST", { ...NUEVO, ...body }), ctx))
)
const editar = async (body: Record<string, unknown>, id?: string) => (
  como("ADMIN"), parseResponse(await PUT(req("PUT", { ...NUEVO, ...body }), ctxRma(id)))
)
const borrar = async (id?: string) => (como("ADMIN"), parseResponse(await DELETE(req("DELETE"), ctxRma(id))))

const conRma = (over: Record<string, unknown> = {}) => {
  const db = montarTaller({ reclamos: [ACEPTADO] })
  db.tablas.reclamos_proveedor.push({
    id: "p1", organization_id: ORG, reclamo_id: "r1", proveedor_id: "prov-1", proveedor_nombre: "Repuestos SA",
    descripcion: "Pantalla", estado: "PENDIENTE", monto_reclamado: 400, monto_recuperado: 0, created_at: "2026-12-01T12:00:00Z", ...over,
  })
  return db
}

beforeEach(() => vi.clearAllMocks())

describe("permisos y alcance", () => {
  it.each(["VENDEDOR", "TECNICO"])("%s: 403 y nada escrito", async (role) => {
    const db = montarTaller({ reclamos: [ACEPTADO] })
    expect((await leer(role)).status).toBe(403)
    expect((await crear({}, role)).status).toBe(403)
    expect(db.escrituras).toHaveLength(0)
  })

  it("un reclamo de otra organización: 404", async () => {
    montarTaller({ reclamos: [{ ...ACEPTADO, organization_id: "org-otra" }] })
    expect((await crear()).status).toBe(404)
  })

  it("un reclamo al proveedor de otra organización no se edita ni se borra: 404", async () => {
    const db = conRma({ organization_id: "org-otra" })
    expect((await editar({ estado: "ENVIADO" })).status).toBe(404)
    expect((await borrar()).status).toBe(404)
    expect(db.tablas.reclamos_proveedor[0].estado).toBe("PENDIENTE")
  })

  it("sin aceptar el reclamo de garantía: 409", async () => {
    const db = montarTaller({ reclamos: [{ ...ACEPTADO, estado: "PENDIENTE" }] })
    expect((await crear()).body.code).toBe("RECLAMO_NO_ACEPTADO")
    expect(db.escrituras).toHaveLength(0)
  })
})

describe("qué se puede reclamar", () => {
  it("reparación: los repuestos de la orden original, con su costo y el proveedor del producto", async () => {
    montarTaller({ reclamos: [ACEPTADO], producto: { proveedor_id: "prov-1" } })
    const { body } = await leer()
    expect(body.sugerencias).toEqual([
      { clave: "rep-1", descripcion: "Pantalla", inventarioId: "inv-1", serieId: null, proveedorId: "prov-1", costo: 400 },
    ])
    // Sin los archivados ni los de otra organización.
    expect(body.proveedores).toEqual([{ id: "prov-1", nombre: "Repuestos SA" }])
  })

  it("venta con serie: el proveedor es el del lote de esa unidad", async () => {
    const db = montarTaller({
      producto: { proveedor_id: "prov-1" },
      series: [{ id: "s1", numero_serie: "SN-1", venta_id: "ven-1", estado: "GARANTIA_ACTIVA", lote_id: "lote-1" }],
      reclamos: [{ id: "r1", garantia_venta_id: "gv-1", descripcion: "x", estado: "RESUELTO", serie_id: "s1", cantidad: 1 }],
    })
    db.tablas.inventario_lotes.push({ id: "lote-1", organization_id: ORG, proveedor_id: "prov-2" })
    db.tablas.items_venta[0].costo_unitario_snapshot = 250
    expect((await leer()).body.sugerencias).toEqual([
      expect.objectContaining({ descripcion: "Auriculares BT", serieId: "s1", proveedorId: "prov-2", costo: 250 }),
    ])
  })
})

describe("cargar", () => {
  it("doble clic: la misma clave no crea dos ni audita dos veces", async () => {
    const db = montarTaller({ reclamos: [ACEPTADO] })
    const uno = await crear()
    const dos = await crear()
    expect([uno.status, dos.status]).toEqual([201, 200])
    expect(dos.body.id).toBe(uno.body.id)
    expect(db.tablas.reclamos_proveedor).toHaveLength(1)
    expect(auditoria.create).toHaveBeenCalledTimes(1)
    expect(db.tablas.reclamos_proveedor[0]).toMatchObject({ proveedor_nombre: "Repuestos SA", created_by: "admin-1", inventario_id: "inv-1" })
  })

  it("solo escribe reclamos_proveedor: ni stock, ni caja, ni cuentas", async () => {
    const db = montarTaller({ reclamos: [ACEPTADO] })
    await crear({ estado: "ACREDITADO", montoRecuperado: 300 })
    expect(new Set(db.escrituras.map((e) => e.tabla))).toEqual(new Set(["reclamos_proveedor"]))
  })

  it("un proveedor de otra organización: 400", async () => {
    const db = montarTaller({ reclamos: [ACEPTADO] })
    expect((await crear({ proveedorId: "prov-ajeno" })).body.code).toBe("PROVEEDOR_INVALIDO")
    expect(db.escrituras).toHaveLength(0)
  })
})

describe("estado y monto", () => {
  it("enviar pone la fecha de hoy; sin respuesta no hay monto aunque lo manden", async () => {
    const db = conRma()
    expect((await editar({ estado: "ENVIADO", montoRecuperado: 999 })).status).toBe(200)
    expect(db.tablas.reclamos_proveedor[0]).toMatchObject({ estado: "ENVIADO", monto_recuperado: 0, fecha_envio: dia(0), fecha_respuesta: null })
  })

  it("rechazado deja el monto en cero", async () => {
    const db = conRma()
    await editar({ estado: "RECHAZADO", montoRecuperado: 500 })
    expect(db.tablas.reclamos_proveedor[0]).toMatchObject({ estado: "RECHAZADO", monto_recuperado: 0, fecha_respuesta: dia(0) })
  })

  it("reemplazado o acreditado exigen el monto, que no puede ser negativo", async () => {
    const db = conRma()
    expect((await editar({ estado: "REEMPLAZADO" })).body.code).toBe("MONTO_REQUERIDO")
    expect((await editar({ estado: "ACREDITADO", montoRecuperado: -1 })).status).toBe(400)
    expect(db.escrituras).toHaveLength(0)
    expect((await editar({ estado: "ACREDITADO", montoRecuperado: 0 })).status).toBe(200)
  })

  it("la respuesta no puede ser anterior al envío, y una fecha imposible no pasa", async () => {
    conRma()
    const mal = { estado: "ACREDITADO", montoRecuperado: 10, fechaEnvio: "2026-12-10", fechaRespuesta: "2026-12-01" }
    expect((await editar(mal)).body.code).toBe("FECHAS_INVALIDAS")
    expect((await editar({ ...mal, fechaRespuesta: "2026-02-31" })).status).toBe(400)
  })
})

describe("borrar", () => {
  it("solo mientras está por enviar", async () => {
    const db = conRma()
    expect((await borrar()).status).toBe(200)
    expect(db.tablas.reclamos_proveedor).toHaveLength(0)
    const otro = conRma({ estado: "ENVIADO" })
    expect((await borrar()).body.code).toBe("RMA_YA_ENVIADO")
    expect(otro.tablas.reclamos_proveedor).toHaveLength(1)
  })
})
