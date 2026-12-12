// @vitest-environment node
/**
 * PostgREST answers at most 1000 rows per request, with no error. These routes read "everything"
 * in one request (some with a `.limit(10000)` that never applied), so past 1000 rows the files and
 * the totals came out short without saying so. The store here cuts every read at 1000 rows like
 * the real server: a route that does not paginate fails these.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextRequest } from "next/server"
import { mockAuthSuccess, parseResponse } from "./helpers"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"
import { MAX_IDS_ACCION_MASIVA } from "@/lib/inventario-bulk"

vi.mock("@/lib/audit", () => ({
  createAuditLogger: vi.fn(() => ({ delete: vi.fn().mockResolvedValue(undefined) })),
  logAudit: vi.fn().mockResolvedValue(undefined),
}))

import { GET as exportGet } from "@/app/api/export/[entity]/route"
import { GET as statsGet } from "@/app/api/inventario/stats/route"
import { GET as summaryGet } from "@/app/api/inventario/summary/route"
import { GET as proveedoresStatsGet } from "@/app/api/proveedores/stats/route"
import { GET as proveedorStatsGet } from "@/app/api/proveedores/[id]/stats/route"
import { GET as comparativaGet } from "@/app/api/proveedores/[id]/comparativa/route"
import { DELETE as wipeDelete } from "@/app/api/inventario/all/route"
import { PATCH as bulkPatch } from "@/app/api/inventario/bulk/route"
import { GET as candidatosGet } from "@/app/api/facturacion/candidatos/route"

const MAX_FILAS = 1000
const n = (i: number) => String(i).padStart(5, "0")

const item = (i: number, extra: Record<string, unknown> = {}) => ({
  id: `inv-${n(i)}`,
  organization_id: "org-1",
  codigo: `C-${n(i)}`,
  nombre: `Item ${n(i)}`,
  categoria: "Repuestos",
  tipo_dispositivo: null,
  stock: 10,
  stock_reservado: 0,
  stock_minimo: null,
  precio_compra: 100,
  precio_venta: 200,
  proveedor_id: "prov-1",
  proveedores: { id: "prov-1", nombre: "Proveedor Uno" },
  moneda: null,
  grupo_id: null,
  deleted_at: null,
  ...extra,
})

const ORG = { id: "org-1", umbral_stock_bajo: 5, vendedores_administran_inventario: false, zona_horaria: null }

const exportar = async (entidad: string, query = "") => {
  const res = await exportGet(new NextRequest(`http://localhost:3000/api/export/${entidad}${query}`), {
    params: Promise.resolve({ entity: entidad }),
  })
  const texto = await res.text()
  // First line is the header.
  return { status: res.status, filas: texto.trim().split("\n").slice(1) }
}

describe("lecturas pasadas las 1000 filas de PostgREST", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  describe("GET /api/export/[entity]", () => {
    it("clientes: exporta los 1500, no los primeros 1000", async () => {
      montarSupabaseEnMemoria(
        {
          organizations: [ORG],
          clientes: Array.from({ length: 1500 }, (_, i) => ({
            id: `cli-${n(i)}`,
            organization_id: "org-1",
            nombre: `Cliente ${n(i)}`,
            telefono: `11${n(i)}`,
            email: null,
            created_at: `2026-01-01T00:00:${String(i % 60).padStart(2, "0")}Z`,
          })),
        },
        { maxFilas: MAX_FILAS }
      )

      const { status, filas } = await exportar("clientes")

      expect(status).toBe(200)
      expect(filas).toHaveLength(1500)
      // Stable pages: no row twice.
      expect(new Set(filas).size).toBe(1500)
    })

    it("inventario: exporta los 1500 activos y deja afuera los archivados", async () => {
      montarSupabaseEnMemoria(
        {
          organizations: [ORG],
          inventario: [
            ...Array.from({ length: 1500 }, (_, i) => item(i)),
            item(9000, { nombre: "Archivado", deleted_at: "2026-05-01T00:00:00Z" }),
          ],
        },
        { maxFilas: MAX_FILAS }
      )

      const { status, filas } = await exportar("inventario")

      expect(status).toBe(200)
      expect(filas).toHaveLength(1500)
      expect(filas.some((f) => f.includes("Archivado"))).toBe(false)
    })

    // bajo_stock es un campo calculado de PostgREST (migración 441): stock <=
    // COALESCE(stock_minimo, umbral de la org, 5). La base en memoria no corre
    // funciones, así que cada fila lo trae resuelto con esa misma regla.
    it.each([
      ["el umbral de la organización", 20, ["Cero", "Cinco", "Veinte"]],
      ["5 si la organización no configuró uno", null, ["Cero", "Cinco"]],
    ])("inventario bajo_stock usa %s", async (_caso, umbral, esperados) => {
      const conBajoStock = (row: Record<string, any>) => ({
        ...row,
        bajo_stock: row.stock <= (row.stock_minimo ?? umbral ?? 5),
      })
      montarSupabaseEnMemoria({
        organizations: [{ ...ORG, umbral_stock_bajo: umbral }],
        inventario: [
          item(1, { nombre: "Cero", stock: 0 }),
          item(2, { nombre: "Cinco", stock: 5 }),
          item(3, { nombre: "Veinte", stock: 20 }),
          item(4, { nombre: "Cien", stock: 100 }),
          // Mínimo propio por encima de su stock: no está bajo aunque el umbral general diga que sí.
          item(5, { nombre: "Propio", stock: 3, stock_minimo: 1 }),
        ].map(conBajoStock),
      })

      const { filas } = await exportar("inventario", "?bajo_stock=true")

      expect(filas).toHaveLength(esperados.length)
      for (const nombre of esperados) expect(filas.some((f) => f.includes(nombre))).toBe(true)
    })
  })

  describe("resúmenes de inventario", () => {
    it("stats cuenta los 1500 SKUs y valúa todos", async () => {
      montarSupabaseEnMemoria(
        { organizations: [ORG], inventario: Array.from({ length: 1500 }, (_, i) => item(i)) },
        { maxFilas: MAX_FILAS }
      )

      const { status, body } = await parseResponse(await statsGet())

      expect(status).toBe(200)
      expect(body.totalSkus).toBe(1500)
      expect(body.valorCosto).toBe(1500 * 10 * 100)
      expect(body.valorVenta).toBe(1500 * 10 * 200)
    })

    it("summary suma los 1500 y no marca truncated", async () => {
      montarSupabaseEnMemoria(
        { organizations: [ORG], inventario: Array.from({ length: 1500 }, (_, i) => item(i)) },
        { maxFilas: MAX_FILAS }
      )

      const { status, body } = await parseResponse(await summaryGet(new Request("http://localhost:3000/api/inventario/summary")))

      expect(status).toBe(200)
      expect(body.totalArticulos).toBe(1500)
      expect(body.totalStock).toBe(15000)
      expect(body.truncated).toBe(false)
    })

    it("summary marca truncated cuando de verdad llega al techo de 10000", async () => {
      montarSupabaseEnMemoria(
        { organizations: [ORG], inventario: Array.from({ length: 10050 }, (_, i) => item(i)) },
        { maxFilas: MAX_FILAS }
      )

      const { body } = await parseResponse(await summaryGet(new Request("http://localhost:3000/api/inventario/summary")))

      expect(body.totalArticulos).toBe(10000)
      expect(body.truncated).toBe(true)
    })
  })

  describe("proveedores", () => {
    const compra = (i: number) => ({
      id: `oc-${n(i)}`,
      organization_id: "org-1",
      proveedor_id: "prov-1",
      estado: "RECIBIDA",
      total: 10,
      fecha_emision: "2026-03-01",
    })
    const tablas = () => ({
      organizations: [ORG],
      proveedores: [{ id: "prov-1", organization_id: "org-1", nombre: "Proveedor Uno" }],
      inventario: Array.from({ length: 1200 }, (_, i) => item(i)),
      ordenes_compra: Array.from({ length: 1100 }, (_, i) => compra(i)),
    })

    it("stats de la lista cuenta los 1200 productos y las 1100 compras", async () => {
      montarSupabaseEnMemoria(tablas(), { maxFilas: MAX_FILAS })

      const { status, body } = await parseResponse(await proveedoresStatsGet())

      expect(status).toBe(200)
      expect(body["prov-1"]).toMatchObject({ productosCount: 1200, ordenesCount: 1100, totalComprado: 11000 })
    })

    it("stats del proveedor cuenta y valúa todo", async () => {
      montarSupabaseEnMemoria(tablas(), { maxFilas: MAX_FILAS })

      const { status, body } = await parseResponse(
        await proveedorStatsGet(new Request("http://localhost:3000/api/proveedores/prov-1/stats"), {
          params: Promise.resolve({ id: "prov-1" }),
        })
      )

      expect(status).toBe(200)
      expect(body).toMatchObject({
        productosCount: 1200,
        valorCostoStock: 1200 * 10 * 100,
        ordenesCount: 1100,
        totalComprado: 11000,
      })
    })

    it("comparativa encuentra el mismo código en otro proveedor aunque esté pasada la fila 1000", async () => {
      montarSupabaseEnMemoria(
        {
          organizations: [ORG],
          proveedores: [{ id: "prov-1", organization_id: "org-1", nombre: "Proveedor Uno" }],
          inventario: [
            ...Array.from({ length: 1100 }, (_, i) => item(i)),
            // Sorts last by id: outside the first page.
            item(99999, { id: "zzz-otro", codigo: "C-00000", proveedor_id: "prov-2", proveedores: { id: "prov-2", nombre: "Otro" }, precio_compra: 80 }),
          ],
        },
        { maxFilas: MAX_FILAS }
      )

      const { status, body } = await parseResponse(
        await comparativaGet(new Request("http://localhost:3000/api/proveedores/prov-1/comparativa"), {
          params: Promise.resolve({ id: "prov-1" }),
        })
      )

      expect(status).toBe(200)
      expect(body.items).toHaveLength(1)
      expect(body.items[0]).toMatchObject({ codigo: "C-00000", minPrecioCompra: 80, mineIsCheapest: false })
      expect(body.items[0].others[0].proveedorId).toBe("prov-2")
    })
  })

  describe("DELETE /api/inventario/all", () => {
    const borrar = async () =>
      parseResponse(await wipeDelete(new Request("http://localhost:3000/api/inventario/all", { method: "DELETE" })))

    it("borra los 2500 items, no los primeros 1000", async () => {
      const mem = montarSupabaseEnMemoria(
        {
          inventario: [...Array.from({ length: 2500 }, (_, i) => item(i)), item(1, { id: "ajeno", organization_id: "org-2" })],
          inventario_grupos: [],
          repuestos_orden: [],
          items_devolucion: [],
          items_orden_compra: [],
        },
        { maxFilas: MAX_FILAS }
      )

      const { status, body } = await borrar()

      expect(status).toBe(200)
      expect(body).toEqual({ deleted: 2500, blocked: [] })
      const borrados = mem.escrituras
        .filter((e) => e.tabla === "inventario" && e.operacion === "delete")
        .flatMap((e) => e.filtros.find(([metodo]) => metodo === "in")![2] as string[])
      expect(new Set(borrados).size).toBe(2500)
      expect(borrados).not.toContain("ajeno")
      // Every delete stays scoped to the organization.
      for (const e of mem.escrituras.filter((x) => x.tabla === "inventario" && x.operacion === "delete")) {
        expect(e.filtros).toContainEqual(["eq", "organization_id", "org-1"])
      }
    })

    it("un item en uso pasada la fila 1000 queda bloqueado y no se borra", async () => {
      const mem = montarSupabaseEnMemoria(
        {
          inventario: Array.from({ length: 1500 }, (_, i) => item(i)),
          inventario_grupos: [],
          repuestos_orden: [{ id: "rep-1", inventario_id: `inv-${n(1400)}` }],
          items_devolucion: [],
          items_orden_compra: [],
        },
        { maxFilas: MAX_FILAS }
      )

      const { body } = await borrar()

      expect(body.deleted).toBe(1499)
      expect(body.blocked).toEqual([{ id: `inv-${n(1400)}`, codigo: `C-${n(1400)}`, nombre: `Item ${n(1400)}` }])
      const borrados = mem.escrituras
        .filter((e) => e.tabla === "inventario" && e.operacion === "delete")
        .flatMap((e) => e.filtros.find(([metodo]) => metodo === "in")![2] as string[])
      expect(borrados).not.toContain(`inv-${n(1400)}`)
    })

    it("500 y no borra nada si falla la lectura del inventario", async () => {
      const mem = montarSupabaseEnMemoria(
        { inventario: [item(1)] },
        { errorDeLectura: { inventario: { code: "57014", message: "statement timeout" } } }
      )

      const { status } = await borrar()

      expect(status).toBe(500)
      expect(mem.escrituras).toEqual([])
    })
  })

  describe("PATCH /api/inventario/bulk", () => {
    const bulk = (ids: string[]) =>
      bulkPatch(
        new Request("http://localhost:3000/api/inventario/bulk", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids, action: "archive" }),
        })
      )

    it("400 con un mensaje claro por encima del tope, sin leer ni escribir", async () => {
      const mem = montarSupabaseEnMemoria({ inventario: [item(1)] }, { maxFilas: MAX_FILAS })

      const { status, body } = await parseResponse(
        await bulk(Array.from({ length: MAX_IDS_ACCION_MASIVA + 1 }, (_, i) => `inv-${n(i)}`))
      )

      expect(status).toBe(400)
      expect(body.error).toContain(String(MAX_IDS_ACCION_MASIVA))
      expect(mem.lecturas).toEqual([])
      expect(mem.escrituras).toEqual([])
    })

    it("acepta exactamente el tope: el chequeo de pertenencia ve todos los ids", async () => {
      montarSupabaseEnMemoria(
        { inventario: Array.from({ length: MAX_IDS_ACCION_MASIVA }, (_, i) => item(i, { deleted_by: null })) },
        { maxFilas: MAX_FILAS }
      )

      const { status, body } = await parseResponse(
        await bulk(Array.from({ length: MAX_IDS_ACCION_MASIVA }, (_, i) => `inv-${n(i)}`))
      )

      expect(status).toBe(200)
      expect(body.updated).toBe(MAX_IDS_ACCION_MASIVA)
    })
  })

  describe("GET /api/facturacion/candidatos", () => {
    const orden = (i: number, facturas: unknown[]) => ({
      id: `ord-${n(i)}`,
      organization_id: "org-1",
      sucursal_id: null,
      numero_orden: i,
      codigo_orden: `CEL${n(i)}`,
      dispositivo: "iPhone",
      estado: "ENTREGADO",
      // Higher i = newer.
      fecha_ingreso: `2026-${String(1 + Math.floor(i / 1000)).padStart(2, "0")}-01T00:00:${n(i)}Z`,
      clientes: { nombre: "Ana" },
      facturas,
    })
    const venta = (i: number, facturas: unknown[]) => ({
      id: `ven-${n(i)}`,
      organization_id: "org-1",
      sucursal_id: null,
      numero_venta: i,
      cliente_nombre: "Beto",
      total: "100",
      estado: "COMPLETADA",
      created_at: `2026-${String(1 + Math.floor(i / 1000)).padStart(2, "0")}-01T00:00:${n(i)}Z`,
      facturas,
    })
    const pedir = async () =>
      parseResponse(await candidatosGet(new Request("http://localhost:3000/api/facturacion/candidatos")))

    it("filtra las que ya tienen remito ANTES del tope de 200", async () => {
      montarSupabaseEnMemoria(
        {
          // The 700 newest already have a remito; the 3 oldest do not (one only has a voided one).
          ordenes_servicio: [
            orden(1, []),
            orden(2, [{ id: "f-anulada", estado_pago: "ANULADA" }]),
            orden(3, []),
            ...Array.from({ length: 700 }, (_, i) => orden(100 + i, [{ id: `f-${i}`, estado_pago: "PAGADO" }])),
          ],
          ventas: [
            venta(1, []),
            ...Array.from({ length: 700 }, (_, i) => venta(100 + i, [{ id: `fv-${i}` }])),
          ],
        },
        { maxFilas: MAX_FILAS }
      )

      const { status, body } = await pedir()

      expect(status).toBe(200)
      expect(body.ordenes.map((o: { id: string }) => o.id)).toEqual([`ord-${n(3)}`, `ord-${n(2)}`, `ord-${n(1)}`])
      expect(body.ventas.map((v: { id: string }) => v.id)).toEqual([`ven-${n(1)}`])
    })

    it("devuelve como mucho 200 candidatos, los más nuevos", async () => {
      montarSupabaseEnMemoria(
        { ordenes_servicio: Array.from({ length: 650 }, (_, i) => orden(i, [])), ventas: [] },
        { maxFilas: MAX_FILAS }
      )

      const { body } = await pedir()

      expect(body.ordenes).toHaveLength(200)
      expect(body.ordenes[0].id).toBe(`ord-${n(649)}`)
      expect(body.ordenes[199].id).toBe(`ord-${n(450)}`)
    })

    it("500 si falla la lectura (no una lista vacía)", async () => {
      montarSupabaseEnMemoria(
        { ordenes_servicio: [orden(1, [])], ventas: [] },
        { errorDeLectura: { ordenes_servicio: { code: "57014", message: "statement timeout" } } }
      )

      expect((await pedir()).status).toBe(500)
    })
  })
})
