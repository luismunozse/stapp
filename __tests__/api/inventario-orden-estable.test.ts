/**
 * Las listas paginadas desempatan por id: con muchos valores iguales en la
 * columna elegida, Postgres puede repetir filas en una página y saltear otras.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createGetRequest } from "./helpers"

import { GET as LISTA } from "@/app/api/inventario/route"
import { GET as MOVIMIENTOS } from "@/app/api/inventario/[id]/movimientos/route"
import { GET as HISTORIAL } from "@/app/api/inventario/[id]/historial-precios/route"

const ctx = { params: Promise.resolve({ id: "inv-1" }) }
const columnas = (chain: ReturnType<typeof createChainMock>) => chain.order.mock.calls.map(([columna]) => columna)

describe("Inventario: orden estable entre páginas", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN" })
  })

  it.each([
    ["nombre", "nombre"],
    ["stock", "stock"],
    ["categoria", "categoria"],
    ["precioVenta", "precio_venta"],
  ])("la lista ordenada por %s desempata por id", async (sortBy, columna) => {
    const inventario = createChainMock([], null, 0)
    mockSupabaseFrom({ inventario })
    const res = await LISTA(createGetRequest(`http://localhost:3000/api/inventario?sortBy=${sortBy}&sortOrder=desc&page=2&limit=100`))
    expect(res.status).toBe(200)
    expect(columnas(inventario)).toEqual([columna, "id"])
  })

  it("los movimientos y el historial de precios desempatan por id", async () => {
    const movimientos = createChainMock([], null, 0)
    const historial = createChainMock([], null, 0)
    mockSupabaseFrom({
      inventario: createChainMock({ id: "inv-1" }),
      movimientos_inventario: movimientos,
      historial_precios: historial,
    })
    expect((await MOVIMIENTOS(createGetRequest(), ctx)).status).toBe(200)
    expect((await HISTORIAL(createGetRequest(), ctx)).status).toBe(200)
    expect(columnas(movimientos)).toEqual(["created_at", "id"])
    expect(columnas(historial)).toEqual(["created_at", "id"])
  })
})
