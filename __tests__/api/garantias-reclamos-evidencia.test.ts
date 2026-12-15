// @vitest-environment node
/**
 * GET /api/garantias/reclamos/[id]/evidencia (444): lo que el ADMIN mira para
 * decidir. Solo ADMIN; los avisos "esto no lo cubre" no bloquean nada.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, parseResponse } from "./helpers"
import { montarTaller, ORG, S1 } from "./garantias-reclamos-fixture"

vi.mock("@/lib/storage-privado", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage-privado")>()),
  firmarCampo: vi.fn(async (_b: string, filas: any[], campo: string, o: { campoPath?: string } = {}) =>
    filas.map((f) => ({ ...f, [campo]: `firmada:${f[o.campoPath ?? campo]}` }))
  ),
}))

import { GET } from "@/app/api/garantias/reclamos/[id]/evidencia/route"

const ADMIN = { role: "ADMIN", userId: "admin-1", sucursalId: S1, organizationId: ORG }
const pedir = async (id: string) =>
  parseResponse(await GET(new Request("http://localhost/api/x"), { params: Promise.resolve({ id }) }))

describe("evidencia del reclamo", () => {
  beforeEach(() => vi.clearAllMocks())

  it("el ADMIN recibe la evidencia de un reclamo de reparación con avisos", async () => {
    const db = montarTaller({
      reclamos: [{ id: "r1", garantia_id: "gar-1", descripcion: "Se apagó", estado: "PENDIENTE", causa: "FALLA_REPUESTO" }],
    })
    db.tablas.garantias[0].alcance = "MANO_OBRA"
    db.tablas.garantias[0].exclusiones = ["HUMEDAD"]
    db.tablas.reclamos_garantia_fotos.push({
      id: "f1", reclamo_id: "r1", organization_id: ORG, storage_path: "org-1/reclamos/r1/a.jpg", created_at: "2026-12-15T10:00:00Z",
    })
    mockAuthSuccess(ADMIN)
    const r = await pedir("r1")
    expect(r.status).toBe(200)
    expect(r.body.reclamo).toMatchObject({ id: "r1", estado: "PENDIENTE", descripcion: "Se apagó", causa: "FALLA_REPUESTO" })
    expect(r.body.garantia).toMatchObject({ origen: "REPARACION", alcance: "MANO_OBRA", exclusiones: ["HUMEDAD"] })
    expect(r.body.avisos).toEqual([{ texto: "La garantía cubre solo mano de obra", tono: "advertencia" }])
    expect(r.body.fotosReclamo).toEqual([{ id: "f1", url: "firmada:org-1/reclamos/r1/a.jpg", createdAt: "2026-12-15T10:00:00Z" }])
    expect(r.body.ordenOriginal).toEqual({ id: "ord-1", numero: "CEL010" })
    expect(r.body.venta).toBeNull()
  })

  it("un reclamo de venta trae la venta y no la orden", async () => {
    montarTaller({
      reclamos: [{ id: "r1", garantia_venta_id: "gv-1", descripcion: "No enciende", estado: "PENDIENTE", causa: "MISMA_FALLA" }],
    })
    mockAuthSuccess(ADMIN)
    const r = await pedir("r1")
    expect(r.status).toBe(200)
    expect(r.body.ordenOriginal).toBeNull()
    expect(r.body.venta).toMatchObject({ id: "ven-1", numero: 12, producto: "Auriculares BT" })
    expect(r.body.garantia.origen).toBe("VENTA")
  })

  it("un vendedor recibe 403", async () => {
    montarTaller({ reclamos: [{ id: "r1", garantia_id: "gar-1", descripcion: "x", estado: "PENDIENTE" }] })
    mockAuthSuccess({ ...ADMIN, role: "VENDEDOR", userId: "vend-1" })
    const r = await pedir("r1")
    expect(r.status).toBe(403)
    expect(r.body.code).toBe("SOLO_ADMIN")
  })

  it("un reclamo viejo sin causa ni alcance trae avisos vacíos", async () => {
    montarTaller({ reclamos: [{ id: "r1", garantia_id: "gar-1", descripcion: "x", estado: "PENDIENTE" }] })
    mockAuthSuccess(ADMIN)
    const r = await pedir("r1")
    expect(r.status).toBe(200)
    expect(r.body.reclamo.causa).toBeNull()
    expect(r.body.garantia).toMatchObject({ alcance: null, exclusiones: [] })
    expect(r.body.avisos).toEqual([])
  })

  it("un reclamo de otra org es 404", async () => {
    montarTaller({ reclamos: [{ id: "r1", garantia_id: "gar-1", descripcion: "x", estado: "PENDIENTE", organization_id: "org-otra" }] })
    mockAuthSuccess(ADMIN)
    expect((await pedir("r1")).status).toBe(404)
  })
})
