import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { consultarDatosDashboard, remitosSinCobro } from "@/lib/dashboard/datos"
import { createChainMock, mockSupabaseFrom } from "../api/helpers"

const S1 = "sucursal-1"
const U1 = "user-1"

function montar() {
  const chains = {
    ordenes_servicio: createChainMock([]),
    facturas: createChainMock([]),
    v_garantias: createChainMock([], null, 0),
    organizations: createChainMock({ zona_horaria: "America/Argentina/Buenos_Aires" }),
    cobros_orden: createChainMock([]),
    ventas: createChainMock([]),
    clientes: createChainMock([]),
    inventario: createChainMock([]),
  }
  mockSupabaseFrom(chains)
  return chains
}

describe("consultarDatosDashboard order scope", () => {
  let chains: ReturnType<typeof montar>
  beforeEach(() => {
    chains = montar()
  })

  it("adds no branch filter for the unfiltered scope", async () => {
    await consultarDatosDashboard("org-1", { tipo: "todas" })
    for (const [tabla, c] of Object.entries(chains)) {
      // v_garantias usa .or() para la pestaña, no para el alcance.
      if (tabla !== "v_garantias") expect(c.or).not.toHaveBeenCalled()
    }
    expect(chains.v_garantias.eq).not.toHaveBeenCalledWith("sucursal_id", expect.anything())
    expect(chains.ordenes_servicio.eq).not.toHaveBeenCalledWith("sucursal_id", expect.anything())
    expect(chains.facturas.eq).not.toHaveBeenCalledWith("ordenes_servicio.sucursal_id", expect.anything())
    expect(chains.cobros_orden.eq).not.toHaveBeenCalledWith("ordenes_servicio.sucursal_id", expect.anything())
  })

  it("scopes orders, invoices, warranties and collections to the branch", async () => {
    await consultarDatosDashboard("org-1", { tipo: "sucursal", sucursalId: S1 })
    expect(chains.ordenes_servicio.eq).toHaveBeenCalledWith("sucursal_id", S1)
    expect(chains.facturas.eq).toHaveBeenCalledWith("ordenes_servicio.sucursal_id", S1)
    // Garantías (reparación + venta): la vista unificada, por sucursal.
    expect(chains.v_garantias.eq).toHaveBeenCalledWith("sucursal_id", S1)
    expect(chains.cobros_orden.eq).toHaveBeenCalledWith("ordenes_servicio.sucursal_id", S1)
    // Sales and customers are not order data.
    expect(chains.ventas.eq).not.toHaveBeenCalledWith("sucursal_id", expect.anything())
    expect(chains.clientes.eq).not.toHaveBeenCalledWith("sucursal_id", expect.anything())
  })

  it("scopes a technician to branch or assigned orders", async () => {
    await consultarDatosDashboard("org-1", {
      tipo: "sucursal_o_asignadas",
      sucursalId: S1,
      userId: U1,
    })
    const filtro = `sucursal_id.eq.${S1},tecnico_id.eq.${U1}`
    expect(chains.ordenes_servicio.or).toHaveBeenCalledWith(filtro, undefined)
    expect(chains.facturas.or).toHaveBeenCalledWith(filtro, { referencedTable: "ordenes_servicio" })
    expect(chains.cobros_orden.or).toHaveBeenCalledWith(filtro, { referencedTable: "ordenes_servicio" })
    expect(chains.v_garantias.or).toHaveBeenCalledWith(filtro, undefined)
    expect(chains.v_garantias.eq).toHaveBeenCalledWith("origen", "REPARACION")
  })

  it("embeds the order on cobros_orden only when a scope applies", async () => {
    await consultarDatosDashboard("org-1", { tipo: "todas" })
    const selectsTodas = chains.cobros_orden.select.mock.calls.map((c) => String(c[0]))
    expect(selectsTodas.some((s) => s.includes("ordenes_servicio"))).toBe(false)

    chains.cobros_orden.select.mockClear()
    await consultarDatosDashboard("org-1", { tipo: "sucursal", sucursalId: S1 })
    const selectsSuc = chains.cobros_orden.select.mock.calls.map((c) => String(c[0]))
    expect(selectsSuc.every((s) => s.includes("ordenes_servicio!inner"))).toBe(true)
  })
})

describe("consultarDatosDashboard: con qué se compara el mes", () => {
  afterEach(() => vi.useRealTimers())

  it("los ingresos se comparan con los mismos días del mes anterior, no con el mes entero", async () => {
    // 11:00 del 10/12 en Argentina. El 10/11 termina a las 02:59:59.999 UTC del 11.
    vi.useFakeTimers({ now: new Date("2026-12-10T14:00:00.000Z"), toFake: ["Date"] })
    const chains = montar()
    await consultarDatosDashboard("org-1", { tipo: "todas" })
    const corte = "2026-11-11T02:59:59.999Z"
    expect(chains.ventas.lte).toHaveBeenCalledWith("created_at", corte)
    expect(chains.cobros_orden.lte).toHaveBeenCalledWith("created_at", corte)
    expect(chains.facturas.lte).toHaveBeenCalledWith("fecha", corte)
    // El total de clientes sí se mira al cierre del mes anterior.
    expect(chains.clientes.lte).toHaveBeenCalledWith("created_at", "2026-12-01T02:59:59.999Z")
  })
})

describe("consultarDatosDashboard: remitos cobrados en otro período", () => {
  const remito = (orden_id: string, monto: number | null = null) => ({
    total: 1000, fecha: new Date().toISOString(), orden_id, pagos_parciales: monto === null ? [] : [{ monto }],
  })

  it("una sola consulta de cobros para todos los períodos, y esos remitos no suman", async () => {
    const chains = montar()
    // o2: remito viejo pagado en su propio libro, con la seña cobrada en la orden.
    chains.facturas = createChainMock([remito("o1"), remito("o2", 1000), remito("o3")])
    chains.facturas.then = vi.fn(chains.facturas.then)
    chains.cobros_orden = createChainMock([{ orden_id: "o1", monto: 1000 }, { orden_id: "o2", monto: 300 }])
    mockSupabaseFrom(chains)
    const datos = await consultarDatosDashboard("org-1", { tipo: "todas" })

    expect(chains.cobros_orden.in).toHaveBeenCalledTimes(1)
    expect(chains.cobros_orden.in).toHaveBeenCalledWith("orden_id", ["o1", "o2", "o3"])
    // Cada consulta de remitos sale una sola vez aunque se espere dos veces.
    expect(chains.facturas.select).toHaveBeenCalledTimes(4)
    expect(chains.facturas.then).toHaveBeenCalledTimes(4)
    expect(datos.ordenesCobradas).toEqual(["o1"])
    expect(remitosSinCobro(datos.ingresosMensualesResult.data as any[], [], datos.ordenesCobradas).map((r) => r.orden_id)).toEqual(["o2", "o3"])
  })

  it("si falla esa consulta el dashboard abre igual y usa los cobros del período", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const chains = montar()
    chains.facturas = createChainMock([remito("o1"), remito("o2")])
    chains.cobros_orden = createChainMock(null, { message: "boom" })
    mockSupabaseFrom(chains)
    const datos = await consultarDatosDashboard("org-1", { tipo: "todas" })
    expect(datos.ordenesCobradas).toEqual([])
    expect(remitosSinCobro([remito("o1"), remito("o2")], [{ orden_id: "o1" }], datos.ordenesCobradas).map((r) => r.orden_id)).toEqual(["o2"])
    error.mockRestore()
  })
})
