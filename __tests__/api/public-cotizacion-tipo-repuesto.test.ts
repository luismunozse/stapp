import { describe, it, expect, vi, beforeEach } from "vitest"
import { createChainMock, mockSupabaseFrom, parseResponse } from "./helpers"

vi.mock("@/lib/cotizacion-pdf", () => ({ buildCotizacionPdfExtras: vi.fn().mockResolvedValue({}) }))

import { GET } from "@/app/api/public/cotizaciones/[token]/route"

const TOKEN = "a".repeat(32)
const cotizacion = {
  id: "c1", numero_cotizacion: "P-1", estado: "ACEPTADA", total: 100, public_token: TOKEN, organization_id: "org-1",
  clientes: { nombre: "Ana" },
  ordenes_servicio: {
    id: "o1", numero_orden: 7, dispositivo: "A52", clientes: { nombre: "Ana" },
    organizations: { id: "org-1", nombre: "Taller", telefono: "11 4444-1111", direccion: "Casa Central 1" },
    sucursales: { direccion: "Sucursal Norte 22", telefono: null, deleted_at: null },
  },
  items_cotizacion: [{ id: "i1", descripcion: "Módulo", cantidad: 1, precio_unitario: 100, subtotal: 100, tipo_repuesto: "ORIGINAL" }],
}

describe("GET /api/public/cotizaciones/[token]", () => {
  beforeEach(() => vi.clearAllMocks())

  it("pide y devuelve si el repuesto es original, alternativo o reciclado", async () => {
    const cadena = createChainMock(cotizacion)
    mockSupabaseFrom({ cotizaciones: cadena })
    const { body } = await parseResponse(await GET(new Request("http://x"), { params: Promise.resolve({ token: TOKEN }) }))
    // Sin la columna en el select la respuesta decía siempre "NO_APLICA".
    expect(cadena.select.mock.calls[0][0]).toMatch(/items_cotizacion \([^)]*tipo_repuesto/)
    expect(body.items[0].tipoRepuesto).toBe("ORIGINAL")
  })

  it("muestra la dirección de la sucursal de la orden", async () => {
    mockSupabaseFrom({ cotizaciones: createChainMock(cotizacion) })
    const { body } = await parseResponse(await GET(new Request("http://x"), { params: Promise.resolve({ token: TOKEN }) }))
    expect(body.organizacion).toMatchObject({ direccion: "Sucursal Norte 22", telefono: "11 4444-1111" })
  })
})
