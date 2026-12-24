/**
 * "Limpiar datos de ejemplo": la siembra desde Inicio no guardaba qué creó, así
 * que el borrado no encontraba nada, apagaba el cartel y decía que había salido
 * bien. Acá se siembra y se borra contra una base en memoria.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { mockAuthSuccess, parseResponse } from "./helpers"

vi.mock("@/lib/sucursal", () => ({ getPrincipalId: vi.fn(async () => "suc-1") }))

import { supabaseAdmin } from "@/lib/supabase"
import { POST as sembrar } from "@/app/api/onboarding/seed-demo-data/route"
import { DELETE as limpiar } from "@/app/api/onboarding/sample-data/route"

type Fila = Record<string, any>
let base: Record<string, Fila[]>
let fallaEn: string | null
let sinRepetir = 0

const tabla = (t: string) => (base[t] ??= [])

/** Lo justo de PostgREST para estas dos rutas. */
function consulta(t: string) {
  const filtros: ((f: Fila) => boolean)[] = []
  let accion: { tipo: string; datos?: any } = { tipo: "select" }
  let una = false
  const c: any = {
    select: () => c,
    insert: (datos: any) => ((accion = { tipo: "insert", datos }), c),
    update: (datos: any) => ((accion = { tipo: "update", datos }), c),
    upsert: (datos: any) => ((accion = { tipo: "upsert", datos }), c),
    delete: () => ((accion = { tipo: "delete" }), c),
    eq: (k: string, v: any) => (filtros.push((f) => f[k] === v), c),
    in: (k: string, v: any[]) => (filtros.push((f) => v.includes(f[k])), c),
    limit: () => c,
    single: () => ((una = true), c),
    maybeSingle: () => ((una = true), c),
    then: (ok: any, mal: any) => Promise.resolve(correr()).then(ok, mal),
  }
  function correr() {
    if (fallaEn === `${accion.tipo}:${t}`) return { data: null, error: { message: "sin conexión" }, count: null }
    const elegidas = tabla(t).filter((f) => filtros.every((p) => p(f)))
    if (accion.tipo === "insert") {
      const nuevas = [accion.datos].flat().map((f) => ({ id: `${t}-${++sinRepetir}`, ...f }))
      tabla(t).push(...nuevas)
      return { data: nuevas, error: null }
    }
    if (accion.tipo === "upsert") {
      const ya = tabla(t).find((f) => f.organization_id === accion.datos.organization_id)
      if (ya) Object.assign(ya, accion.datos)
      else tabla(t).push({ ...accion.datos })
      return { data: null, error: null }
    }
    if (accion.tipo === "update") elegidas.forEach((f) => Object.assign(f, accion.datos))
    if (accion.tipo === "delete") {
      base[t] = tabla(t).filter((f) => !elegidas.includes(f))
      if (t === "ordenes_servicio") {
        const ids = elegidas.map((f) => f.id)
        base.repuestos_orden = tabla("repuestos_orden").filter((r) => !ids.includes(r.orden_id))
      }
    }
    return { data: una ? elegidas[0] ?? null : elegidas, error: null, count: elegidas.length }
  }
  return c
}

const deOrg = (t: string, org = "org-1") => tabla(t).filter((f) => f.organization_id === org)

beforeEach(() => {
  base = { organizations: [{ id: "org-1", has_sample_data: false }, { id: "org-2", has_sample_data: true }] }
  fallaEn = null
  mockAuthSuccess()
  vi.mocked(supabaseAdmin.from).mockImplementation(((t: string) => consulta(t)) as any)
  vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: 1, error: null } as any)
})

const borrar = async () => parseResponse(await limpiar())

describe("Limpiar datos de ejemplo", () => {
  it("borra todo lo sembrado, dice cuánto y apaga el cartel", async () => {
    await sembrar()
    expect(deOrg("clientes")).toHaveLength(3)

    const { status, body } = await borrar()

    expect(status).toBe(200)
    expect(body.eliminados).toEqual({ ordenes: 2, productos: 5, clientes: 3 })
    expect(body.conservados).toEqual([])
    expect(body.message).toBe("Borramos 2 órdenes, 5 productos y 3 clientes de ejemplo.")
    expect(deOrg("clientes")).toEqual([])
    expect(deOrg("inventario")).toEqual([])
    expect(deOrg("ordenes_servicio")).toEqual([])
    expect(tabla("organizations")[0].has_sample_data).toBe(false)
  })

  it("también borra lo sembrado antes, cuando no se guardaba qué se había creado", async () => {
    await sembrar()
    base.onboarding_progress = [{ organization_id: "org-1", sample_data_loaded: false, sample_entity_ids: {} }]

    const { body } = await borrar()

    expect(body.eliminados).toEqual({ ordenes: 2, productos: 5, clientes: 3 })
    expect(deOrg("clientes")).toEqual([])
  })

  it("no toca los datos propios ni los de otro negocio", async () => {
    await sembrar()
    tabla("clientes").push(
      { id: "propio", organization_id: "org-1", nombre: "Juan Pérez", telefono: "1166667777", email: null },
      { id: "ajeno", organization_id: "org-2", nombre: "Juan Pérez", telefono: "1155001234", email: "juan.perez@ejemplo.com" }
    )
    tabla("inventario").push({ id: "prod", organization_id: "org-1", codigo: "CAB-1", nombre: "Cable HDMI 2m", descripcion: "" })
    tabla("ordenes_servicio").push({ id: "ord", organization_id: "org-1", cliente_id: "propio", numero_orden: 9, problema_reportado: "No carga" })

    await borrar()

    expect(tabla("clientes").map((c) => c.id)).toEqual(["propio", "ajeno"])
    expect(tabla("inventario").map((c) => c.id)).toEqual(["prod"])
    expect(tabla("ordenes_servicio").map((c) => c.id)).toEqual(["ord"])
  })

  it("deja la orden cobrada, con su cliente, y lo dice", async () => {
    await sembrar()
    const orden = deOrg("ordenes_servicio")[0]
    tabla("cobros_orden").push({ id: "cobro", orden_id: orden.id, organization_id: "org-1", monto: 1000 })

    const { body } = await borrar()

    expect(body.eliminados).toEqual({ ordenes: 1, productos: 5, clientes: 2 })
    expect(deOrg("ordenes_servicio")).toEqual([orden])
    expect(deOrg("clientes").map((c) => c.id)).toEqual([orden.cliente_id])
    expect(body.conservados.map((c: Fila) => c.nombre)).toEqual([`Orden #${orden.numero_orden}`, "Juan Pérez"])
    expect(body.message).toContain("Quedaron 2 porque ya los usaste")
  })

  it("deja el producto vendido", async () => {
    await sembrar()
    const cable = deOrg("inventario").find((i) => i.codigo === "DEMO-HDMI-2M")!
    tabla("items_venta").push({ id: "iv", inventario_id: cable.id })

    const { body } = await borrar()

    expect(deOrg("inventario").map((i) => i.id)).toEqual([cable.id])
    expect(body.conservados).toEqual([expect.objectContaining({ tipo: "producto", nombre: "Cable HDMI 2m" })])
  })

  it("un repuesto de ejemplo en una orden de ejemplo no frena el borrado; uno propio sí", async () => {
    await sembrar()
    const [una, otra] = deOrg("ordenes_servicio")
    tabla("inventario").push({ id: "propio", organization_id: "org-1", codigo: "MOD-1", nombre: "Módulo", descripcion: "" })
    tabla("repuestos_orden").push(
      { id: "r1", orden_id: una.id, inventario_id: deOrg("inventario")[0].id },
      { id: "r2", orden_id: otra.id, inventario_id: "propio" }
    )

    const { body } = await borrar()

    expect(body.eliminados.ordenes).toBe(1)
    expect(deOrg("ordenes_servicio").map((o) => o.id)).toEqual([otra.id])
    expect(deOrg("inventario").map((i) => i.id)).toEqual(["propio"])
  })

  it("si no se pudo comprobar o borrar, responde error y el cartel sigue", async () => {
    await sembrar()
    fallaEn = "select:cobros_orden"
    expect((await borrar()).status).toBe(500)
    expect(deOrg("ordenes_servicio")).toHaveLength(2)

    fallaEn = "delete:inventario"
    expect((await borrar()).status).toBe(500)
    expect(tabla("organizations")[0].has_sample_data).toBe(true)
  })

  it("sin datos de ejemplo cargados no borra nada, aunque algo se parezca", async () => {
    tabla("clientes").push({ id: "c", organization_id: "org-1", nombre: "Juan Pérez", telefono: "1155001234", email: "juan.perez@ejemplo.com" })

    const { status, body } = await borrar()

    expect(status).toBe(200)
    expect(body.message).toBe("No había datos de ejemplo para borrar.")
    expect(deOrg("clientes")).toHaveLength(1)
  })
})
