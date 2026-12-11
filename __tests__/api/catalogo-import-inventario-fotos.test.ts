import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createPostRequest, parseResponse } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

vi.mock("@/lib/catalogo/revalidate", () => ({ revalidateCatalogo: vi.fn() }))

import { POST } from "@/app/api/catalogo/items/import-inventario/route"

let copy: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthSuccess({ role: "ADMIN" })
  copy = vi.fn().mockResolvedValue({ data: { path: "x" }, error: null })
  vi.mocked(supabaseAdmin.storage.from).mockReturnValue({ copy } as never)
})

describe("POST /api/catalogo/items/import-inventario — fotos", () => {
  it("copia las fotos del inventario al catálogo, la principal primero", async () => {
    const catalogo = createChainMock([])
    mockSupabaseFrom({
      inventario: createChainMock([
        { id: "con", nombre: "Con fotos", descripcion: null, precio_venta: 100, moneda: null, imagen_path: "org-1/p.jpg" },
        { id: "viejo", nombre: "Viejo", descripcion: null, precio_venta: 100, moneda: null, imagen_path: "org-1/v.png" },
        { id: "sin", nombre: "Sin", descripcion: null, precio_venta: 100, moneda: null, imagen_path: null },
      ]),
      inventario_imagenes: createChainMock([
        { inventario_id: "con", path: "org-1/p.jpg", es_principal: true, orden: 1 },
        { inventario_id: "con", path: "org-1/s.webp", es_principal: false, orden: 0 },
      ]),
      catalogo_items: catalogo,
    })

    const { status, body } = await parseResponse(await POST(createPostRequest({ inventarioIds: ["con", "viejo", "sin"] })))

    expect(status).toBe(200)
    expect(body.conFoto).toBe(2)
    expect(copy).toHaveBeenCalledTimes(3)
    expect(copy.mock.calls[0][0]).toBe("org-1/p.jpg")
    expect(copy.mock.calls[0][2]).toEqual({ destinationBucket: "catalogo" })
    expect(supabaseAdmin.storage.from).toHaveBeenCalledWith("fotos-inventario")

    const filas = catalogo.insert.mock.calls[0][0] as { inventario_id: string; imagen_url: string | null; imagenes: string[] }[]
    const con = filas.find((f) => f.inventario_id === "con")!
    expect(con.imagen_url).toMatch(/^https:\/\/storage\.test\/catalogo\/org-1\/inv-.*\.jpg$/)
    expect(con.imagenes).toHaveLength(1)
    expect(con.imagenes[0]).toMatch(/\.webp$/)
    expect(filas.find((f) => f.inventario_id === "viejo")!.imagen_url).toMatch(/\.png$/)
    expect(filas.find((f) => f.inventario_id === "sin")!.imagen_url).toBeNull()
  })

  it("si una copia falla, el producto entra igual, sin esa foto", async () => {
    copy.mockResolvedValue({ data: null, error: { message: "boom" } })
    const catalogo = createChainMock([])
    mockSupabaseFrom({
      inventario: createChainMock([
        { id: "con", nombre: "Con", descripcion: null, precio_venta: 100, moneda: null, imagen_path: "org-1/p.jpg" },
      ]),
      inventario_imagenes: createChainMock([]),
      catalogo_items: catalogo,
    })
    const { status, body } = await parseResponse(await POST(createPostRequest({ inventarioIds: ["con"] })))
    expect(status).toBe(200)
    expect(body.conFoto).toBe(0)
    expect(catalogo.insert.mock.calls[0][0][0].imagen_url).toBeNull()
  })
})
