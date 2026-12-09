import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import {
  mockAuthSuccess,
  mockAuthError,
  createChainMock,
  parseResponse,
} from "./helpers"

vi.mock("@/lib/sucursal", () => ({
  sucursalParaEscritura: vi.fn(),
}))

import { sucursalParaEscritura } from "@/lib/sucursal"
import { supabaseAdmin } from "@/lib/supabase"
import { POST, calcularProximo } from "@/app/api/gastos-recurrentes/materializar/route"

describe("calcularProximo — MENSUAL no saltea meses por overflow de día", () => {
  it("31/01 con día 31 → 28/02 (NO 31/03: febrero no se saltea)", () => {
    expect(calcularProximo("2026-01-31", "MENSUAL", 31)).toBe("2026-02-28")
  })

  it("28/02 con día 31 → 31/03 (recupera el ancla en un mes de 31 días)", () => {
    expect(calcularProximo("2026-02-28", "MENSUAL", 31)).toBe("2026-03-31")
  })

  it("31/05 con día 31 → 30/06 (junio tiene 30, no saltea a julio)", () => {
    expect(calcularProximo("2026-05-31", "MENSUAL", 31)).toBe("2026-06-30")
  })

  it("cruza el año: 31/12 con día 31 → 31/01 del año siguiente", () => {
    expect(calcularProximo("2026-12-31", "MENSUAL", 31)).toBe("2027-01-31")
  })

  it("día del mes normal (15) avanza un mes", () => {
    expect(calcularProximo("2026-01-15", "MENSUAL", 15)).toBe("2026-02-15")
  })

  it("sin dia_del_mes: usa el día de la fecha y no desborda", () => {
    expect(calcularProximo("2026-01-31", "MENSUAL", null)).toBe("2026-02-28")
  })

  it("SEMANAL suma 7 días", () => {
    expect(calcularProximo("2026-01-10", "SEMANAL", null)).toBe("2026-01-17")
  })

  it("ANUAL suma un año", () => {
    expect(calcularProximo("2026-06-15", "ANUAL", null)).toBe("2027-06-15")
  })
})

const mockVencidos = [
  {
    id: "gr-1",
    concepto: "Alquiler",
    monto: 5000,
    metodo_pago: "EFECTIVO",
    categoria_gasto_id: null,
    observaciones: null,
    proximo_vencimiento: "2024-01-01",
    frecuencia: "MENSUAL",
    dia_del_mes: 1,
  },
  {
    id: "gr-2",
    concepto: "Internet",
    monto: 2000,
    metodo_pago: "TRANSFERENCIA",
    categoria_gasto_id: null,
    observaciones: null,
    proximo_vencimiento: "2024-01-01",
    frecuencia: "MENSUAL",
    dia_del_mes: 1,
  },
]

describe("POST /api/gastos-recurrentes/materializar", () => {
  beforeEach(() => vi.clearAllMocks())

  it("returns 401 when not authenticated", async () => {
    mockAuthError()
    const response = await POST()
    const { status } = await parseResponse(response)
    expect(status).toBe(401)
  })

  it("returns 500 when sucursalParaEscritura returns null", async () => {
    mockAuthSuccess()
    vi.mocked(sucursalParaEscritura).mockResolvedValue(null)

    const response = await POST()
    const { status } = await parseResponse(response)
    expect(status).toBe(500)
  })

  it("calls sucursalParaEscritura exactly once before the loop", async () => {
    mockAuthSuccess()
    vi.mocked(sucursalParaEscritura).mockResolvedValue("suc-A")

    const vencidosChain = createChainMock(mockVencidos)
    const sesionChain = createChainMock(null)
    const movChain = createChainMock({ id: "mov-1" })
    const updateChain = createChainMock(null)
    updateChain.then = (resolve: any) => resolve({ data: [{ id: "gr" }], error: null })

    vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
      if (table === "gastos_recurrentes") {
        const chain = createChainMock(mockVencidos)
        chain.update = vi.fn().mockReturnValue(updateChain)
        return chain as any
      }
      if (table === "sesiones_caja") return sesionChain as any
      if (table === "movimientos_caja") return movChain as any
      return createChainMock(null) as any
    })

    await POST()

    expect(sucursalParaEscritura).toHaveBeenCalledTimes(1)
  })

  it("stamps sucursal_id on every movimientos_caja INSERT", async () => {
    mockAuthSuccess()
    vi.mocked(sucursalParaEscritura).mockResolvedValue("suc-A")

    const insertPayloads: any[] = []
    const updateChain = createChainMock(null)
    updateChain.then = (resolve: any) => resolve({ data: [{ id: "gr" }], error: null })

    vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
      if (table === "gastos_recurrentes") {
        const chain = createChainMock(mockVencidos)
        chain.update = vi.fn().mockReturnValue(updateChain)
        return chain as any
      }
      if (table === "sesiones_caja") return createChainMock(null) as any
      if (table === "movimientos_caja") {
        const chain: any = {
          insert: vi.fn().mockImplementation((payload: any) => {
            insertPayloads.push(payload)
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: { id: "mov-x" }, error: null }),
            }
          }),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          lte: vi.fn().mockReturnThis(),
          is: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
        return chain as any
      }
      return createChainMock(null) as any
    })

    const response = await POST()
    const { status, body } = await parseResponse(response)

    expect(status).toBe(200)
    expect(insertPayloads.length).toBe(2)
    for (const payload of insertPayloads) {
      expect(payload.sucursal_id).toBe("suc-A")
    }
  })

  function setupInsertCapture(results: Array<{ data: any; error: any }>) {
    const insertPayloads: any[] = []
    const updateChain = createChainMock(null)
    updateChain.then = (resolve: any) => resolve({ data: [{ id: "gr" }], error: null })
    const single = vi.fn()
    for (const r of results) single.mockResolvedValueOnce(r)
    single.mockResolvedValue({ data: { id: "mov-x" }, error: null })

    vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
      if (table === "gastos_recurrentes") {
        const chain = createChainMock([mockVencidos[0]])
        chain.update = vi.fn().mockReturnValue(updateChain)
        return chain as any
      }
      if (table === "sesiones_caja") return createChainMock(null) as any
      if (table === "movimientos_caja") {
        const chain: any = {
          insert: vi.fn().mockImplementation((payload: any) => {
            insertPayloads.push(payload)
            return chain
          }),
          single,
        }
        chain.select = vi.fn().mockReturnValue(chain)
        return chain
      }
      return createChainMock(null) as any
    })
    return insertPayloads
  }

  it("marca cada movimiento generado con origen RECURRENTE", async () => {
    mockAuthSuccess()
    vi.mocked(sucursalParaEscritura).mockResolvedValue("suc-A")
    const payloads = setupInsertCapture([])

    await POST()

    expect(payloads[0]).toMatchObject({ origen: "RECURRENTE", es_recurrente: true })
  })

  it("sin la migracion 335 (PGRST204) reintenta sin origen y el gasto se materializa", async () => {
    mockAuthSuccess()
    vi.mocked(sucursalParaEscritura).mockResolvedValue("suc-A")
    const payloads = setupInsertCapture([
      {
        data: null,
        error: {
          code: "PGRST204",
          message: "Could not find the 'origen' column of 'movimientos_caja' in the schema cache",
        },
      },
    ])

    const response = await POST()
    const { body } = await parseResponse(response)

    expect(payloads).toHaveLength(2)
    expect(payloads[1]).not.toHaveProperty("origen")
    expect(body.generados).toBe(1)
  })
})

describe("POST /api/gastos-recurrentes/materializar — el vencimiento se toma antes de generar", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess()
    vi.mocked(sucursalParaEscritura).mockResolvedValue("suc-A")
  })
  afterEach(() => vi.useRealTimers())

  /**
   * `updates` responde, en orden, cada UPDATE de gastos_recurrentes (el que toma
   * el vencimiento y, si el movimiento falla, el que lo devuelve).
   */
  function montar(opts: {
    updates: Array<{ data: any; error: any }>
    insert?: { data: any; error: any }
    zona?: string
  }) {
    const updateCalls: Array<{ valores: any; filtros: Array<[string, unknown]> }> = []
    const inserts: any[] = []
    const lecturaVencidos = createChainMock([mockVencidos[0]])

    vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
      if (table === "organizations") {
        return createChainMock(opts.zona ? { zona_horaria: opts.zona } : null) as any
      }
      if (table === "gastos_recurrentes") {
        const chain: any = lecturaVencidos
        chain.update = vi.fn().mockImplementation((valores: any) => {
          const llamada = { valores, filtros: [] as Array<[string, unknown]> }
          const respuesta = opts.updates[updateCalls.length] ?? { data: null, error: null }
          updateCalls.push(llamada)
          const u: any = {
            eq: vi.fn().mockImplementation((col: string, val: unknown) => {
              llamada.filtros.push([col, val])
              return u
            }),
            select: vi.fn().mockImplementation(() => u),
            then: (resolve: any) => resolve(respuesta),
          }
          return u
        })
        return chain
      }
      if (table === "sesiones_caja") return createChainMock(null) as any
      if (table === "movimientos_caja") {
        const chain: any = {
          insert: vi.fn().mockImplementation((payload: any) => {
            inserts.push(payload)
            return chain
          }),
          single: vi.fn().mockResolvedValue(opts.insert ?? { data: { id: "mov-x" }, error: null }),
        }
        chain.select = vi.fn().mockReturnValue(chain)
        return chain
      }
      return createChainMock(null) as any
    })
    return { updateCalls, inserts, lecturaVencidos }
  }

  it("avanza el vencimiento condicionado al valor leído y recién después crea el movimiento", async () => {
    const { updateCalls, inserts } = montar({ updates: [{ data: [{ id: "gr-1" }], error: null }] })

    const { body } = await parseResponse(await POST())

    expect(updateCalls).toHaveLength(1)
    expect(updateCalls[0].valores).toEqual({ ultimo_generado: "2024-01-01", proximo_vencimiento: "2024-02-01" })
    expect(updateCalls[0].filtros).toEqual(
      expect.arrayContaining([
        ["id", "gr-1"],
        ["proximo_vencimiento", "2024-01-01"],
      ]),
    )
    expect(inserts).toHaveLength(1)
    expect(body.generados).toBe(1)
    expect(body.fallidos).toBeUndefined()
  })

  it("si otro pedido ya lo avanzó (0 filas) no genera el gasto otra vez", async () => {
    const { inserts } = montar({ updates: [{ data: [], error: null }] })

    const { status, body } = await parseResponse(await POST())

    expect(status).toBe(200)
    expect(inserts).toHaveLength(0)
    expect(body.generados).toBe(0)
  })

  it("si el update falla no crea el movimiento y lo informa", async () => {
    const { inserts } = montar({ updates: [{ data: null, error: { message: "boom" } }] })

    const { body } = await parseResponse(await POST())

    expect(inserts).toHaveLength(0)
    expect(body.generados).toBe(0)
    expect(body.fallidos).toEqual([{ id: "gr-1", concepto: "Alquiler" }])
  })

  it("si el movimiento no se puede crear devuelve el vencimiento a como estaba", async () => {
    const { updateCalls } = montar({
      updates: [
        { data: [{ id: "gr-1" }], error: null },
        { data: null, error: null },
      ],
      insert: { data: null, error: { code: "XX000", message: "fallo" } },
    })

    const { body } = await parseResponse(await POST())

    expect(body.generados).toBe(0)
    expect(body.fallidos).toEqual([{ id: "gr-1", concepto: "Alquiler" }])
    expect(updateCalls).toHaveLength(2)
    expect(updateCalls[1].valores).toMatchObject({ proximo_vencimiento: "2024-01-01" })
    expect(updateCalls[1].filtros).toEqual(expect.arrayContaining([["proximo_vencimiento", "2024-02-01"]]))
  })

  it("'hoy' es el día de la organización: a las 22:00 de Argentina no genera lo de mañana", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    // 22:00 del 9/12 en Argentina = 01:00 UTC del 10/12.
    vi.setSystemTime(new Date("2026-12-10T01:00:00.000Z"))
    const { lecturaVencidos } = montar({
      updates: [{ data: [{ id: "gr-1" }], error: null }],
      zona: "America/Argentina/Buenos_Aires",
    })

    await POST()

    expect(lecturaVencidos.lte).toHaveBeenCalledWith("proximo_vencimiento", "2026-12-09")
  })
})
