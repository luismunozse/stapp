import { describe, it, expect, vi, beforeEach } from "vitest"
import { auth } from "@/lib/auth"
import {
  mockAuthSuccess,
  createChainMock,
  mockSupabaseFrom,
  createGetRequest,
  createPostRequest,
  parseResponse,
} from "./helpers"

import { GET as listar } from "@/app/api/inventario/route"
import { GET as categorias } from "@/app/api/inventario/categorias/route"
import { POST as unificar } from "@/app/api/inventario/categorias/unificar/route"
import { GET as stats } from "@/app/api/inventario/stats/route"

function mockTecnico() {
  vi.mocked(auth).mockResolvedValue({
    user: { id: "tecnico-1", organizationId: "org-1", role: "TECNICO", email: "t@t.com" },
    expires: new Date(Date.now() + 86400000).toISOString(),
  } as any)
}

const fila = {
  id: "inv-1",
  codigo: "C1",
  nombre: "Modulo A12",
  categoria: "Pantallas",
  tipo_dispositivo: "CELULAR",
  stock: 1,
  stock_reservado: 0,
  precio_compra: 100,
  precio_venta: 72600,
}

describe("GET /api/inventario — costo por revisar y categorías agrupadas", () => {
  beforeEach(() => vi.clearAllMocks())

  it("filtra por el campo calculado costo_por_revisar para quien ve costos", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    const chain = createChainMock([fila], null, 1)
    mockSupabaseFrom({ inventario: chain })

    const res = await listar(createGetRequest("http://localhost:3000/api/inventario?costo=revisar"))
    expect(res.status).toBe(200)
    expect(chain.eq).toHaveBeenCalledWith("costo_por_revisar", true)
  })

  it("ignora el filtro para un rol que no ve costos", async () => {
    mockTecnico()
    const chain = createChainMock([fila], null, 1)
    mockSupabaseFrom({ inventario: chain })

    const res = await listar(createGetRequest("http://localhost:3000/api/inventario?costo=revisar"))
    expect(res.status).toBe(200)
    expect(chain.eq).not.toHaveBeenCalledWith("costo_por_revisar", true)
  })

  it("una categoría con varias escrituras filtra por todas", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    const chain = createChainMock([fila], null, 1)
    mockSupabaseFrom({ inventario: chain })

    await listar(createGetRequest("http://localhost:3000/api/inventario?categoria=Pantallas&categoria=Pantalla"))
    expect(chain.in).toHaveBeenCalledWith("categoria", ["Pantallas", "Pantalla"])
  })

  it("una sola escritura sigue filtrando por igualdad", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    const chain = createChainMock([fila], null, 1)
    mockSupabaseFrom({ inventario: chain })

    await listar(createGetRequest("http://localhost:3000/api/inventario?categoria=Pantallas"))
    expect(chain.eq).toHaveBeenCalledWith("categoria", "Pantallas")
  })
})

describe("GET /api/inventario/categorias", () => {
  beforeEach(() => vi.clearAllMocks())

  it("agrupa las escrituras de una misma categoría", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    const filas = [
      ...Array(3).fill({ categoria: "Pantallas" }),
      { categoria: "Pantalla" },
      { categoria: "otros" },
      { categoria: null },
    ]
    mockSupabaseFrom({ inventario: createChainMock(filas) })

    const { status, body } = await parseResponse(await categorias())
    expect(status).toBe(200)
    expect(body.grupos).toEqual([
      expect.objectContaining({ etiqueta: "otros", total: 1 }),
      expect.objectContaining({
        etiqueta: "Pantallas",
        total: 4,
        variantes: [
          { nombre: "Pantallas", cantidad: 3 },
          { nombre: "Pantalla", cantidad: 1 },
        ],
      }),
    ])
  })
})

describe("POST /api/inventario/categorias/unificar", () => {
  beforeEach(() => vi.clearAllMocks())

  it("pasa las otras escrituras al destino, solo en la org", async () => {
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    const chain = createChainMock([{ id: "a" }, { id: "b" }])
    mockSupabaseFrom({ inventario: chain })

    const res = await unificar(
      createPostRequest({ variantes: ["Pantallas", "Pantalla", "pantalla "], destino: " Pantallas " })
    )
    const { status, body } = await parseResponse(res)
    expect(status).toBe(200)
    expect(body.actualizados).toBe(2)
    expect(chain.update).toHaveBeenCalledWith(expect.objectContaining({ categoria: "Pantallas" }))
    expect(chain.eq).toHaveBeenCalledWith("organization_id", "org-1")
    expect(chain.in).toHaveBeenCalledWith("categoria", ["Pantalla", "pantalla "])
  })

  it("no toca nada si todas ya se llaman como el destino", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    const chain = createChainMock([])
    mockSupabaseFrom({ inventario: chain })

    const { status, body } = await parseResponse(
      await unificar(createPostRequest({ variantes: ["Pantallas"], destino: "Pantallas" }))
    )
    expect(status).toBe(200)
    expect(body.actualizados).toBe(0)
    expect(chain.update).not.toHaveBeenCalled()
  })

  it("rechaza un destino vacío", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    mockSupabaseFrom({ inventario: createChainMock([]) })

    const { status } = await parseResponse(
      await unificar(createPostRequest({ variantes: ["Pantalla"], destino: "   " }))
    )
    expect(status).toBe(400)
  })

  it("un técnico no puede unificar", async () => {
    mockTecnico()
    const chain = createChainMock([])
    mockSupabaseFrom({ inventario: chain })

    const res = await unificar(createPostRequest({ variantes: ["Pantalla"], destino: "Pantallas" }))
    expect(res.status).toBe(403)
    expect(chain.update).not.toHaveBeenCalled()
  })
})

describe("GET /api/inventario/stats — costos por revisar", () => {
  beforeEach(() => vi.clearAllMocks())

  const items = [
    { stock: 1, precio_compra: 100, precio_venta: 72600, moneda: null },
    { stock: 1, precio_compra: 0, precio_venta: 5000, moneda: null },
    { stock: 1, precio_compra: null, precio_venta: 0, moneda: null },
    { stock: 1, precio_compra: 1500, precio_venta: 5000, moneda: null },
  ]

  it("cuenta los costos por revisar para el admin", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    mockSupabaseFrom({
      inventario: createChainMock(items),
      organizations: createChainMock({ umbral_stock_bajo: 5 }),
    })
    const { body } = await parseResponse(await stats())
    expect(body.costoPorRevisar).toBe(3)
  })

  it("lo oculta a quien no ve costos", async () => {
    mockTecnico()
    mockSupabaseFrom({
      inventario: createChainMock(items),
      organizations: createChainMock({ umbral_stock_bajo: 5 }),
    })
    const { body } = await parseResponse(await stats())
    expect(body.costoPorRevisar).toBeNull()
  })
})
