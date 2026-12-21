// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, mockSupabaseFrom, createChainMock, createPostRequest } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"
import { getRecargosMetodo } from "@/lib/recargos"
import { cargarConfigMoneda, resolverTipoCambio } from "@/lib/currency/tipo-cambio.server"
import { resolverConfigMoneda } from "@/lib/currency/config-moneda"

vi.mock("@/lib/recargos", async (orig) => {
  const actual = (await orig()) as any
  return { ...actual, getRecargosMetodo: vi.fn().mockResolvedValue({}) }
})
vi.mock("@/lib/audit", () => ({ createAuditLogger: () => ({ create: vi.fn() }) }))
vi.mock("@/lib/webhooks/dispatcher", () => ({ emitWebhookEvent: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/currency/tipo-cambio.server", () => ({
  cargarConfigMoneda: vi.fn(),
  resolverTipoCambio: vi.fn(),
}))

import { POST } from "@/app/api/ventas/route"

const configUsd = {
  config: {
    ...resolverConfigMoneda({ multimoneda_habilitada: true, moneda_extranjera: "USD" } as any, "AR"),
    habilitada: true,
    redondeoConversion: 10,
  },
  fila: null,
}
const tcOk = { disponible: true, valor: 1200, fuente: "BLUE", moneda: "USD", en: "x", estado: "vivo" } as any

// Un solo chain atiende los dos selects de inventario (moneda e iva_tasa).
const invFila = (id: string, iva_tasa: number | null, extra: Record<string, unknown> = {}) => ({
  id, nombre: id, moneda: null, precio_venta: 100, precio_compra: 50, iva_tasa, ...extra,
})

const ventasChain: any = createChainMock({ id: "v1", numero_venta: 1, total: 0 })

function wire(inventario: any, regimen = "INCLUIDO") {
  const depositosChain: any = {}
  for (const m of ["select", "eq", "is"]) depositosChain[m] = vi.fn().mockReturnValue(depositosChain)
  depositosChain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
  mockSupabaseFrom({
    inventario,
    organizations: createChainMock({ iva_regimen: regimen, iva_tasa: 21, pais: "AR" }),
    sucursales: createChainMock({ id: "suc" }),
    depositos: depositosChain,
    ventas: ventasChain,
    clientes: createChainMock({ id: "c1" }),
  })
}

const linea = (o: Record<string, unknown>) => ({
  descripcion: "X",
  cantidad: 1,
  precioUnitario: 121,
  diasGarantia: 0,
  descuento: 0,
  tipoDescuento: "MONTO",
  porcentajeDescuento: 0,
  ...o,
})
const venta = (items: unknown[], extra: Record<string, unknown> = {}) => ({
  clienteNombre: "Juan",
  items,
  metodoPago: "EFECTIVO",
  ...extra,
})
const post = (b: unknown) => POST(createPostRequest(b, "http://localhost/api/ventas"))
const rpcParams = () => vi.mocked(supabaseAdmin.rpc).mock.calls[0][1] as any

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthSuccess({ role: "ADMIN" })
  vi.mocked(cargarConfigMoneda).mockResolvedValue(configUsd as any)
  vi.mocked(resolverTipoCambio).mockResolvedValue(tcOk)
  vi.mocked(getRecargosMetodo).mockResolvedValue({} as any)
  vi.mocked(supabaseAdmin.rpc).mockResolvedValue({
    data: { ventaId: "v1", numeroVenta: 1, garantias: [], items: ["i1"] },
    error: null,
  } as any)
})

describe("POST /api/ventas: IVA por producto", () => {
  it("cada línea graba la tasa de su producto; la libre y la sin tasa usan la del negocio", async () => {
    wire(createChainMock([invFila("a", 10.5), invFila("b", null)]))
    const res = await post(
      venta([
        linea({ inventarioId: "a", precioUnitario: 110.5 }),
        linea({ inventarioId: "b" }),
        linea({}),
      ])
    )
    expect(res.status).toBe(201)
    const p = rpcParams()
    expect(p.p_items.map((i: any) => i.ivaTasa)).toEqual([10.5, 21, 21])
    // INCLUIDO: el IVA va dentro del precio. 110,5 trae 10,5 sobre 100; 121 trae 21 sobre 100 (x2).
    expect(p.p_total).toBe(352.5)
    expect(ventasChain.update).toHaveBeenCalledWith(
      expect.objectContaining({ iva_neto: 300, iva_monto: 52.5, iva_tasa: 21 })
    )
  })

  it("ignora la ivaTasa que mande el body", async () => {
    wire(createChainMock([invFila("a", 10.5)]))
    await post(venta([linea({ inventarioId: "a", precioUnitario: 110.5, ivaTasa: 0 })]))
    expect(rpcParams().p_items[0].ivaTasa).toBe(10.5)
  })

  it("régimen EXENTO: manda la tasa igual (snapshot) e iva 0", async () => {
    wire(createChainMock([invFila("a", 10.5)]), "EXENTO")
    await post(venta([linea({ inventarioId: "a" })]))
    const p = rpcParams()
    expect(p.p_items[0].ivaTasa).toBe(10.5)
    expect(p.p_total).toBe(121)
    expect(ventasChain.update).not.toHaveBeenCalled()
  })

  it("columna iva_tasa inexistente (42703): vende a la tasa del negocio y la moneda sigue andando", async () => {
    const inv: any = createChainMock([
      invFila("u", null, { moneda: "USD", precio_venta: 10, precio_compra: 6 }),
    ])
    inv.select = vi.fn().mockImplementation((cols: string) => {
      if (cols.includes("iva_tasa") && !cols.includes("moneda")) {
        const fallo = createChainMock(null, { code: "42703", message: "no column iva_tasa" })
        return fallo
      }
      return createChainMock([invFila("u", null, { moneda: "USD", precio_venta: 10, precio_compra: 6 })])
    })
    wire(inv, "EXENTO")
    const res = await post(venta([linea({ inventarioId: "u" })], { tipoCambio: 1200 }))
    expect(res.status).toBe(201)
    const p = rpcParams()
    expect(p.p_items[0]).toMatchObject({ monedaOrigen: "USD", precioOrigen: 10, ivaTasa: 21 })
    expect(p.p_total).toBe(12000)
  })
})
