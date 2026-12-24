import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, parseResponse } from "./helpers"

const { sendCotizacionEmail } = vi.hoisted(() => ({ sendCotizacionEmail: vi.fn() }))
vi.mock("@/lib/subscriptions", () => ({ hasPlanFeature: vi.fn().mockResolvedValue(true) }))
vi.mock("@/lib/pdf", () => ({ generateCotizacionPDF: vi.fn().mockResolvedValue(Buffer.from("pdf")) }))
vi.mock("@/lib/email", () => ({ sendCotizacionEmail }))

import { POST } from "@/app/api/cotizaciones/[id]/enviar/route"

describe("POST /api/cotizaciones/[id]/enviar: datos del correo", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sendCotizacionEmail.mockResolvedValue(undefined)
    mockAuthSuccess()
  })

  it("un presupuesto sin orden manda el taller, su casilla y el enlace público", async () => {
    mockSupabaseFrom({
      cotizaciones: createChainMock({
        id: "c1", estado: "BORRADOR", organization_id: "org-1", orden_id: null, public_token: "t".repeat(32),
        numero_cotizacion: "P-1", total: 100, ordenes_servicio: null, sectores_cliente: null,
        clientes: { nombre: "Ana", email: "ana@test.com" }, items_cotizacion: [{ id: "i1", descripcion: "x" }],
      }),
      organizations: createChainMock({ id: "org-1", nombre: "Centro SRL", nombre_mostrar: null, slug: "centro", email: "hola@centro.com" }),
      items_cotizacion: createChainMock([]),
    })
    const { status } = await parseResponse(
      await POST(new Request("http://localhost/x", { method: "POST" }), { params: Promise.resolve({ id: "c1" }) }),
    )
    expect(status).toBe(200)
    expect(sendCotizacionEmail.mock.calls[0][0]).toMatchObject({
      nombreTaller: "Centro SRL", slug: "centro", publicToken: "t".repeat(32), emailTaller: "hola@centro.com", esInforme: false,
    })
  })
})
