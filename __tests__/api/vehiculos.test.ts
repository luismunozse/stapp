import { beforeEach, describe, expect, it, vi } from "vitest"
import { createChainMock, createGetRequest, createPostRequest, mockAuthError, mockAuthSuccess, mockSupabaseFrom, parseResponse } from "./helpers"
import { GET, POST } from "@/app/api/vehiculos/route"
import { DELETE, PUT } from "@/app/api/vehiculos/[id]/route"

const fila = { id: "v1", patente: "AB123CD", cliente_id: "c1", marca: "Ford", modelo: "Fiesta", clientes: { id: "c1", nombre: "Ana" }, created_at: "2026-12-22" }
const params = Promise.resolve({ id: "v1" })
const put = (body: unknown) => new Request("http://localhost/api/vehiculos/v1", { method: "PUT", body: JSON.stringify(body) })

describe("/api/vehiculos", () => {
  beforeEach(() => vi.clearAllMocks())

  it("pide sesión", async () => {
    mockAuthError()
    expect((await GET(createGetRequest())).status).toBe(401)
  })

  it("lista solo los de la organización y busca la patente sin guiones", async () => {
    mockAuthSuccess()
    const vehiculos = createChainMock([fila], null, 1)
    mockSupabaseFrom({ vehiculos, clientes: createChainMock([{ id: "c1" }]) })
    const { status, body } = await parseResponse(await GET(createGetRequest("http://localhost/api/vehiculos?search=ab-123")))
    expect(status).toBe(200)
    expect(body).toMatchObject({ total: 1, data: [{ patente: "AB123CD", cliente: { nombre: "Ana" } }] })
    expect(vehiculos.eq).toHaveBeenCalledWith("organization_id", "org-1")
    expect(vehiculos.or.mock.calls[0][0]).toContain("patente.ilike.%ab123%")
    expect(vehiculos.or.mock.calls[0][0]).toContain("cliente_id.in.(c1)")
  })

  it("guarda la patente normalizada", async () => {
    mockAuthSuccess()
    const vehiculos = createChainMock(fila)
    mockSupabaseFrom({ vehiculos })
    const res = await POST(createPostRequest({ patente: "ab 123-cd", marca: "Ford", modelo: "" }))
    expect(res.status).toBe(201)
    expect(vehiculos.insert).toHaveBeenCalledWith({ patente: "AB123CD", marca: "Ford", modelo: null, organization_id: "org-1" })
  })

  it("rechaza algo que no es una patente", async () => {
    mockAuthSuccess()
    const { status, body } = await parseResponse(await POST(createPostRequest({ patente: "s/n" })))
    expect(status).toBe(400)
    expect(body.error).toContain("Revisá la patente")
  })

  it("avisa si la patente ya está cargada", async () => {
    mockAuthSuccess()
    mockSupabaseFrom({ vehiculos: createChainMock(null, { code: "23505", message: "dup" }) })
    const { status, body } = await parseResponse(await POST(createPostRequest({ patente: "AB123CD" })))
    expect(status).toBe(409)
    expect(body.error).toContain("AB123CD")
  })

  it("no acepta un cliente de otra organización", async () => {
    mockAuthSuccess()
    const vehiculos = createChainMock(fila)
    mockSupabaseFrom({ vehiculos, clientes: createChainMock(null) })
    expect((await POST(createPostRequest({ patente: "AB123CD", clienteId: "ajeno" }))).status).toBe(400)
    expect(vehiculos.insert).not.toHaveBeenCalled()
  })

  it("la edición toca solo lo enviado y permite dejarlo sin dueño", async () => {
    mockAuthSuccess()
    const vehiculos = createChainMock({ ...fila, cliente_id: null, clientes: null })
    mockSupabaseFrom({ vehiculos })
    expect((await PUT(put({ clienteId: null }), { params })).status).toBe(200)
    expect(Object.keys(vehiculos.update.mock.calls[0][0]).sort()).toEqual(["cliente_id", "updated_at"])
    expect(vehiculos.eq).toHaveBeenCalledWith("organization_id", "org-1")
  })

  it("solo un administrador lo elimina", async () => {
    mockAuthSuccess({ role: "TECNICO" })
    expect((await DELETE(createGetRequest(), { params })).status).toBe(403)
  })
})
