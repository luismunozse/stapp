// @vitest-environment node
/**
 * Causa del reclamo (migración 444): obligatoria al registrar uno nuevo (por la
 * tarjeta o por el atajo del menú), corregible por el ADMIN al decidir, y
 * opcional al decidir un reclamo viejo que no la tiene.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, parseResponse } from "./helpers"
import { montarTaller, ORG, S1 } from "./garantias-reclamos-fixture"

vi.mock("@/lib/counters", () => ({
  getNextOrderNumberByType: vi.fn(async () => ({ codigo: "CEL099", numero: 99 })),
}))
vi.mock("@/lib/audit", () => ({
  createAuditLogger: vi.fn(() => ({ create: vi.fn(async () => undefined) })),
}))
vi.mock("@/lib/notifications/queue", () => ({
  queueNotification: vi.fn(async () => undefined),
}))

import { POST as registrar, GET as leer } from "@/app/api/garantias/reclamos/route"
import { PUT as decidir } from "@/app/api/garantias/reclamos/[id]/route"
import { POST as reingresoMenu } from "@/app/api/ordenes/[id]/reingreso/route"

const json = (method: string, body: unknown, url = "http://localhost/api/x") =>
  new Request(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

const ADMIN = { role: "ADMIN", userId: "admin-1", sucursalId: S1, organizationId: ORG }
const VENDEDOR = { role: "VENDEDOR", userId: "vend-1", sucursalId: S1, organizationId: ORG }

describe("causa del reclamo", () => {
  beforeEach(() => vi.clearAllMocks())

  it("registrar sin causa responde 400 CAUSA_REQUERIDA y no escribe", async () => {
    const db = montarTaller()
    mockAuthSuccess(VENDEDOR)
    const r = await parseResponse(await registrar(json("POST", { origen: "REPARACION", garantiaId: "gar-1", descripcion: "No carga" })))
    expect(r.status).toBe(400)
    expect(r.body.code).toBe("CAUSA_REQUERIDA")
    expect(db.tablas.reclamos_garantia).toHaveLength(0)
  })

  it("registrar con una causa que no existe responde 400", async () => {
    montarTaller()
    mockAuthSuccess(VENDEDOR)
    const r = await registrar(
      json("POST", { origen: "REPARACION", garantiaId: "gar-1", descripcion: "No carga", causa: "RAYO" })
    )
    expect(r.status).toBe(400)
  })

  it("registrar guarda la causa y la devuelve", async () => {
    const db = montarTaller()
    mockAuthSuccess(VENDEDOR)
    const r = await parseResponse(
      await registrar(json("POST", { origen: "REPARACION", garantiaId: "gar-1", descripcion: "No carga", causa: "FALLA_REPUESTO" }))
    )
    expect(r.status).toBe(201)
    expect(r.body.causa).toBe("FALLA_REPUESTO")
    expect(db.tablas.reclamos_garantia[0].causa).toBe("FALLA_REPUESTO")
  })

  it("el atajo del menú exige y guarda la causa", async () => {
    const db = montarTaller()
    mockAuthSuccess(ADMIN)
    const sin = await reingresoMenu(json("POST", { problemaReportado: "Volvió a fallar" }), ctx("ord-1"))
    expect(sin.status).toBe(400)
    expect(db.tablas.reclamos_garantia).toHaveLength(0)

    mockAuthSuccess(ADMIN)
    const con = await reingresoMenu(json("POST", { problemaReportado: "Volvió a fallar", causa: "MISMA_FALLA" }), ctx("ord-1"))
    expect(con.status).toBe(201)
    expect(db.tablas.reclamos_garantia[0]).toMatchObject({ estado: "ACEPTADO", causa: "MISMA_FALLA" })
  })

  it("el ADMIN corrige la causa al aceptar", async () => {
    const db = montarTaller({
      reclamos: [{ id: "r1", garantia_id: "gar-1", descripcion: "x", estado: "PENDIENTE", causa: "MISMA_FALLA" }],
    })
    mockAuthSuccess(ADMIN)
    const r = await parseResponse(await decidir(json("PUT", { accion: "aceptar", causa: "MAL_USO" }), ctx("r1")))
    expect(r.status).toBe(200)
    expect(db.tablas.reclamos_garantia[0]).toMatchObject({ estado: "ACEPTADO", causa: "MAL_USO" })
  })

  it("el ADMIN corrige la causa al rechazar", async () => {
    const db = montarTaller({
      reclamos: [{ id: "r1", garantia_id: "gar-1", descripcion: "x", estado: "PENDIENTE", causa: "MISMA_FALLA" }],
    })
    mockAuthSuccess(ADMIN)
    const r = await decidir(json("PUT", { accion: "rechazar", motivo: "Golpe en la pantalla", causa: "MAL_USO" }), ctx("r1"))
    expect(r.status).toBe(200)
    expect(db.tablas.reclamos_garantia[0]).toMatchObject({ estado: "RECHAZADO", causa: "MAL_USO" })
  })

  it("un vendedor no puede cambiar la causa al decidir: 403 y nada cambia", async () => {
    const db = montarTaller({
      reclamos: [{ id: "r1", garantia_id: "gar-1", descripcion: "x", estado: "PENDIENTE", causa: "MISMA_FALLA" }],
    })
    mockAuthSuccess(VENDEDOR)
    const r = await parseResponse(await decidir(json("PUT", { accion: "aceptar", causa: "MAL_USO" }), ctx("r1")))
    expect(r.status).toBe(403)
    expect(r.body.code).toBe("SOLO_ADMIN")
    expect(db.tablas.reclamos_garantia[0]).toMatchObject({ estado: "PENDIENTE", causa: "MISMA_FALLA" })
  })

  it("decidir un reclamo viejo sin causa funciona sin mandarla", async () => {
    const db = montarTaller({ reclamos: [{ id: "r1", garantia_id: "gar-1", descripcion: "x", estado: "PENDIENTE" }] })
    mockAuthSuccess(ADMIN)
    const r = await decidir(json("PUT", { accion: "aceptar" }), ctx("r1"))
    expect(r.status).toBe(200)
    expect(db.tablas.reclamos_garantia[0].estado).toBe("ACEPTADO")
    expect(db.tablas.reclamos_garantia[0].causa ?? null).toBeNull()
  })

  it("la causa sale en la línea de tiempo del reclamo", async () => {
    montarTaller({
      reclamos: [{ id: "r1", garantia_id: "gar-1", descripcion: "x", estado: "PENDIENTE", causa: "FALLA_NUEVA" }],
    })
    mockAuthSuccess(ADMIN)
    const r = await parseResponse(await leer(new Request("http://localhost/api/garantias/reclamos?ordenId=ord-1")))
    expect(r.status).toBe(200)
    expect(r.body.garantias[0].reclamos[0].causa).toBe("FALLA_NUEVA")
  })
})
