import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, parseResponse } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

import { GET } from "@/app/api/catalogo/stats/route"

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthSuccess({ role: "ADMIN" })
})

function vistas(n: number, item: string) {
  const hoy = new Date().toISOString()
  return Array.from({ length: n }, (_, i) => ({ created_at: hoy, visitor_hash: `v${i % 300}`, item_id: item }))
}

// PostgREST corta cada respuesta en 1000 filas: con un solo pedido las vistas
// de 30 días topeaban en 1000.
describe("GET /api/catalogo/stats — más de 1000 vistas", () => {
  it("trae todas las páginas y toma los totales de los conteos", async () => {
    const colaVistas = [
      createChainMock(vistas(1000, "a")),
      createChainMock(vistas(250, "b")),
      createChainMock(null, null, 1250), // conteo 30 días
      createChainMock(null, null, 400), // conteo 7 días
      createChainMock(null, null, 9000), // total histórico
    ]
    vi.mocked(supabaseAdmin.from).mockImplementation((tabla: string) => {
      if (tabla === "catalogo_views") return colaVistas.shift() as never
      if (tabla === "catalogo_items") return createChainMock([{ id: "a", nombre: "A" }, { id: "b", nombre: "B" }]) as never
      return createChainMock(null, null, 0) as never
    })

    const { status, body } = await parseResponse(await GET())

    expect(status).toBe(200)
    expect(body.vistas_30d).toBe(1250)
    expect(body.vistas_7d).toBe(400)
    expect(body.vistas_total).toBe(9000)
    const sumaSerie = body.serie_30d.reduce((s: number, d: { vistas: number }) => s + d.vistas, 0)
    expect(sumaSerie).toBe(1250)
    expect(body.items_top.map((i: { id: string }) => i.id)).toEqual(["a", "b"])
    expect(colaVistas).toHaveLength(0)
  })
})
