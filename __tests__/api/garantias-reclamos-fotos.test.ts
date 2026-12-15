// @vitest-environment node
/**
 * Fotos del reclamo (migración 444): las sube cualquier rol con la garantía
 * del reclamo en su alcance, mientras el reclamo está abierto, hasta 6.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, parseResponse } from "./helpers"
import { montarTaller, ORG, S1, S2 } from "./garantias-reclamos-fixture"

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  uploadReclamoPhoto: vi.fn(async (org: string, reclamo: string) => ({
    url: `https://x/${org}/reclamos/${reclamo}/f.jpg`,
    path: `${org}/reclamos/${reclamo}/f.jpg`,
  })),
  deleteFile: vi.fn(async () => undefined),
}))
vi.mock("@/lib/plan-limits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/plan-limits")>()),
  enforcePlanLimit: vi.fn(async () => null),
}))
vi.mock("@/lib/subscriptions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/subscriptions")>()),
  updateStorageUsage: vi.fn(async () => ({ error: null })),
}))
vi.mock("@/lib/storage-privado", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage-privado")>()),
  firmarCampo: vi.fn(async (_b: string, filas: any[], campo: string, o: { campoPath?: string } = {}) =>
    filas.map((f) => ({ ...f, [campo]: `firmada:${f[o.campoPath ?? campo]}` }))
  ),
}))

import { GET, POST } from "@/app/api/garantias/reclamos/[id]/fotos/route"
import { DELETE } from "@/app/api/garantias/reclamos/[id]/fotos/[fotoId]/route"
import { deleteFile, uploadReclamoPhoto } from "@/lib/storage"
import { enforcePlanLimit } from "@/lib/plan-limits"
import { updateStorageUsage } from "@/lib/subscriptions"
import { NextResponse } from "next/server"

const ADMIN = { role: "ADMIN", userId: "admin-1", sucursalId: S1, organizationId: ORG }
const VENDEDOR = { role: "VENDEDOR", userId: "vend-1", sucursalId: S1, organizationId: ORG }
const IMG = Buffer.from("foto").toString("base64")

const post = (id: string, body: unknown = { data: IMG, mime: "image/jpeg" }) =>
  POST(
    new Request("http://localhost/api/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ id }) }
  )

const reclamoAbierto = { id: "r1", garantia_id: "gar-1", descripcion: "x", estado: "PENDIENTE", causa: "MISMA_FALLA", registrado_por: "vend-1" }

describe("fotos del reclamo", () => {
  beforeEach(() => vi.clearAllMocks())

  it("un vendedor sube una foto al reclamo que registró", async () => {
    const db = montarTaller({ reclamos: [reclamoAbierto] })
    mockAuthSuccess(VENDEDOR)
    const r = await parseResponse(await post("r1"))
    expect(r.status).toBe(201)
    expect(uploadReclamoPhoto).toHaveBeenCalledWith(ORG, "r1", expect.any(Buffer), "image/jpeg")
    expect(db.tablas.reclamos_garantia_fotos[0]).toMatchObject({
      reclamo_id: "r1",
      organization_id: ORG,
      storage_path: `${ORG}/reclamos/r1/f.jpg`,
      created_by: "vend-1",
    })
    expect(r.body.url).toBe(`firmada:${ORG}/reclamos/r1/f.jpg`)
  })

  it("la séptima foto se rechaza", async () => {
    const db = montarTaller({ reclamos: [reclamoAbierto] })
    for (let i = 0; i < 6; i++) {
      db.tablas.reclamos_garantia_fotos.push({ id: `f${i}`, reclamo_id: "r1", organization_id: ORG, storage_path: "p", mime: "image/jpeg", size: 1 })
    }
    mockAuthSuccess(VENDEDOR)
    const r = await parseResponse(await post("r1"))
    expect(r.status).toBe(400)
    expect(r.body.error).toBe("Un reclamo admite hasta 6 fotos.")
    expect(uploadReclamoPhoto).not.toHaveBeenCalled()
  })

  it("sin espacio en el plan se rechaza y no sube nada", async () => {
    const db = montarTaller({ reclamos: [reclamoAbierto] })
    vi.mocked(enforcePlanLimit).mockResolvedValueOnce(NextResponse.json({ error: "Sin espacio" }, { status: 403 }) as any)
    mockAuthSuccess(VENDEDOR)
    const r = await post("r1")
    expect(r.status).toBe(403)
    expect(uploadReclamoPhoto).not.toHaveBeenCalled()
    expect(db.tablas.reclamos_garantia_fotos).toHaveLength(0)
  })

  it("si falla el registro en la base, borra el archivo subido", async () => {
    const db = montarTaller({ reclamos: [reclamoAbierto], falloFotos: true })
    mockAuthSuccess(VENDEDOR)
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const r = await post("r1")
    expect(r.status).toBe(500)
    expect(deleteFile).toHaveBeenCalledWith("FOTOS_ORDENES", `${ORG}/reclamos/r1/f.jpg`)
    expect(db.tablas.reclamos_garantia_fotos).toHaveLength(0)
    errorSpy.mockRestore()
  })

  it("un técnico fuera de alcance recibe 404", async () => {
    montarTaller({ reclamos: [reclamoAbierto] })
    mockAuthSuccess({ role: "TECNICO", userId: "otro-tec", sucursalId: S2, organizationId: ORG })
    expect((await post("r1")).status).toBe(404)
  })

  it("no se suben fotos a un reclamo rechazado", async () => {
    montarTaller({ reclamos: [{ ...reclamoAbierto, estado: "RECHAZADO" }] })
    mockAuthSuccess(VENDEDOR)
    const r = await parseResponse(await post("r1"))
    expect(r.status).toBe(409)
    expect(uploadReclamoPhoto).not.toHaveBeenCalled()
  })

  it("rechaza lo que no es una imagen", async () => {
    montarTaller({ reclamos: [reclamoAbierto] })
    mockAuthSuccess(VENDEDOR)
    expect((await post("r1", { data: IMG, mime: "application/pdf" })).status).toBe(400)
  })

  it("GET devuelve URLs firmadas", async () => {
    const db = montarTaller({ reclamos: [reclamoAbierto] })
    db.tablas.reclamos_garantia_fotos.push({
      id: "f1", reclamo_id: "r1", organization_id: ORG, storage_path: "org-1/reclamos/r1/a.jpg", mime: "image/jpeg", size: 1,
      created_at: "2026-12-15T10:00:00Z",
    })
    mockAuthSuccess(VENDEDOR)
    const r = await parseResponse(await GET(new Request("http://localhost/api/x"), { params: Promise.resolve({ id: "r1" }) }))
    expect(r.status).toBe(200)
    expect(r.body.fotos).toEqual([{ id: "f1", url: "firmada:org-1/reclamos/r1/a.jpg", createdAt: "2026-12-15T10:00:00Z" }])
  })

  it("con el reclamo decidido, quien la subió ya no la puede borrar (el ADMIN sí)", async () => {
    const db = montarTaller({ reclamos: [{ ...reclamoAbierto, estado: "RECHAZADO" }] })
    db.tablas.reclamos_garantia_fotos.push({ id: "f1", reclamo_id: "r1", organization_id: ORG, storage_path: "p1", mime: "image/jpeg", size: 1, created_by: "vend-1" })
    const del = () => DELETE(new Request("http://localhost/api/x", { method: "DELETE" }), { params: Promise.resolve({ id: "r1", fotoId: "f1" }) })

    mockAuthSuccess(VENDEDOR)
    const r = await parseResponse(await del())
    expect(r.status).toBe(409)
    expect(r.body.code).toBe("RECLAMO_CERRADO")
    expect(db.tablas.reclamos_garantia_fotos).toHaveLength(1)
    expect(deleteFile).not.toHaveBeenCalled()

    mockAuthSuccess(ADMIN)
    expect((await del()).status).toBe(200)
  })

  it("si otra subida en paralelo llenó el cupo, la que se pasa se deshace sin dejar archivo", async () => {
    const db = montarTaller({ reclamos: [reclamoAbierto] })
    for (let i = 0; i < 5; i++) {
      db.tablas.reclamos_garantia_fotos.push({ id: `f${i}`, reclamo_id: "r1", organization_id: ORG, storage_path: "p", mime: "image/jpeg", size: 1 })
    }
    // Mientras esta foto se sube, otra request inserta la sexta.
    vi.mocked(uploadReclamoPhoto).mockImplementationOnce(async (org: string, reclamo: string) => {
      db.tablas.reclamos_garantia_fotos.push({ id: "f-paralela", reclamo_id: "r1", organization_id: ORG, storage_path: "px", mime: "image/jpeg", size: 1 })
      return { url: "u", path: `${org}/reclamos/${reclamo}/tarde.jpg` }
    })
    mockAuthSuccess(VENDEDOR)
    const r = await parseResponse(await post("r1"))
    expect(r.status).toBe(400)
    expect(r.body.error).toBe("Un reclamo admite hasta 6 fotos.")
    expect(db.tablas.reclamos_garantia_fotos).toHaveLength(6)
    expect(deleteFile).toHaveBeenCalledWith("FOTOS_ORDENES", `${ORG}/reclamos/r1/tarde.jpg`)
  })

  it("si el límite del plan salta al registrar el uso, se deshace la foto y el archivo", async () => {
    const db = montarTaller({ reclamos: [reclamoAbierto] })
    vi.mocked(updateStorageUsage).mockResolvedValueOnce({ error: { message: "PLAN_LIMIT_EXCEEDED:storage:501:500" } } as any)
    mockAuthSuccess(VENDEDOR)
    const r = await post("r1")
    expect(r.status).toBe(403)
    expect(db.tablas.reclamos_garantia_fotos).toHaveLength(0)
    expect(deleteFile).toHaveBeenCalledWith("FOTOS_ORDENES", `${ORG}/reclamos/r1/f.jpg`)
  })

  it("si falla borrar el archivo, la foto sigue registrada y el uso no cambia", async () => {
    const db = montarTaller({ reclamos: [reclamoAbierto] })
    db.tablas.reclamos_garantia_fotos.push({ id: "f1", reclamo_id: "r1", organization_id: ORG, storage_path: "p1", mime: "image/jpeg", size: 10, created_by: "vend-1" })
    vi.mocked(deleteFile).mockRejectedValueOnce(new Error("storage caído"))
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    mockAuthSuccess(VENDEDOR)
    const r = await DELETE(new Request("http://localhost/api/x", { method: "DELETE" }), { params: Promise.resolve({ id: "r1", fotoId: "f1" }) })
    expect(r.status).toBe(500)
    expect(db.tablas.reclamos_garantia_fotos).toHaveLength(1)
    expect(updateStorageUsage).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it("al borrar, primero el archivo, después la fila y por último el descuento del uso", async () => {
    const db = montarTaller({ reclamos: [reclamoAbierto] })
    db.tablas.reclamos_garantia_fotos.push({ id: "f1", reclamo_id: "r1", organization_id: ORG, storage_path: "p1", mime: "image/jpeg", size: 10, created_by: "vend-1" })
    const orden: string[] = []
    vi.mocked(deleteFile).mockImplementationOnce(async () => {
      orden.push(db.tablas.reclamos_garantia_fotos.length === 1 ? "archivo con la fila" : "archivo sin la fila")
    })
    mockAuthSuccess(VENDEDOR)
    const r = await DELETE(new Request("http://localhost/api/x", { method: "DELETE" }), { params: Promise.resolve({ id: "r1", fotoId: "f1" }) })
    expect(r.status).toBe(200)
    expect(orden).toEqual(["archivo con la fila"])
    expect(db.tablas.reclamos_garantia_fotos).toHaveLength(0)
    expect(updateStorageUsage).toHaveBeenCalledWith(ORG, -10)
  })

  it("DELETE: el ADMIN o quien la subió; otro vendedor no", async () => {
    const db = montarTaller({ reclamos: [reclamoAbierto] })
    db.tablas.reclamos_garantia_fotos.push({ id: "f1", reclamo_id: "r1", organization_id: ORG, storage_path: "p1", mime: "image/jpeg", size: 1, created_by: "vend-1" })
    const del = () => DELETE(new Request("http://localhost/api/x", { method: "DELETE" }), { params: Promise.resolve({ id: "r1", fotoId: "f1" }) })

    mockAuthSuccess({ ...VENDEDOR, userId: "vend-2" })
    expect((await del()).status).toBe(403)
    expect(db.tablas.reclamos_garantia_fotos).toHaveLength(1)

    mockAuthSuccess(ADMIN)
    expect((await del()).status).toBe(200)
    expect(db.tablas.reclamos_garantia_fotos).toHaveLength(0)
    expect(deleteFile).toHaveBeenCalledWith("FOTOS_ORDENES", "p1")
  })
})
