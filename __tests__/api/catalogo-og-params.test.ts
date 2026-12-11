import { describe, it, expect, vi, beforeEach } from "vitest"
import { createChainMock, mockSupabaseFrom } from "./helpers"

// Next 16 entrega `params` como promesa. Sin el await el slug quedaba
// undefined y la vista previa al compartir salía siempre genérica.
vi.mock("next/og", () => ({
  ImageResponse: class {
    constructor(public element: unknown, public init: unknown) {}
  },
}))

import CatalogoOG from "@/app/catalogo/[slug]/opengraph-image"
import ItemOG from "@/app/catalogo/[slug]/[itemId]/opengraph-image"

beforeEach(() => vi.clearAllMocks())

describe("opengraph-image del catálogo", () => {
  it("busca el catálogo por el slug de la URL", async () => {
    const config = createChainMock(null)
    mockSupabaseFrom({ catalogo_config: config })
    await CatalogoOG({ params: Promise.resolve({ slug: "mi-taller" }) })
    expect(config.eq).toHaveBeenCalledWith("slug", "mi-taller")
  })

  it("la del producto busca por slug e id del producto", async () => {
    const config = createChainMock({ titulo: "X", color_primary: "#111111", organization_id: "org-1", activo: true })
    const items = createChainMock(null)
    const orgs = createChainMock(null)
    mockSupabaseFrom({ catalogo_config: config, catalogo_items: items, organizations: orgs })
    await ItemOG({ params: Promise.resolve({ slug: "mi-taller", itemId: "item-9" }) })
    expect(config.eq).toHaveBeenCalledWith("slug", "mi-taller")
    expect(items.eq).toHaveBeenCalledWith("id", "item-9")
  })
})
