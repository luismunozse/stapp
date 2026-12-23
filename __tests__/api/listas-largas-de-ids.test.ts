// @vitest-environment node
/**
 * Los filtros viajan en la dirección de la consulta: con más de unos 400 ids se pasa del
 * largo que acepta el servidor y se rechaza entera. Acá la base en memoria rechaza esos
 * pedidos, como la real.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"
import { createPostRequest, mockAuthSuccess, parseResponse } from "./helpers"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"
import { resolverConfigMoneda } from "@/lib/currency/config-moneda"

const borradosAuditados = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
vi.mock("@/lib/audit", () => ({ createAuditLogger: vi.fn(() => ({ delete: borradosAuditados })) }))
vi.mock("@/lib/currency/tipo-cambio.server", () => ({
  cargarConfigMoneda: vi.fn(async () => ({ config: resolverConfigMoneda({} as never, "AR"), fila: null })),
}))
vi.mock("@/lib/inventario-iva", () => ({ validarTasaIvaProducto: vi.fn().mockResolvedValue(null) }))

import { PATCH as accionMasiva } from "@/app/api/inventario/bulk/route"
import { POST as ajustarServicios } from "@/app/api/servicios/ajuste-precios/route"
import { cobrosDeOrdenes } from "@/lib/facturacion/pagos-remito"

const MAX_IDS_EN_URL = 400
const TOTAL = 900
const ids = (prefijo: string) => Array.from({ length: TOTAL }, (_, i) => `${prefijo}-${String(i).padStart(4, "0")}`)

function montar(tablas: Record<string, Record<string, unknown>[]>) {
  const memoria = montarSupabaseEnMemoria(tablas, { maxFilas: 1000 })
  const original = vi.mocked(supabaseAdmin.from).getMockImplementation()!
  const vigilar = (cadena: any): any =>
    new Proxy(cadena, {
      get(destino, propiedad) {
        const valor = destino[propiedad]
        if (typeof valor !== "function" || propiedad === "then") return typeof valor === "function" ? valor.bind(destino) : valor
        return (...args: any[]) => {
          if (propiedad === "in" && args[1].length > MAX_IDS_EN_URL) {
            const rechazo: any = new Proxy({}, {
              get: (_d, p) => (p === "then" ? (ok: any) => ok({ data: null, error: { message: "Request-URI Too Large" } }) : () => rechazo),
            })
            return rechazo
          }
          return vigilar(valor.apply(destino, args))
        }
      },
    })
  vi.mocked(supabaseAdmin.from).mockImplementation(((t: string) => vigilar(original(t))) as never)
  return memoria
}

let errores: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vi.clearAllMocks()
  errores = vi.spyOn(console, "error").mockImplementation(() => {})
  mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
})
afterEach(() => errores.mockRestore())

describe("acciones masivas de inventario con cientos de artículos", () => {
  const ORG = { id: "org-1", vendedores_administran_inventario: false }
  const articulos = ids("inv").map((id) => ({
    id, organization_id: "org-1", codigo: id, nombre: id, categoria: "Vieja", proveedor_id: null, stock_minimo: null, iva_tasa: null,
    deleted_at: null, deleted_by: null, updated_at: null,
  }))
  const pedir = async (action: string, payload?: unknown) =>
    parseResponse(
      await accionMasiva(new Request("http://localhost:3000/api/inventario/bulk", {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: ids("inv"), action, payload }),
      }))
    )

  it.each([
    ["archive", undefined],
    ["set_category", { categoria: "Nueva" }],
    ["set_proveedor", { proveedorId: null }],
    ["set_stock_minimo", { stockMinimo: 3 }],
    ["set_iva", { ivaTasa: 21 }],
  ])("%s alcanza a todos", async (action, payload) => {
    montar({ organizations: [ORG], inventario: articulos })
    expect(await pedir(action, payload)).toEqual({ status: 200, body: { updated: TOTAL, blocked: [] } })
  })

  it("delete borra los libres, separa los que están en uso y audita lo borrado", async () => {
    const enUso = ids("inv").slice(0, 450)
    const memoria = montar({
      organizations: [ORG], inventario: articulos, items_devolucion: [], items_orden_compra: [],
      repuestos_orden: enUso.map((id, i) => ({ id: `r-${String(i).padStart(4, "0")}`, inventario_id: id })),
    })
    const { status, body } = await pedir("delete")
    expect(status).toBe(200)
    expect(body.updated).toBe(TOTAL - enUso.length)
    expect(body.blocked).toHaveLength(enUso.length)
    expect(borradosAuditados).toHaveBeenCalledTimes(TOTAL - enUso.length)
    const borrados = memoria.escrituras.filter((e) => e.operacion === "delete").flatMap((e) => e.filtros.find(([m]) => m === "in")![2] as string[])
    expect(borrados.some((id) => enUso.includes(id))).toBe(false)
  })
})

it("ajuste de precios de servicios: cientos de servicios de una vez", async () => {
  montar({
    servicios: ids("srv").map((id) => ({ id, organization_id: "org-1", precio: 1000, moneda: null, variantes: null, deleted_at: null })),
  })
  const { status, body } = await parseResponse(await ajustarServicios(createPostRequest({ ids: ids("srv"), porcentaje: 10, redondeo: 0 })))
  expect(status).toBe(200)
  expect(body).toEqual({ actualizados: TOTAL, fallidos: 0, sinCambios: 0 })
})

it("remitos: con cientos de órdenes también se leen sus cobros", async () => {
  montar({
    cobros_orden: ids("ord").map((orden_id, i) => ({
      id: `k-${String(i).padStart(4, "0")}`, orden_id, monto: 100, metodo_pago: "EFECTIVO", numero_referencia: null, observaciones: null,
      cuotas: null, recargo_porcentaje: null, monto_original: null, created_at: "2026-12-01T00:00:00Z", anulado: i === 0,
    })),
  })
  const cobros = await cobrosDeOrdenes(ids("ord"))
  expect(cobros.size).toBe(TOTAL - 1)
  expect(errores).not.toHaveBeenCalled()
})
