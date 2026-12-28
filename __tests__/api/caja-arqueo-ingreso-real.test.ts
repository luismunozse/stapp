import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, parseResponse } from "./helpers"

vi.mock("@/lib/caja-utils", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/caja-utils")>()),
  fetchMovimientosDia: vi.fn(),
}))

import { supabaseAdmin } from "@/lib/supabase"
import { fetchMovimientosDia } from "@/lib/caja-utils"
import { GET } from "@/app/api/caja/sesiones/[id]/cerrar/route"

const mov = (monto: number, metodoPago: string, extra: object = {}) =>
  ({ tipo: "VENTA", referenciaId: "r", referenciaNumero: "1", monto, metodoPago, esEgreso: false, ...extra }) as any

describe("GET /api/caja/sesiones/[id]/cerrar — ingreso real del turno", () => {
  beforeEach(() => vi.clearAllMocks())

  it("sale de todos los medios de pago; el saldo inicial solo cuenta para el efectivo", async () => {
    mockAuthSuccess()
    vi.mocked(fetchMovimientosDia).mockResolvedValue([
      mov(700, "EFECTIVO"),
      mov(200, "EFECTIVO", { esEgreso: true }),
      mov(10000, "TARJETA_CREDITO", { costoFinancieroMonto: 800 }),
    ])
    vi.mocked(supabaseAdmin.from).mockImplementation(() => {
      const chain = createChainMock(null)
      chain.single = vi.fn().mockResolvedValue({
        data: { id: "ses-1", organization_id: "org-1", estado: "ABIERTA", saldo_inicial: "1000", opened_at: "2026-12-22T09:00:00Z", sucursal_id: null },
        error: null,
      })
      return chain as any
    })

    const { status, body } = await parseResponse(
      await GET(new Request("http://localhost/api/caja/sesiones/ses-1/cerrar"), { params: Promise.resolve({ id: "ses-1" }) })
    )

    expect(status).toBe(200)
    expect(body).toMatchObject({ esperado: 1500, totalCostosFinancieros: 800, totalTurno: 10500, ingresoReal: 9700 })
  })
})
