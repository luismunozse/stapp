/**
 * POST /api/inventario/precios/execute — the stock column of "Actualizar precios y stock".
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, parseResponse, createPostRequest } from "./helpers"

vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), revalidatePath: vi.fn() }))
vi.mock("@/lib/depositos", () => ({ depositoPorDefecto: vi.fn() }))

import { supabaseAdmin } from "@/lib/supabase"
import { depositoPorDefecto } from "@/lib/depositos"
import { revalidateTag } from "next/cache"
import { POST } from "@/app/api/inventario/precios/execute/route"

const URL = "http://localhost:3000/api/inventario/precios/execute"

const ITEMS = [
  { id: "inv-1", codigo: "A1", stock: 5, trackea_series: false, trackea_lotes: false, es_kit: false, tipo_kit: null },
  { id: "inv-2", codigo: "A2", stock: 3, trackea_series: true, trackea_lotes: false, es_kit: false, tipo_kit: null },
  { id: "inv-3", codigo: "A3", stock: 1, trackea_series: false, trackea_lotes: false, es_kit: false, tipo_kit: null },
]

function rpcCalls(name: string) {
  return vi.mocked(supabaseAdmin.rpc).mock.calls.filter((c) => c[0] === name)
}

describe("POST /api/inventario/precios/execute — stock", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess()
    vi.mocked(depositoPorDefecto).mockResolvedValue("dep-A")
    vi.mocked(supabaseAdmin.from).mockImplementation(() => createChainMock(ITEMS) as any)
    vi.mocked(supabaseAdmin.rpc).mockImplementation((async (name: string, args: any) => {
      if (name === "apply_precios_batch") return { data: { updated: args.p_updates.length, skipped: 0, notFound: [] }, error: null }
      if (name === "adjust_stock_atomic") {
        if (args.p_inventario_id === "inv-3") return { data: null, error: { code: "P0010", message: "x" } }
        return { data: { changed: true, stock: 0 }, error: null }
      }
      return { data: null, error: null }
    }) as any)
  })

  it("adds the units from the spreadsheet as an ENTRADA, not the computed total", async () => {
    const res = await POST(
      createPostRequest({ updates: [{ id: "inv-1", stockValor: 10 }], stockModo: "sumar", motivo: "Factura 12" }, URL)
    )
    const { status, body: data } = await parseResponse(res)
    expect(status).toBe(200)
    expect(data.stockActualizados).toBe(1)
    const [, args] = rpcCalls("adjust_stock_atomic")[0]
    expect(args).toMatchObject({
      p_inventario_id: "inv-1",
      p_organization_id: "org-1",
      p_mode: "delta",
      p_value: 10,
      p_tipo: "ENTRADA",
      p_referencia_tipo: "IMPORTACION_EXCEL",
      p_deposito_id: "dep-A",
      p_motivo: "Importación desde Excel: Factura 12",
    })
    // No price columns: the price RPC is not called.
    expect(rpcCalls("apply_precios_batch")).toHaveLength(0)
    expect(revalidateTag).toHaveBeenCalledWith("catalogo", "max")
  })

  it("sets the stock as an AJUSTE in 'reemplazar' mode", async () => {
    await POST(createPostRequest({ updates: [{ id: "inv-1", stockValor: 7 }], stockModo: "reemplazar" }, URL))
    const [, args] = rpcCalls("adjust_stock_atomic")[0]
    expect(args).toMatchObject({ p_mode: "absolute", p_value: 7, p_tipo: "AJUSTE" })
  })

  it("skips products with series and reports the RPC errors, applying the rest", async () => {
    const res = await POST(
      createPostRequest(
        {
          updates: [
            { id: "inv-1", precioVentaNuevo: 1500, stockValor: 2 },
            { id: "inv-2", stockValor: 4 },
            { id: "inv-3", stockValor: 1 },
          ],
          stockModo: "sumar",
        },
        URL
      )
    )
    const { body: data } = await parseResponse(res)
    expect(data.updated).toBe(1)
    expect(data.stockActualizados).toBe(1)
    expect(data.stockSaltados).toEqual([{ id: "inv-2", codigo: "A2", message: expect.stringMatching(/serie/) }])
    expect(data.stockErrores).toEqual([{ id: "inv-3", codigo: "A3", message: expect.stringMatching(/depósito/) }])
    expect(rpcCalls("adjust_stock_atomic").map(([, a]: any) => a.p_inventario_id).sort()).toEqual(["inv-1", "inv-3"])
    const [, precios] = rpcCalls("apply_precios_batch")[0] as any
    expect(precios.p_updates).toEqual([{ id: "inv-1", precio_compra_nuevo: null, precio_venta_nuevo: 1500 }])
  })

  it("reports a product of another organization as not found without touching it", async () => {
    const res = await POST(createPostRequest({ updates: [{ id: "inv-otra", stockValor: 4 }], stockModo: "sumar" }, URL))
    const { body: data } = await parseResponse(res)
    expect(data.stockErrores).toEqual([{ id: "inv-otra", codigo: null, message: "Producto no encontrado" }])
    expect(rpcCalls("adjust_stock_atomic")).toHaveLength(0)
  })

  it("asks for the mode when stock comes without one", async () => {
    const res = await POST(createPostRequest({ updates: [{ id: "inv-1", stockValor: 4 }] }, URL))
    const { status, body: data } = await parseResponse(res)
    expect(status).toBe(400)
    expect(data.error).toMatch(/suma o reemplaza/)
    expect(rpcCalls("adjust_stock_atomic")).toHaveLength(0)
  })

  it("rejects a fractional or negative stock", async () => {
    for (const stockValor of [2.5, -1]) {
      const res = await POST(createPostRequest({ updates: [{ id: "inv-1", stockValor }], stockModo: "sumar" }, URL))
      expect(res.status).toBe(400)
    }
  })

  it("si no puede leer los productos del stock, no llega a cambiar ningún precio", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.mocked(supabaseAdmin.from).mockImplementation(() => createChainMock(null, { message: "URI too long" }) as any)
    const res = await POST(
      createPostRequest({ updates: [{ id: "inv-1", precioVentaNuevo: 1500, stockValor: 2 }], stockModo: "sumar" }, URL)
    )
    expect(res.status).toBe(500)
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled()
  })

  it("si no puede resolver el depósito, tampoco cambia precios", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.mocked(depositoPorDefecto).mockRejectedValue(new Error("sin conexión"))
    const res = await POST(
      createPostRequest({ updates: [{ id: "inv-1", precioVentaNuevo: 1500, stockValor: 2 }], stockModo: "sumar" }, URL)
    )
    expect(res.status).toBe(500)
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled()
  })

  it("lee los productos y guarda el IVA de a 200 ids como mucho", async () => {
    const inventario = createChainMock([])
    vi.mocked(supabaseAdmin.from).mockImplementation(((table: string) =>
      table === "organizations" ? createChainMock({ pais: "AR" }) : inventario) as any)
    const updates = Array.from({ length: 450 }, (_, i) => ({ id: `inv-${i}`, stockValor: 1, ivaTasa: 21 }))
    const res = await POST(createPostRequest({ updates, stockModo: "sumar" }, URL))
    expect(res.status).toBe(200)
    // 200 + 200 + 50, una vez para el stock y otra para el IVA.
    expect(inventario.in.mock.calls.map(([, ids]) => ids.length)).toEqual([200, 200, 50, 200, 200, 50])
  })

  describe("IVA column", () => {
    function chains() {
      const inventario = createChainMock([{ id: "inv-1" }, { id: "inv-3" }])
      vi.mocked(supabaseAdmin.from).mockImplementation(((table: string) =>
        table === "organizations" ? createChainMock({ pais: "AR" }) : table === "inventario" ? inventario : createChainMock(ITEMS)) as any)
      return inventario
    }

    it("sets the rate only on rows that carry one", async () => {
      const inventario = chains()
      const res = await POST(
        createPostRequest(
          { updates: [{ id: "inv-1", ivaTasa: 10.5 }, { id: "inv-2", ivaTasa: null }, { id: "inv-3", ivaTasa: 10.5 }] },
          URL
        )
      )
      const { status, body: data } = await parseResponse(res)
      expect(status).toBe(200)
      expect(data.ivaActualizados).toBe(2)
      expect(data.ivaErrores).toEqual([])
      expect(inventario.update).toHaveBeenCalledTimes(1)
      expect(inventario.update).toHaveBeenCalledWith({ iva_tasa: 10.5 })
      expect(inventario.in).toHaveBeenCalledWith("id", ["inv-1", "inv-3"])
      expect(inventario.eq).toHaveBeenCalledWith("organization_id", "org-1")
      expect(rpcCalls("apply_precios_batch")).toHaveLength(0)
    })

    it("leaves the rate untouched when no row has one (no update, no country lookup)", async () => {
      const inventario = chains()
      await POST(createPostRequest({ updates: [{ id: "inv-1", precioVentaNuevo: 100 }] }, URL))
      expect(inventario.update).not.toHaveBeenCalled()
      expect(vi.mocked(supabaseAdmin.from).mock.calls.some(([t]) => t === "organizations")).toBe(false)
    })

    it("reports a rate the country does not admit and does not apply it", async () => {
      const inventario = chains()
      const res = await POST(
        createPostRequest({ updates: [{ id: "inv-1", ivaTasa: 19 }, { id: "inv-3", ivaTasa: 21 }] }, URL)
      )
      const { body: data } = await parseResponse(res)
      expect(data.ivaErrores).toEqual([{ id: "inv-1", codigo: null, message: "IVA no admitido" }])
      expect(inventario.update).toHaveBeenCalledTimes(1)
      expect(inventario.update).toHaveBeenCalledWith({ iva_tasa: 21 })
      expect(inventario.in).toHaveBeenCalledWith("id", ["inv-3"])
    })
  })
})
