import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createPostRequest, parseResponse } from "./helpers"

import { POST as crear } from "@/app/api/inventario/route"
import { PUT as editar } from "@/app/api/inventario/[id]/route"
import { PATCH as bulk } from "@/app/api/inventario/bulk/route"
import { POST as bulkCreate } from "@/app/api/inventario/bulk-create/route"
import { supabaseAdmin } from "@/lib/supabase"

const base = {
  codigo: "C-1",
  nombre: "Modulo A12",
  categoria: "Pantallas",
  tipoDispositivo: "CELULAR",
  stock: 0,
  precioCompra: 100,
  precioVenta: 200,
}

const fila = {
  id: "inv-1",
  codigo: "C-1",
  nombre: "Modulo A12",
  categoria: "Pantallas",
  tipo_dispositivo: "CELULAR",
  stock: 0,
  precio_compra: 100,
  precio_venta: 200,
  iva_tasa: null,
  es_kit: false,
  tipo_kit: null,
  grupo_id: null,
  moneda: null,
  organization_id: "org-1",
}

const orgAR = () => createChainMock({ pais: "AR" })
const putReq = (body: unknown) =>
  new Request("http://localhost:3000/api/inventario/inv-1", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
const params = { params: Promise.resolve({ id: "inv-1" }) }
const patchReq = (body: unknown) =>
  new Request("http://localhost:3000/api/inventario/bulk", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })

describe("POST /api/inventario: tasa de IVA", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN" })
  })

  it("acepta 10,5 y la guarda", async () => {
    const inventario = createChainMock({ ...fila, iva_tasa: 10.5 })
    mockSupabaseFrom({ inventario, organizations: orgAR() })
    const { status, body } = await parseResponse(await crear(createPostRequest({ ...base, ivaTasa: 10.5 })))
    expect(status).toBe(201)
    expect(inventario.insert).toHaveBeenCalledWith(expect.objectContaining({ iva_tasa: 10.5 }))
    expect(body.ivaTasa).toBe(10.5)
  })

  it("acepta null (usa la del negocio)", async () => {
    const inventario = createChainMock(fila)
    mockSupabaseFrom({ inventario, organizations: orgAR() })
    const { status } = await parseResponse(await crear(createPostRequest({ ...base, ivaTasa: null })))
    expect(status).toBe(201)
    expect(inventario.insert).toHaveBeenCalledWith(expect.objectContaining({ iva_tasa: null }))
  })

  it("sin el campo no escribe iva_tasa", async () => {
    const inventario = createChainMock(fila)
    mockSupabaseFrom({ inventario, organizations: orgAR() })
    await crear(createPostRequest(base))
    expect(inventario.insert.mock.calls[0][0]).not.toHaveProperty("iva_tasa")
  })

  it("rechaza 19 para Argentina", async () => {
    const inventario = createChainMock(fila)
    mockSupabaseFrom({ inventario, organizations: orgAR() })
    const { status, body } = await parseResponse(await crear(createPostRequest({ ...base, ivaTasa: 19 })))
    expect(status).toBe(400)
    expect(body.error).toBe("Tasa de IVA no admitida")
    expect(inventario.insert).not.toHaveBeenCalled()
  })

  it("acepta 19 para Chile", async () => {
    const inventario = createChainMock({ ...fila, iva_tasa: 19 })
    mockSupabaseFrom({ inventario, organizations: createChainMock({ pais: "CL" }) })
    const { status } = await parseResponse(await crear(createPostRequest({ ...base, ivaTasa: 19 })))
    expect(status).toBe(201)
  })
})

describe("PUT /api/inventario/[id]: tasa de IVA", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN" })
  })

  it("acepta 10,5 y la escribe", async () => {
    const inventario = createChainMock({ ...fila, iva_tasa: 10.5 })
    mockSupabaseFrom({ inventario, organizations: orgAR() })
    const { status } = await parseResponse(await editar(putReq({ ivaTasa: 10.5 }), params))
    expect(status).toBe(200)
    expect(inventario.update).toHaveBeenCalledWith(expect.objectContaining({ iva_tasa: 10.5 }))
  })

  it("null vuelve a la del negocio", async () => {
    const inventario = createChainMock({ ...fila, iva_tasa: 10.5 })
    mockSupabaseFrom({ inventario, organizations: orgAR() })
    const { status } = await parseResponse(await editar(putReq({ ivaTasa: null }), params))
    expect(status).toBe(200)
    expect(inventario.update).toHaveBeenCalledWith(expect.objectContaining({ iva_tasa: null }))
  })

  it("sin el campo en el body no toca la tasa guardada", async () => {
    const inventario = createChainMock({ ...fila, iva_tasa: 10.5 })
    mockSupabaseFrom({ inventario, organizations: orgAR() })
    const { status } = await parseResponse(await editar(putReq({ nombre: "Otro nombre" }), params))
    expect(status).toBe(200)
    expect(inventario.update.mock.calls[0][0]).not.toHaveProperty("iva_tasa")
  })

  it("rechaza 19 para Argentina", async () => {
    const inventario = createChainMock({ ...fila })
    mockSupabaseFrom({ inventario, organizations: orgAR() })
    const { status, body } = await parseResponse(await editar(putReq({ ivaTasa: 19 }), params))
    expect(status).toBe(400)
    expect(body.error).toBe("Tasa de IVA no admitida")
    expect(inventario.update).not.toHaveBeenCalled()
  })
})

describe("PATCH /api/inventario/bulk: set_iva", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN" })
  })

  it("actualiza solo los ids de la organización", async () => {
    const inventario = createChainMock([{ id: "a" }, { id: "b" }])
    mockSupabaseFrom({ inventario, organizations: orgAR() })
    const { status, body } = await parseResponse(
      await bulk(patchReq({ ids: ["a", "b"], action: "set_iva", payload: { ivaTasa: 10.5 } }))
    )
    expect(status).toBe(200)
    expect(body.updated).toBe(2)
    expect(inventario.update).toHaveBeenCalledWith(expect.objectContaining({ iva_tasa: 10.5 }))
    expect(inventario.in).toHaveBeenCalledWith("id", ["a", "b"])
    expect(inventario.eq).toHaveBeenCalledWith("organization_id", "org-1")
  })

  it("acepta null para volver a la tasa del negocio", async () => {
    const inventario = createChainMock([{ id: "a" }])
    mockSupabaseFrom({ inventario, organizations: orgAR() })
    const { status } = await parseResponse(await bulk(patchReq({ ids: ["a"], action: "set_iva", payload: { ivaTasa: null } })))
    expect(status).toBe(200)
    expect(inventario.update).toHaveBeenCalledWith(expect.objectContaining({ iva_tasa: null }))
  })

  it("con ids de otra organización no actualiza nada", async () => {
    const inventario = createChainMock([{ id: "a" }])
    mockSupabaseFrom({ inventario, organizations: orgAR() })
    const { status } = await parseResponse(
      await bulk(patchReq({ ids: ["a", "ajeno"], action: "set_iva", payload: { ivaTasa: 21 } }))
    )
    expect(status).toBe(403)
    expect(inventario.update).not.toHaveBeenCalled()
  })

  it("exige la tasa en el payload y rechaza una no admitida", async () => {
    const inventario = createChainMock([{ id: "a" }])
    mockSupabaseFrom({ inventario, organizations: orgAR() })
    expect((await bulk(patchReq({ ids: ["a"], action: "set_iva", payload: {} }))).status).toBe(400)
    expect((await bulk(patchReq({ ids: ["a"], action: "set_iva", payload: { ivaTasa: 19 } }))).status).toBe(400)
    expect(inventario.update).not.toHaveBeenCalled()
  })
})

describe("POST /api/inventario/bulk-create: tasa de IVA", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN" })
  })

  const item = (over: Record<string, unknown> = {}) => ({
    nombre: "Modulo",
    categoria: "Repuestos",
    tipoDispositivo: "CELULAR",
    stock: 0,
    precioCompra: 10,
    precioVenta: 20,
    ...over,
  })
  const post = (items: unknown[]) =>
    bulkCreate(createPostRequest({ items }, "http://localhost:3000/api/inventario/bulk-create"))

  it("guarda la tasa elegida", async () => {
    const inventario = createChainMock({ id: "inv-1", codigo: "C1", nombre: "Modulo", stock: 0 })
    mockSupabaseFrom({ inventario, organizations: orgAR(), audit_logs: createChainMock(null) })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: "COD-1", error: null } as any)
    const { status } = await parseResponse(await post([item({ ivaTasa: 10.5 })]))
    expect(status).toBe(201)
    expect(inventario.insert).toHaveBeenCalledWith(expect.objectContaining({ iva_tasa: 10.5 }))
  })

  it("sin la tasa no escribe iva_tasa", async () => {
    const inventario = createChainMock({ id: "inv-1", codigo: "C1", nombre: "Modulo", stock: 0 })
    mockSupabaseFrom({ inventario, organizations: orgAR(), audit_logs: createChainMock(null) })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: "COD-1", error: null } as any)
    await post([item()])
    expect(inventario.insert.mock.calls[0][0]).not.toHaveProperty("iva_tasa")
  })

  it("rechaza una tasa no admitida antes de crear nada", async () => {
    const inventario = createChainMock(null)
    mockSupabaseFrom({ inventario, organizations: orgAR() })
    const { status, body } = await parseResponse(await post([item({ ivaTasa: 19 })]))
    expect(status).toBe(400)
    expect(body.error).toBe("Tasa de IVA no admitida")
    expect(inventario.insert).not.toHaveBeenCalled()
  })
})
