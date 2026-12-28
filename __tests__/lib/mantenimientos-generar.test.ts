import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"

vi.mock("@/lib/counters", () => ({ getNextOrderNumberByType: vi.fn() }))
vi.mock("@/lib/subscriptions", () => ({ checkPlanLimit: vi.fn(), hasValidAccess: vi.fn() }))
vi.mock("@/lib/servicios/agregar-linea-orden.server", () => ({ agregarLineaServicio: vi.fn() }))
vi.mock("@/lib/onboarding/practica", () => ({ deletePracticeData: vi.fn() }))
vi.mock("@/lib/notifications/queue", () => ({ queueNotification: vi.fn() }))
vi.mock("@/lib/sucursal", async (original) => ({
  ...(await original<typeof import("@/lib/sucursal")>()),
  getPrincipalId: vi.fn().mockResolvedValue("suc-principal"),
}))

import { getNextOrderNumberByType } from "@/lib/counters"
import { checkPlanLimit, hasValidAccess } from "@/lib/subscriptions"
import { agregarLineaServicio } from "@/lib/servicios/agregar-linea-orden.server"
import { queueNotification } from "@/lib/notifications/queue"
import { deletePracticeData } from "@/lib/onboarding/practica"
import { generarOrdenDeMantenimiento } from "@/lib/mantenimientos/generar.server"

const HOY = "2027-01-05"
const TECNICO = { id: "t1", nombre: "Tito", rol: "TECNICO", sucursal_id: "suc-1", deleted_at: null, porcentaje_comision: 20, costo_hora: 100 }
const FILA = {
  id: "m1", organization_id: "org-1", cliente_id: "c1", sucursal_id: "suc-1", servicio_id: "s1", variante: null,
  tipo_dispositivo: "COMPUTADORA", descripcion: "PCs de la oficina", precio_fijo: null as string | null, precio_fijo_moneda: null as string | null,
  tecnico_id: "t1" as string | null, dia_del_mes: 5, cada_meses: 1, proxima_fecha: HOY, activo: true, aviso_sin_cupo_fecha: null as string | null,
  servicios: { id: "s1", nombre: "Mantenimiento mensual", precio: "40000.00", moneda: null as string | null, variantes: [], deleted_at: null as string | null },
  clientes: { nombre: "Estudio Sur", tipo_precio: "MINORISTA", descuento_pct: null as string | null },
  sucursales: { activo: true, deleted_at: null as string | null },
  tecnico: TECNICO as typeof TECNICO | null,
}

type Op = { tabla: string; op: string; valores?: any; filtros: Record<string, unknown> }
let ops: Op[]
/** Lo que responde la base; por defecto, un taller sin órdenes previas. */
let base: {
  existente: any
  anterior: any
  lineas: any[]
  insertError: any
  avanzadas: any[]
}
/** Límite que aplica el trigger de la base (get_plan_limit); null = sin límite. */
let limiteDeLaBase: number | null

function responder(o: Op) {
  if (o.tabla === "ordenes_servicio" && o.op === "insert") {
    return base.insertError ? { data: null, error: base.insertError } : { data: { id: "o-nueva", ...o.valores }, error: null }
  }
  if (o.tabla === "ordenes_servicio") return { data: "mantenimiento_fecha" in o.filtros ? base.existente : base.anterior, error: null }
  if (o.tabla === "servicios_orden") return { data: base.lineas, error: null }
  if (o.tabla === "mantenimientos" && o.op === "update") return { data: base.avanzadas, error: null }
  if (o.tabla === "users") {
    return {
      data: [{ id: "admin-1", rol: "ADMIN" }, { id: "t1", rol: "TECNICO" }, { id: "t2", rol: "TECNICO" }],
      error: null,
    }
  }
  return { data: null, error: null }
}

function cadena(tabla: string) {
  const o: Op = { tabla, op: "select", filtros: {} }
  const c: any = {}
  const registrar = () => { if (!ops.includes(o)) ops.push(o) }
  for (const op of ["insert", "update", "delete"]) c[op] = (valores: any) => { o.op = op; o.valores = valores; registrar(); return c }
  for (const f of ["eq", "neq", "is", "in", "lt"]) c[f] = (col: string, v: unknown) => { o.filtros[f === "eq" ? col : `${f}:${col}`] = v; return c }
  for (const m of ["select", "order", "limit"]) c[m] = () => c
  const final = () => { registrar(); return Promise.resolve(responder(o)) }
  c.single = final
  c.maybeSingle = final
  c.then = (r: any, j: any) => final().then(r, j)
  return c
}

const de = (tabla: string, op: string) => ops.filter((o) => o.tabla === tabla && o.op === op)
const orden = () => de("ordenes_servicio", "insert")[0]?.valores
const avisos = () => de("user_notifications", "insert").flatMap((o) => o.valores)
const linea = () => vi.mocked(agregarLineaServicio).mock.calls[0]?.[0].linea

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2027-01-05T11:00:00Z"))
  ops = []
  base = { existente: null, anterior: null, lineas: [], insertError: null, avanzadas: [{ id: "m1" }] }
  vi.mocked(supabaseAdmin.from).mockImplementation((t: string) => cadena(t))
  limiteDeLaBase = null
  vi.mocked(supabaseAdmin.rpc).mockImplementation(((fn: string) =>
    Promise.resolve(fn === "get_plan_limit" ? { data: limiteDeLaBase, error: null } : { data: null, error: { message: fn } })) as any)
  vi.mocked(hasValidAccess).mockResolvedValue({ hasAccess: true })
  vi.mocked(checkPlanLimit).mockResolvedValue({ allowed: true, current: 1, limit: null })
  vi.mocked(getNextOrderNumberByType).mockResolvedValue({ codigo: "PC090", numero: 90 })
  vi.mocked(agregarLineaServicio).mockResolvedValue({ ok: true } as any)
})
afterEach(() => vi.useRealTimers())

describe("generar la orden de un mantenimiento", () => {
  it("crea la orden en Recibido, con el servicio y su precio de hoy, y corre la fecha", async () => {
    expect(await generarOrdenDeMantenimiento(FILA, HOY)).toBe("creada")
    expect(orden()).toMatchObject({
      numero_orden: 90, codigo_orden: "PC090", estado: "RECIBIDO", cliente_id: "c1", organization_id: "org-1", sucursal_id: "suc-1",
      dispositivo: "PCs de la oficina", tipo_dispositivo: "COMPUTADORA", problema_reportado: "Mantenimiento mensual",
      tecnico_id: "t1", porcentaje_comision: 20, costo_hora_snapshot: 100, mantenimiento_id: "m1", mantenimiento_fecha: HOY,
    })
    expect(orden().public_token).toMatch(/^[0-9a-f]{32}$/)
    expect(vi.mocked(agregarLineaServicio).mock.calls[0][0]).toMatchObject({ ordenId: "o-nueva", organizationId: "org-1" })
    expect(linea()).toEqual({ tipo: "catalogo", servicioId: "s1", cantidad: 1, precioUnitario: 40000, incluidoEnPresupuesto: false })
    const avance = de("mantenimientos", "update")[0]
    expect(avance.valores).toMatchObject({ proxima_fecha: "2027-02-05" })
    expect(avance.filtros).toMatchObject({ id: "m1", proxima_fecha: HOY })
  })

  it("avisa a los administradores y al técnico asignado, no a los demás ni al cliente", async () => {
    await generarOrdenDeMantenimiento(FILA, HOY)
    expect(avisos().map((a) => a.user_id)).toEqual(["admin-1", "t1"])
    expect(avisos()[0]).toMatchObject({
      organization_id: "org-1", title: "Orden PC090 creada por mantenimiento",
      body: "Estudio Sur: PCs de la oficina. Mantenimiento mensual.", action_url: "/ordenes/o-nueva", orden_id: "o-nueva",
    })
    expect(queueNotification).not.toHaveBeenCalled()
  })

  it("como toda orden real, borra los datos de práctica del inicio, y si eso falla la orden queda", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.mocked(deletePracticeData).mockRejectedValueOnce(new Error("caída"))
    expect(await generarOrdenDeMantenimiento(FILA, HOY)).toBe("creada")
    expect(deletePracticeData).toHaveBeenCalledWith("org-1")
    expect(agregarLineaServicio).toHaveBeenCalledTimes(1)
  })

  it("el precio fijo gana y no lleva descuento", async () => {
    await generarOrdenDeMantenimiento(
      { ...FILA, precio_fijo: "35000.00", clientes: { nombre: "Estudio Sur", tipo_precio: "MAYORISTA", descuento_pct: "10" } }, HOY)
    expect(linea()).toMatchObject({ precioUnitario: 35000 })
  })

  it("el precio de la lista lleva el descuento del cliente mayorista", async () => {
    await generarOrdenDeMantenimiento({ ...FILA, clientes: { nombre: "Estudio Sur", tipo_precio: "MAYORISTA", descuento_pct: "10" } }, HOY)
    expect(linea()).toMatchObject({ precioUnitario: 36000 })
  })

  it("si el servicio pasó a dólares, un precio fijado en pesos no se cobra en dólares", async () => {
    await generarOrdenDeMantenimiento({ ...FILA, precio_fijo: "35000.00", servicios: { ...FILA.servicios, precio: "30.00", moneda: "USD" } }, HOY)
    expect(linea()).toMatchObject({ precioOrigen: 30 })
    expect(linea()).not.toHaveProperty("precioUnitario")
    expect(avisos()[0].body).toContain("El servicio cambió de moneda: se usó el precio de la lista en vez del fijo.")
  })

  it.each([
    ["con precio de lista", null, 40000, 'El servicio ya no tiene el modelo "Notebook": se usó el precio general.'],
    ["con precio fijo", "35000.00", 35000, 'El servicio ya no tiene el modelo "Notebook".'],
  ])("si el modelo ya no está, dice qué precio usó: %s", async (_caso, precio_fijo, precio, nota) => {
    await generarOrdenDeMantenimiento({ ...FILA, variante: "Notebook", precio_fijo }, HOY)
    expect(linea()).toMatchObject({ precioUnitario: precio })
    expect(avisos()[0].body.endsWith(nota)).toBe(true)
  })

  it("con el servicio eliminado crea la orden igual y dice qué falta", async () => {
    await generarOrdenDeMantenimiento({ ...FILA, servicios: { ...FILA.servicios, deleted_at: "2026-12-30" } }, HOY)
    expect(orden()).toMatchObject({ problema_reportado: "Mantenimiento mensual" })
    expect(agregarLineaServicio).not.toHaveBeenCalled()
    expect(avisos()[0].body).toContain("El servicio ya no está en tu lista: cargalo a mano en la orden.")
  })

  it.each([
    ["la base rechaza el servicio", () => vi.mocked(agregarLineaServicio).mockResolvedValue({ ok: false, respuesta: Response.json({ error: "No hay cotización del dólar" }, { status: 409 }) } as any)],
    ["la base falla", () => vi.mocked(agregarLineaServicio).mockRejectedValue(new Error("caída"))],
  ])("si %s, la orden queda y el aviso lo dice", async (_caso, preparar) => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    preparar()
    expect(await generarOrdenDeMantenimiento(FILA, HOY)).toBe("creada")
    expect(avisos()[0].body).toContain("No se pudo cargar el servicio: agregalo desde la solapa Servicios.")
    expect(de("mantenimientos", "update")).toHaveLength(1)
  })

  it.each([
    ["ya no está", { ...TECNICO, deleted_at: "2026-12-30" }],
    ["dejó de ser técnico", { ...TECNICO, rol: "VENDEDOR" }],
    ["pasó a otra sucursal", { ...TECNICO, sucursal_id: "suc-9" }],
  ])("si el técnico %s, queda sin asignar y lo dice", async (_caso, tecnico) => {
    await generarOrdenDeMantenimiento({ ...FILA, tecnico }, HOY)
    expect(orden().tecnico_id).toBeNull()
    expect(avisos()[0].body).toContain("Quedó sin técnico: Tito ya no está disponible.")
    expect(avisos().map((a) => a.user_id)).toEqual(["admin-1"])
  })

  it("si la sucursal ya no está activa usa la principal", async () => {
    await generarOrdenDeMantenimiento({ ...FILA, tecnico_id: null, tecnico: null, sucursales: { activo: false, deleted_at: null } }, HOY)
    expect(orden().sucursal_id).toBe("suc-principal")
  })

  it("aclara si la orden anterior sigue sin terminar", async () => {
    base.anterior = { codigo_orden: "PC071", numero_orden: 71 }
    await generarOrdenDeMantenimiento(FILA, HOY)
    expect(avisos()[0].body).toContain("La orden anterior, PC071, sigue sin terminar.")
  })

  it("con tres meses de atraso crea una sola y sigue después de hoy", async () => {
    await generarOrdenDeMantenimiento({ ...FILA, proxima_fecha: "2026-10-05" }, HOY)
    expect(de("ordenes_servicio", "insert")).toHaveLength(1)
    expect(orden().mantenimiento_fecha).toBe("2026-10-05")
    // No el 5 de enero, que es hoy: habría una segunda orden en la corrida siguiente.
    expect(de("mantenimientos", "update")[0].valores.proxima_fecha).toBe("2027-02-05")
  })
})

describe("cortes y corridas a la vez", () => {
  it("si la corrida anterior se cortó antes de cargar el servicio, lo completa sin crear otra orden", async () => {
    base.existente = { id: "o-cortada", codigo_orden: "PC089", numero_orden: 89, tecnico_id: "t1", fecha_ingreso: "2027-01-05T10:00:00Z" }
    expect(await generarOrdenDeMantenimiento(FILA, HOY)).toBe("creada")
    expect(getNextOrderNumberByType).not.toHaveBeenCalled()
    expect(de("ordenes_servicio", "insert")).toHaveLength(0)
    expect(vi.mocked(agregarLineaServicio).mock.calls[0][0].ordenId).toBe("o-cortada")
    expect(de("mantenimientos", "update")[0].valores.proxima_fecha).toBe("2027-02-05")
    expect(avisos()[0].title).toBe("Orden PC089 creada por mantenimiento")
  })

  it("si el servicio ya estaba cargado, no lo repite", async () => {
    base.existente = { id: "o-cortada", codigo_orden: "PC089", numero_orden: 89, tecnico_id: "t1", fecha_ingreso: "2027-01-05T10:00:00Z" }
    base.lineas = [{ id: "l1" }]
    await generarOrdenDeMantenimiento(FILA, HOY)
    expect(agregarLineaServicio).not.toHaveBeenCalled()
    expect(de("mantenimientos", "update")).toHaveLength(1)
  })

  it("completa una orden cortada aunque el plan se haya quedado sin cupo", async () => {
    limiteDeLaBase = 1
    base.existente = { id: "o-cortada", codigo_orden: "PC089", numero_orden: 89, tecnico_id: "t1", fecha_ingreso: "2027-01-05T10:00:00Z" }
    expect(await generarOrdenDeMantenimiento(FILA, HOY)).toBe("creada")
  })

  it.each([
    ["recién creada por otra corrida", () => { base.existente = { id: "o1", codigo_orden: "PC089", numero_orden: 89, tecnico_id: null, fecha_ingreso: "2027-01-05T10:59:30Z" } }],
    ["creada por otra corrida en el mismo instante", () => { base.insertError = { code: "23505", message: "ordenes_servicio_mantenimiento_uidx" } }],
  ])("no toca una %s", async (_caso, preparar) => {
    preparar()
    expect(await generarOrdenDeMantenimiento(FILA, HOY)).toBe("en_curso")
    expect(agregarLineaServicio).not.toHaveBeenCalled()
    expect(de("mantenimientos", "update")).toHaveLength(0)
    expect(avisos()).toHaveLength(0)
  })

  it("si otra corrida ya corrió la fecha, no avisa dos veces", async () => {
    base.avanzadas = []
    expect(await generarOrdenDeMantenimiento(FILA, HOY)).toBe("en_curso")
    expect(avisos()).toHaveLength(0)
  })

  it("un número de orden repetido no se confunde con la orden ya creada", async () => {
    base.insertError = { code: "23505", message: "ordenes_servicio_organization_id_numero_orden_key" }
    await expect(generarOrdenDeMantenimiento(FILA, HOY)).rejects.toMatchObject({ code: "23505" })
  })

  it("si la base no crea la orden, no corre la fecha", async () => {
    base.insertError = { code: "XX000", message: "caída" }
    await expect(generarOrdenDeMantenimiento(FILA, HOY)).rejects.toMatchObject({ code: "XX000" })
    expect(de("mantenimientos", "update")).toHaveLength(0)
  })
})

describe("sin cupo en el plan", () => {
  beforeEach(() => {
    vi.mocked(checkPlanLimit).mockResolvedValue({ allowed: false, current: 20, limit: 20 })
    limiteDeLaBase = 20
  })

  it("no gasta un número, avisa a los administradores y deja la fecha para reintentar", async () => {
    expect(await generarOrdenDeMantenimiento(FILA, HOY)).toBe("sin_cupo")
    expect(getNextOrderNumberByType).not.toHaveBeenCalled()
    expect(de("mantenimientos", "update")[0].valores).toEqual({ aviso_sin_cupo_fecha: HOY })
    expect(avisos()).toHaveLength(1)
    expect(avisos()[0]).toMatchObject({
      user_id: "admin-1", title: "No se creó una orden de mantenimiento",
      body: "Estudio Sur: PCs de la oficina. Llegaste al límite de órdenes de tu plan. Se crea sola cuando vuelva a haber lugar.",
      action_url: "/clientes/c1",
    })
  })

  it("avisa una sola vez por vencimiento", async () => {
    expect(await generarOrdenDeMantenimiento({ ...FILA, aviso_sin_cupo_fecha: HOY }, HOY)).toBe("sin_cupo")
    expect(avisos()).toHaveLength(0)
  })

  it("mira el mismo límite que la base: uno propio del taller, menor al del plan, no gasta un número por hora", async () => {
    vi.mocked(checkPlanLimit).mockResolvedValue({ allowed: true, current: 10, limit: null })
    limiteDeLaBase = 10
    expect(await generarOrdenDeMantenimiento({ ...FILA, aviso_sin_cupo_fecha: HOY }, HOY)).toBe("sin_cupo")
    expect(getNextOrderNumberByType).not.toHaveBeenCalled()
  })

  it.each(["past_due", "canceled"] as const)("con la suscripción suspendida (%s) no crea, no gasta un número y no dice que es el límite", async (reason) => {
    vi.mocked(hasValidAccess).mockResolvedValue({ hasAccess: false, reason })
    limiteDeLaBase = null
    expect(await generarOrdenDeMantenimiento(FILA, HOY)).toBe("suspendido")
    expect(getNextOrderNumberByType).not.toHaveBeenCalled()
    expect(de("mantenimientos", "update")).toHaveLength(0)
    expect(avisos()).toHaveLength(0)
  })

  it("también si el límite salta recién al insertar", async () => {
    vi.mocked(checkPlanLimit).mockResolvedValue({ allowed: true, current: 19, limit: 20 })
    base.insertError = { code: "P0001", message: "PLAN_LIMIT_EXCEEDED:ordenes:20:20" }
    expect(await generarOrdenDeMantenimiento(FILA, HOY)).toBe("sin_cupo")
    expect(avisos()).toHaveLength(1)
  })
})
