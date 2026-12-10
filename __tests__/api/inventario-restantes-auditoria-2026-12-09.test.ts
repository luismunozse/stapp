import { describe, it, expect, vi, beforeEach } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"
import { cargarConfigMoneda, resolverTipoCambio } from "@/lib/currency/tipo-cambio.server"
import { resolverConfigMoneda } from "@/lib/currency/config-moneda"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createPostRequest, parseResponse } from "./helpers"

// Hallazgos de inventario de la auditoría 2026-12-09 que se arreglan en la API:
// valor de stock de un proveedor con artículos en divisa, promoción de depósito
// principal que dejaba la sucursal sin ninguno, y archivar una sucursal con
// stock en sus depósitos.

vi.mock("@/lib/currency/tipo-cambio.server", () => ({
  cargarConfigMoneda: vi.fn(),
  resolverTipoCambio: vi.fn(),
}))
vi.mock("@/lib/sucursal", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/sucursal")>()),
  sucursalParaEscritura: vi.fn(),
}))

import { sucursalParaEscritura } from "@/lib/sucursal"
import { GET as statsProveedor } from "@/app/api/proveedores/[id]/stats/route"
import { POST as crearDeposito } from "@/app/api/depositos/route"
import { PUT as editarDeposito } from "@/app/api/depositos/[id]/route"
import { DELETE as archivarSucursal } from "@/app/api/sucursales/[id]/route"

const configUsd = {
  config: {
    ...resolverConfigMoneda({ multimoneda_habilitada: true, moneda_extranjera: "USD" } as any, "AR"),
    habilitada: true,
    redondeoConversion: 0,
  },
  fila: null,
}
const tcOk = { disponible: true, valor: 1200, fuente: "MANUAL", estado: "manual" } as any
const tcNo = { disponible: false, motivo: "sin_cotizacion" } as any

const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const req = (method: string, body?: unknown) =>
  new Request("http://localhost:3000/api/test", {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

/** `from(tabla)` devuelve, por tabla, una cadena distinta en cada llamada. */
function enSecuencia(porTabla: Record<string, any[]>) {
  const pendientes: Record<string, any[]> = Object.fromEntries(
    Object.entries(porTabla).map(([t, cs]) => [t, [...cs]])
  )
  vi.mocked(supabaseAdmin.from).mockImplementation(((tabla: string) => {
    const cola = pendientes[tabla]
    if (!cola || cola.length === 0) return createChainMock(null, { message: `sin cadena para ${tabla}` })
    return cola.length === 1 ? cola[0] : cola.shift()
  }) as any)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(cargarConfigMoneda).mockResolvedValue(configUsd as any)
  vi.mocked(resolverTipoCambio).mockResolvedValue(tcOk)
  mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
})

describe("GET /api/proveedores/[id]/stats — artículos en divisa", () => {
  const local = { stock: 2, stock_minimo: 1, precio_compra: 500, precio_venta: 800, moneda: null }
  const usd = { stock: 3, stock_minimo: 1, precio_compra: 10, precio_venta: 20, moneda: "USD" }

  function wire(items: unknown[]) {
    const inventario = createChainMock(items)
    mockSupabaseFrom({
      proveedores: createChainMock({ id: "prov-1" }),
      organizations: createChainMock({ umbral_stock_bajo: 5 }),
      inventario,
      ordenes_compra: createChainMock([]),
    })
    return inventario
  }

  it("valúa en moneda local: 2 x 500 + 3 x USD 10 a 1200 = 37000 (antes 1030)", async () => {
    const inventario = wire([local, usd])

    const { status, body } = await parseResponse(await statsProveedor(req("GET"), ctx("prov-1")))

    expect(status).toBe(200)
    expect(body.valorCostoStock).toBe(37000)
    expect(body.valorVentaStock).toBe(1600 + 72000)
    expect(body.aproximado).toBe(true)
    expect(body.excluidosSinCotizacion).toBe(0)
    expect(body.productosCount).toBe(2)
    expect(vi.mocked(inventario.select).mock.calls[0][0]).toContain("moneda")
  })

  it("sin cotización deja afuera el artículo en divisa y lo cuenta", async () => {
    vi.mocked(resolverTipoCambio).mockResolvedValue(tcNo)
    wire([local, usd])

    const { body } = await parseResponse(await statsProveedor(req("GET"), ctx("prov-1")))

    expect(body.valorCostoStock).toBe(1000)
    expect(body.valorVentaStock).toBe(1600)
    expect(body.excluidosSinCotizacion).toBe(1)
  })

  it("con todo en moneda local da lo de siempre y no pide la cotización", async () => {
    wire([local])

    const { body } = await parseResponse(await statsProveedor(req("GET"), ctx("prov-1")))

    expect(body.valorCostoStock).toBe(1000)
    expect(body.aproximado).toBe(false)
    expect(resolverTipoCambio).not.toHaveBeenCalled()
  })
})

describe("promover un depósito a principal no deja la sucursal sin principal", () => {
  const existente = { id: "dep-9", principal: false, activo: true, sucursal_id: "suc-B" }
  const fila = { ...existente, nombre: "Norte", principal: true, created_at: "2026-01-01", updated_at: "2026-01-01" }

  it("PUT: si la promoción falla, el principal anterior se vuelve a marcar", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const lectura = createChainMock(existente)
    const demote = createChainMock([{ id: "dep-viejo" }])
    const promote = createChainMock(null, { code: "XX000", message: "se cayó la base" })
    const restaurar = createChainMock(null)
    enSecuencia({ depositos: [lectura, demote, promote, restaurar] })

    const res = await editarDeposito(req("PUT", { principal: true }), ctx("dep-9"))

    expect(res.status).toBe(500)
    expect(demote.update).toHaveBeenCalledWith({ principal: false })
    expect(demote.eq).toHaveBeenCalledWith("sucursal_id", "suc-B")
    expect(restaurar.update).toHaveBeenCalledWith({ principal: true })
    expect(restaurar.in).toHaveBeenCalledWith("id", ["dep-viejo"])
    expect(restaurar.eq).toHaveBeenCalledWith("organization_id", "org-1")
  })

  it("PUT: un nombre repetido junto con la promoción también restaura", async () => {
    const restaurar = createChainMock(null)
    enSecuencia({
      depositos: [
        createChainMock(existente),
        createChainMock([{ id: "dep-viejo" }]),
        createChainMock(null, { code: "23505", message: "depositos_org_nombre_unique" }),
        restaurar,
      ],
    })

    const { status, body } = await parseResponse(
      await editarDeposito(req("PUT", { principal: true, nombre: "Repetido" }), ctx("dep-9"))
    )

    expect(status).toBe(400)
    expect(body.error).toBe("Ya existe un depósito con ese nombre")
    expect(restaurar.update).toHaveBeenCalledWith({ principal: true })
  })

  it("PUT: si todo sale bien no se restaura nada", async () => {
    const promote = createChainMock(fila)
    const sobrante = createChainMock(null)
    enSecuencia({ depositos: [createChainMock(existente), createChainMock([{ id: "dep-viejo" }]), promote, sobrante] })

    const res = await editarDeposito(req("PUT", { principal: true }), ctx("dep-9"))

    expect(res.status).toBe(200)
    expect(promote.update).toHaveBeenCalledWith({ principal: true })
    expect(sobrante.update).not.toHaveBeenCalled()
  })

  it("PUT: si falla el demote responde 500 sin tocar el depósito", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const promote = createChainMock(fila)
    enSecuencia({
      depositos: [createChainMock(existente), createChainMock(null, { message: "db down" }), promote],
    })

    const res = await editarDeposito(req("PUT", { principal: true }), ctx("dep-9"))

    expect(res.status).toBe(500)
    expect(promote.update).not.toHaveBeenCalled()
  })

  it("PUT: sin cambio de principal no hay demote ni restauración", async () => {
    const update = createChainMock({ ...fila, principal: false })
    const sobrante = createChainMock(null)
    enSecuencia({ depositos: [createChainMock(existente), update, sobrante] })

    const res = await editarDeposito(req("PUT", { nombre: "Otro" }), ctx("dep-9"))

    expect(res.status).toBe(200)
    expect(update.update).toHaveBeenCalledWith({ nombre: "Otro" })
    expect(sobrante.update).not.toHaveBeenCalled()
  })

  it("POST: si el alta del principal nuevo falla, el anterior se vuelve a marcar", async () => {
    vi.mocked(sucursalParaEscritura).mockResolvedValue("suc-B")
    const demote = createChainMock([{ id: "dep-viejo" }])
    const insert = createChainMock(null, { code: "23505", message: "depositos_org_nombre_unique" })
    const restaurar = createChainMock(null)
    enSecuencia({ depositos: [demote, insert, restaurar] })

    const { status, body } = await parseResponse(
      await crearDeposito(createPostRequest({ nombre: "Repetido", principal: true }))
    )

    expect(status).toBe(400)
    expect(body.error).toBe("Ya existe un depósito con ese nombre")
    expect(insert.insert).toHaveBeenCalled()
    expect(restaurar.update).toHaveBeenCalledWith({ principal: true })
    expect(restaurar.in).toHaveBeenCalledWith("id", ["dep-viejo"])
  })

  it("POST: una sucursal que no tenía principal no restaura nada", async () => {
    vi.mocked(sucursalParaEscritura).mockResolvedValue("suc-B")
    const restaurar = createChainMock(null)
    enSecuencia({
      depositos: [createChainMock([]), createChainMock(null, { code: "23505", message: "depositos_org_nombre_unique" }), restaurar],
    })

    await crearDeposito(createPostRequest({ nombre: "Repetido", principal: true }))

    expect(restaurar.update).not.toHaveBeenCalled()
  })
})

describe("DELETE /api/sucursales/[id] — sucursal con stock", () => {
  const sucursal = { id: "suc-B", principal: false }

  function wire(opts: { depositos: any; stock?: any }) {
    const sucursales = createChainMock(sucursal)
    const tablas: Record<string, any> = {
      sucursales,
      depositos: opts.depositos,
      inventario_depositos: opts.stock ?? createChainMock(null, null, 0),
      ordenes_servicio: createChainMock(null, null, 0),
      users: createChainMock(null, null, 0),
    }
    mockSupabaseFrom(tablas)
    return tablas
  }

  it("no archiva si algún depósito de la sucursal tiene stock", async () => {
    const stock = createChainMock(null, null, 3)
    const t = wire({ depositos: createChainMock([{ id: "dep-1" }, { id: "dep-2" }]), stock })

    const { status, body } = await parseResponse(await archivarSucursal(req("DELETE"), ctx("suc-B")))

    expect(status).toBe(409)
    expect(body.code).toBe("HAS_STOCK")
    expect(body.error).toMatch(/3 artículo/)
    expect(t.sucursales.update).not.toHaveBeenCalled()
    expect(t.depositos.eq).toHaveBeenCalledWith("sucursal_id", "suc-B")
    expect(t.depositos.eq).toHaveBeenCalledWith("organization_id", "org-1")
    expect(stock.in).toHaveBeenCalledWith("deposito_id", ["dep-1", "dep-2"])
    expect(stock.gt).toHaveBeenCalledWith("stock", 0)
    expect(stock.eq).toHaveBeenCalledWith("organization_id", "org-1")
  })

  it("archiva si los depósitos están vacíos", async () => {
    const t = wire({ depositos: createChainMock([{ id: "dep-1" }]) })

    const { status, body } = await parseResponse(await archivarSucursal(req("DELETE"), ctx("suc-B")))

    expect(status).toBe(200)
    expect(body.success).toBe(true)
    expect(t.sucursales.update).toHaveBeenCalledWith(expect.objectContaining({ activo: false }))
  })

  it("una sucursal sin depósitos no consulta stock", async () => {
    const stock = createChainMock(null, null, 9)
    wire({ depositos: createChainMock([]), stock })

    const res = await archivarSucursal(req("DELETE"), ctx("suc-B"))

    expect(res.status).toBe(200)
    expect(stock.select).not.toHaveBeenCalled()
  })

  it("si falla la consulta de depósitos responde 500 y no archiva", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const t = wire({ depositos: createChainMock(null, { message: "db down" }) })

    const res = await archivarSucursal(req("DELETE"), ctx("suc-B"))

    expect(res.status).toBe(500)
    expect(t.sucursales.update).not.toHaveBeenCalled()
  })

  it("si falla la consulta de stock responde 500 y no archiva", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const t = wire({
      depositos: createChainMock([{ id: "dep-1" }]),
      stock: createChainMock(null, { message: "db down" }),
    })

    const res = await archivarSucursal(req("DELETE"), ctx("suc-B"))

    expect(res.status).toBe(500)
    expect(t.sucursales.update).not.toHaveBeenCalled()
  })

  it("la sucursal principal sigue sin poder archivarse (no llega a mirar stock)", async () => {
    const depositos = createChainMock([{ id: "dep-1" }])
    mockSupabaseFrom({ sucursales: createChainMock({ id: "suc-A", principal: true }), depositos })

    const res = await archivarSucursal(req("DELETE"), ctx("suc-A"))

    expect(res.status).toBe(400)
    expect(depositos.select).not.toHaveBeenCalled()
  })
})
