import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, parseResponse } from "./helpers"
import { DELETE as deleteItem } from "@/app/api/inventario/[id]/route"
import { PATCH as bulk } from "@/app/api/inventario/bulk/route"
import { PATCH as patchSerie } from "@/app/api/inventario/series/[serieId]/route"

const json = (url: string, method: string, body?: any) =>
  new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })

// El vendedor tiene habilitado el inventario: aun así no borra en forma definitiva.
const habilitado = () => createChainMock({ vendedores_administran_inventario: true })

describe("borrado físico de inventario: solo ADMIN", () => {
  beforeEach(() => vi.clearAllMocks())

  it("un vendedor no puede eliminar un artículo (sí archivarlo)", async () => {
    mockAuthSuccess({ role: "VENDEDOR" })
    const inventario = createChainMock(null)
    mockSupabaseFrom({ organizations: habilitado(), inventario })
    const res = await deleteItem(json("http://localhost:3000/api/inventario/inv-1", "DELETE"), {
      params: Promise.resolve({ id: "inv-1" }),
    })
    const { status, body } = await parseResponse(res)
    expect(status).toBe(403)
    expect(body.error).toMatch(/administrador/)
    expect(inventario.select).not.toHaveBeenCalled()
  })

  it.each([
    [1, "1 orden de servicio, 1 devolución, 1 orden de compra"],
    [2, "2 órdenes de servicio, 2 devoluciones, 2 órdenes de compra"],
  ])("si está en uso, dice dónde (%i de cada uno)", async (n, detalle) => {
    mockAuthSuccess({ role: "ADMIN" })
    mockSupabaseFrom({
      inventario: createChainMock({ id: "inv-1", organization_id: "org-1", deleted_at: null }),
      repuestos_orden: createChainMock(null, null, n),
      items_devolucion: createChainMock(null, null, n),
      items_orden_compra: createChainMock(null, null, n),
    })
    const res = await deleteItem(json("http://localhost:3000/api/inventario/inv-1", "DELETE"), {
      params: Promise.resolve({ id: "inv-1" }),
    })
    const { status, body } = await parseResponse(res)
    expect(status).toBe(409)
    expect(body.error).toContain(`en uso en ${detalle}.`)
  })

  it("un vendedor no puede usar el borrado masivo", async () => {
    mockAuthSuccess({ role: "VENDEDOR" })
    const inventario = createChainMock(null)
    mockSupabaseFrom({ organizations: habilitado(), inventario })
    const res = await bulk(json("http://localhost:3000/api/inventario/bulk", "PATCH", { ids: ["inv-1"], action: "delete" }))
    const { status } = await parseResponse(res)
    expect(status).toBe(403)
    expect(inventario.select).not.toHaveBeenCalled()
  })
})

describe("PATCH /api/inventario/series/[serieId]", () => {
  beforeEach(() => vi.clearAllMocks())
  const ctx = { params: Promise.resolve({ serieId: "s-1" }) }

  it("rechaza estados que mueven stock", async () => {
    mockAuthSuccess()
    const res = await patchSerie(json("http://localhost:3000/api/inventario/series/s-1", "PATCH", { estado: "VENDIDO" }), ctx)
    expect(res.status).toBe(400)
  })

  it("no reabre una serie vendida como DISPONIBLE", async () => {
    mockAuthSuccess()
    const chain = createChainMock({ id: "s-1", estado: "VENDIDO" })
    mockSupabaseFrom({ inventario_series: chain })
    const res = await patchSerie(json("http://localhost:3000/api/inventario/series/s-1", "PATCH", { estado: "DISPONIBLE" }), ctx)
    expect(res.status).toBe(409)
    expect(chain.update).not.toHaveBeenCalled()
  })

  it("permite bloquear una serie disponible", async () => {
    mockAuthSuccess()
    const chain = createChainMock({ id: "s-1", estado: "DISPONIBLE" })
    mockSupabaseFrom({ inventario_series: chain })
    const res = await patchSerie(json("http://localhost:3000/api/inventario/series/s-1", "PATCH", { estado: "BLOQUEADO" }), ctx)
    expect(res.status).toBe(200)
    expect(chain.update).toHaveBeenCalledWith({ estado: "BLOQUEADO" })
  })
})
