// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, mockSupabaseFrom, createChainMock, parseResponse } from "./helpers"

vi.mock("@/lib/catalogo/revalidate", () => ({ revalidateCatalogo: vi.fn().mockResolvedValue(undefined) }))

import { POST } from "@/app/api/catalogo/items/[id]/duplicate/route"

const VARIANTES = [
  { etiqueta: "S", sku: "R-S", precio: 100, stock: 2, imagen_url: null, activo: true, orden: 0 },
  { etiqueta: "M", sku: "R-M", precio: null, stock: 0, imagen_url: "https://x/m.jpg", activo: false, orden: 1 },
]

function duplicar() {
  return POST(new Request("http://localhost/api/x", { method: "POST" }), { params: Promise.resolve({ id: "it-1" }) })
}

describe("POST /api/catalogo/items/[id]/duplicate — copia las variantes", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
  })

  it("la copia sale con las mismas variantes, de su organización", async () => {
    const items = createChainMock({ id: "it-2", nombre: "Remera", orden: 3, organization_id: "org-1" })
    const variantes = createChainMock(VARIANTES)
    mockSupabaseFrom({ catalogo_items: items, catalogo_variantes: variantes })

    const res = await duplicar()
    expect(res.status).toBe(201)
    expect(variantes.insert).toHaveBeenCalledWith(
      VARIANTES.map((v) => ({ ...v, organization_id: "org-1", item_id: "it-2" })),
    )
  })

  it("si no puede copiar las variantes, borra la copia", async () => {
    const items = createChainMock({ id: "it-2", nombre: "Remera", orden: 3 })
    const variantes = createChainMock(VARIANTES)
    variantes.insert = vi.fn().mockReturnValue(createChainMock(null, { message: "boom" }))
    mockSupabaseFrom({ catalogo_items: items, catalogo_variantes: variantes })

    const { status, body } = await parseResponse(await duplicar())
    expect(status).toBe(500)
    expect(body.error).toMatch(/variantes/)
    expect(items.delete).toHaveBeenCalled()
  })
})
