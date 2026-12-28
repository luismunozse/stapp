// @vitest-environment node
/**
 * Herramientas del asistente, parte 3: consultar_stock, resumen_ventas, resumen_caja y
 * turnos_agenda. Lo central es qué NO se entrega: costos, ventas ajenas, la caja sin permiso,
 * otra sucursal y otra organización; y qué herramientas se ofrecen a cada rol, en orden fijo.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"
import { HERRAMIENTAS, herramientasDisponibles } from "@/lib/asistente/herramientas"
import { consultarStock } from "@/lib/asistente/herramientas/consultar-stock"
import { resumenVentas } from "@/lib/asistente/herramientas/resumen-ventas"
import { resumenCaja } from "@/lib/asistente/herramientas/resumen-caja"
import { turnosAgenda } from "@/lib/asistente/herramientas/turnos-agenda"

vi.mock("@/lib/currency/tipo-cambio.server", () => ({
  cargarConfigMoneda: vi.fn(async () => ({ config: null, fila: null })),
  resolverTipoCambio: vi.fn(async () => null),
}))

const A = "suc-A"
const B = "suc-B"

const ctx = (role: string, sucursalId: string | null, userId: string, verTodas = role === "ADMIN") => ({
  actor: { organizationId: "org-1", userId, role, sucursalId },
  moneda: "ARS",
  zonaHoraria: "America/Argentina/Buenos_Aires",
  filtroLectura: { verTodas, sucursalId: verTodas ? null : sucursalId },
})
const admin = ctx("ADMIN", null, "adm")
const adminEnA = ctx("ADMIN", A, "adm", false)
const vendedor = ctx("VENDEDOR", A, "v-1")
const vendedorSinSucursal = ctx("VENDEDOR", null, "v-1")
const tecnico = ctx("TECNICO", A, "t-1")

const ORG = {
  id: "org-1",
  rubro: "celulares",
  modulo_agenda: true,
  umbral_stock_bajo: 5,
  tecnicos_operan_pos: false,
  vendedores_manejan_caja: false,
  vendedores_administran_inventario: false,
  tecnicos_ven_telefono_clientes: true,
  pos_exige_caja_abierta: false,
}
type Tablas = Record<string, Record<string, any>[]>
const montar = (
  tablas: Tablas = {},
  org: Record<string, unknown> = {},
  opciones: Parameters<typeof montarSupabaseEnMemoria>[1] = {}
) => montarSupabaseEnMemoria({ organizations: [{ ...ORG, ...org }], ...tablas }, opciones)

// Martes 22/12/2026, 22:30 en Buenos Aires: en UTC ya es miércoles 23.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-23T01:30:00Z"))
})
afterEach(() => {
  vi.useRealTimers()
})

describe("qué herramientas se ofrecen", () => {
  const nombres = async (c: typeof admin) => (await herramientasDisponibles(c)).map((h) => h.definicion.name)
  const BASE = ["ver_orden", "buscar_ordenes", "resumen_cliente", "resumen_ordenes", "consultar_stock"]
  const TODO = { modulo_agenda: true, tecnicos_operan_pos: true, vendedores_manejan_caja: true }
  const NADA = { modulo_agenda: false }

  it("el orden de la lista es fijo: las nuevas van al final", () => {
    expect(HERRAMIENTAS.map((h) => h.definicion.name)).toEqual([...BASE, "resumen_ventas", "resumen_caja", "turnos_agenda"])
  })

  it.each([
    ["ADMIN", admin, NADA, [...BASE, "resumen_ventas", "resumen_caja"]],
    ["ADMIN con agenda", admin, TODO, [...BASE, "resumen_ventas", "resumen_caja", "turnos_agenda"]],
    ["VENDEDOR", vendedor, NADA, [...BASE, "resumen_ventas"]],
    ["VENDEDOR con caja y agenda", vendedor, TODO, [...BASE, "resumen_ventas", "resumen_caja", "turnos_agenda"]],
    ["TECNICO", tecnico, NADA, BASE],
    ["TECNICO con todo prendido (nunca la caja)", tecnico, TODO, [...BASE, "resumen_ventas", "turnos_agenda"]],
  ])("%s", async (_n, c, org, esperado) => {
    montar({}, org)
    expect(await nombres(c)).toEqual(esperado)
    expect(await nombres(c)).toEqual(esperado)
  })

  it("si no se pueden leer los permisos, no se ofrece lo que depende de ellos", async () => {
    const error = { errorDeLectura: { organizations: { message: "sin conexión" } } }
    montar({}, TODO, error)
    expect(await nombres(vendedor)).toEqual([...BASE, "resumen_ventas"])
    montar({}, TODO, error)
    expect(await nombres(tecnico)).toEqual(BASE)
  })
})

describe("consultar_stock", () => {
  const item = (id: string, nombre: string, extra: Record<string, unknown> = {}) => ({
    id, organization_id: "org-1", codigo: `COD-${id}`, nombre, categoria: "Repuestos", stock: 0, stock_reservado: 0,
    precio_compra: 77123, precio_venta: 100000, moneda: null, stock_minimo: null, es_kit: false, tipo_kit: null,
    atributos: null, deleted_at: null, bajo_stock: false, ...extra,
  })
  const pantalla = item("i1", "Pantalla iPhone 13", { stock: 12, stock_reservado: 2 })
  const modulo = item("i2", "Módulo Samsung A52", { stock: 1, bajo_stock: true })
  const enDepo = (inv: Record<string, any>, deposito_id: string, stock: number, stock_reservado = 0) => ({
    id: `${inv.id}-${deposito_id}`, organization_id: "org-1", inventario_id: inv.id, deposito_id, stock, stock_reservado, inventario: inv,
  })
  const DEPOSITOS = [
    { id: "d-A", organization_id: "org-1", nombre: "Depósito A", activo: true, deleted_at: null, sucursal_id: A, sucursales: { nombre: "Centro" } },
    { id: "d-B", organization_id: "org-1", nombre: "Depósito B", activo: true, deleted_at: null, sucursal_id: B, sucursales: { nombre: "Norte" } },
    { id: "d-X", organization_id: "org-2", nombre: "Ajeno", activo: true, deleted_at: null, sucursal_id: "suc-X", sucursales: { nombre: "Ajena" } },
  ]
  const tablas = (): Tablas => ({
    inventario: [
      pantalla,
      modulo,
      item("i3", "Pantalla archivada", { deleted_at: "2026-01-01T00:00:00Z" }),
      item("i4", "Pantalla de otra organización", { organization_id: "org-2", stock: 99 }),
    ],
    inventario_depositos: [enDepo(pantalla, "d-A", 3, 1), enDepo(pantalla, "d-B", 9, 1), enDepo(modulo, "d-B", 1)],
    depositos: DEPOSITOS,
  })
  const pedir = async (input: unknown, c: typeof admin) => (await consultarStock.ejecutar(input, c)).datos as any

  it("un admin ve el total, cada depósito y el costo; nunca otra organización ni lo archivado", async () => {
    montar(tablas())
    const d = await pedir({ texto: "pantallas" }, admin)
    expect(d.total).toBe(1)
    expect(d.productos[0]).toMatchObject({ nombre: "Pantalla iPhone 13", stock: 12, disponible: 10, precioVenta: 100000, moneda: "ARS", costo: 77123 })
    expect(d.productos[0].depositos).toEqual([
      { deposito: "Depósito A", sucursal: "Centro", stock: 3 },
      { deposito: "Depósito B", sucursal: "Norte", stock: 9 },
    ])
  })

  it("un vendedor, un técnico o un admin parado en una sucursal ven solo el stock de esa sucursal", async () => {
    for (const c of [vendedor, tecnico, adminEnA]) {
      montar(tablas())
      const d = await pedir({ texto: "pantalla de iphone" }, c)
      expect(d.productos[0]).toMatchObject({ stock: 3, disponible: 2 })
      expect(d.productos[0].depositos).toEqual([{ deposito: "Depósito A", sucursal: "Centro", stock: 3 }])
      expect(JSON.stringify(d)).not.toMatch(/Norte|Depósito B/)
    }
  })

  it.each([
    ["técnico, aunque el permiso de vendedores esté prendido", tecnico, { vendedores_administran_inventario: true }, {}],
    ["vendedor sin el permiso", vendedor, {}, {}],
    ["vendedor si el permiso no se puede leer", vendedor, { vendedores_administran_inventario: true }, { errorDeLectura: { organizations: { message: "x" } } }],
  ])("sin costo: %s; ni se lee de la base", async (_n, c, org, opciones) => {
    const mem = montar(tablas(), org, opciones)
    const d = await pedir({ texto: "pantalla" }, c)
    expect(d.productos).toHaveLength(1)
    expect(d.productos[0]).not.toHaveProperty("costo")
    expect(d.costo).toMatch(/sin permiso/)
    expect(JSON.stringify(d)).not.toContain("77123")
    for (const tabla of ["inventario", "inventario_depositos"]) {
      expect(mem.consultas(tabla).join()).not.toContain("precio_compra")
    }
  })

  it("el costo tampoco se lee al listar el stock bajo de una sucursal", async () => {
    const mem = montar(tablas())
    await pedir({ estado: "stock_bajo" }, vendedor)
    expect(mem.consultas("inventario_depositos").join()).not.toContain("precio_compra")
  })

  it("un vendedor con el permiso de inventario sí ve el costo", async () => {
    montar(tablas(), { vendedores_administran_inventario: true })
    expect((await pedir({ texto: "pantalla" }, vendedor)).productos[0].costo).toBe(77123)
  })

  it("stock bajo: el admin usa el mismo filtro que la pantalla; por sucursal cuenta lo de sus depósitos", async () => {
    montar(tablas())
    expect((await pedir({ estado: "stock_bajo" }, admin)).productos.map((p: any) => p.nombre)).toEqual(["Módulo Samsung A52"])
    montar(tablas())
    // La pantalla tiene 12 en total pero 3 en la sucursal A (umbral 5); el módulo no está en A.
    const d = await pedir({ estado: "stock_bajo" }, vendedor)
    expect(d.productos.map((p: any) => [p.nombre, p.stock])).toEqual([["Pantalla iPhone 13", 3]])
  })

  it("encuentra con o sin tilde", async () => {
    montar(tablas())
    expect((await pedir({ texto: "módulos a52" }, admin)).total).toBe(1)
    montar(tablas())
    const d = await pedir({ texto: "modulo" }, admin)
    expect(d.productos[0].nombre).toBe("Módulo Samsung A52")
    expect(d.aviso).toMatch(/parecido/)
  })

  it("un texto con comas y paréntesis no agrega condiciones al filtro", async () => {
    montar(tablas())
    expect((await pedir({ texto: "zzz%),organization_id.eq.org-2" }, vendedor)).encontrados).toBe(0)
  })

  it("un producto en dólares conserva su moneda y avisa si no hay cotización", async () => {
    const usd = item("i9", "Notebook", { moneda: "USD", precio_venta: 500, stock: 1 })
    montar({ ...tablas(), inventario: [usd], inventario_depositos: [enDepo(usd, "d-A", 1)] })
    expect((await pedir({ texto: "notebook" }, tecnico)).productos[0]).toMatchObject({
      precioVenta: 500, moneda: "USD", precioVentaEnMonedaLocal: "sin cotización cargada",
    })
  })

  it("un usuario sin sucursal no ve stock de nadie", async () => {
    montar(tablas())
    const d = await pedir({ texto: "pantalla" }, vendedorSinSucursal)
    expect(d.encontrados).toBe(0)
    expect(d).not.toHaveProperty("productos")
  })

  it("nunca más de 20 filas, con el total real", async () => {
    const muchos = Array.from({ length: 30 }, (_, i) => item(`m${i}`, `Funda ${i}`))
    montar({ inventario: muchos, depositos: DEPOSITOS })
    const d = await pedir({ texto: "funda", limite: 20 }, admin)
    expect(d.total).toBe(30)
    expect(d.productos).toHaveLength(20)
    await expect(pedir({ texto: "funda", limite: 21 }, admin)).rejects.toThrow()
  })
})

describe("resumen_ventas", () => {
  let n = 0
  const venta = (extra: Record<string, unknown> = {}) => ({
    id: `ve-${String(++n).padStart(5, "0")}`, organization_id: "org-1", sucursal_id: A, vendedor_id: "v-1", estado: "COMPLETADA",
    total: 1000, monto_abonado: 1000, metodo_pago: "EFECTIVO", created_at: "2026-12-22T15:00:00Z", devoluciones_venta: [], ...extra,
  })
  const USERS = [
    { id: "v-1", organization_id: "org-1", nombre: "Vera" },
    { id: "v-2", organization_id: "org-1", nombre: "Omar" },
  ]
  const pedir = async (input: unknown, c: typeof admin) => (await resumenVentas.ejecutar(input, c)).datos as any

  it("neto de devoluciones, sin anuladas, con lo pendiente", async () => {
    montar({
      users: USERS,
      ventas: [
        venta(),
        venta({ total: 5000, monto_abonado: 2000, devoluciones_venta: [{ monto_devolucion: 1000, monto_aplicado_deuda: 1000 }] }),
        venta({ total: 9999, estado: "ANULADA" }),
        venta({ organization_id: "org-2", total: 7777 }),
      ],
    })
    expect(await pedir({ periodo: "hoy" }, admin)).toMatchObject({
      ventas: 2, totalVendido: 5000, devuelto: 1000, ticketPromedio: 2500, cobrado: 3000, pendienteDeCobro: 2000, anuladas: 1,
    })
  })

  it("quien no es admin recibe solo sus ventas de su sucursal, también en el desglose", async () => {
    montar({ users: USERS, ventas: [venta(), venta({ vendedor_id: "v-2", total: 4321 }), venta({ sucursal_id: B, total: 555 })] })
    const d = await pedir({ periodo: "hoy", desglose: "vendedor" }, vendedor)
    expect(d).toMatchObject({ ventas: 1, totalVendido: 1000 })
    expect(d.alcance).toMatch(/Solo las ventas del usuario/)
    expect(d.desglose.filas).toEqual([{ nombre: "Vera", ventas: 1, total: 1000 }])
    expect(JSON.stringify(d)).not.toMatch(/Omar|4321|555/)
  })

  it("un técnico habilitado ve solo las suyas; sin el permiso, ni ejecutándola a mano", async () => {
    const ventas = [venta({ vendedor_id: "t-1", total: 300 }), venta()]
    montar({ ventas }, { tecnicos_operan_pos: true })
    expect((await pedir({ periodo: "hoy" }, tecnico)).totalVendido).toBe(300)
    montar({ ventas })
    await expect(pedir({ periodo: "hoy" }, tecnico)).rejects.toThrow(/sin permiso/)
  })

  it("un admin con una sucursal elegida ve esa sucursal", async () => {
    montar({ ventas: [venta(), venta({ sucursal_id: B, total: 50 })] })
    expect((await pedir({ periodo: "hoy" }, adminEnA)).totalVendido).toBe(1000)
  })

  it("los días se cortan en la zona horaria de la organización", async () => {
    montar({ ventas: [venta({ created_at: "2026-12-23T01:00:00Z" }), venta({ created_at: "2026-12-22T02:00:00Z", total: 40 })] })
    expect((await pedir({ periodo: "hoy" }, admin)).totalVendido).toBe(1000)
    const d = await pedir({ periodo: "semana", desglose: "dia" }, admin)
    expect(d.periodo).toEqual({ desde: "2026-12-21", hasta: "2026-12-22" })
    expect(d.desglose.filas).toEqual([
      { nombre: "2026-12-22", ventas: 1, total: 1000 },
      { nombre: "2026-12-21", ventas: 1, total: 40 },
    ])
  })

  it("suma más de 1000 ventas aunque la base corte cada lectura", async () => {
    montar({ ventas: Array.from({ length: 1500 }, () => venta({ total: 1 })) }, {}, { maxFilas: 1000 })
    expect(await pedir({ periodo: "hoy" }, admin)).toMatchObject({ ventas: 1500, totalVendido: 1500 })
  })

  it("el desglose por día se corta en 20 y dice cuánto suma el resto", async () => {
    const ventas = Array.from({ length: 22 }, (_, i) => venta({ total: 10, created_at: `2026-11-${String(i + 1).padStart(2, "0")}T15:00:00Z` }))
    montar({ ventas })
    const d = await pedir({ periodo: "mes_anterior", desglose: "dia" }, admin)
    expect(d.desglose.filas).toHaveLength(20)
    expect(d.desglose.filas[0].nombre).toBe("2026-11-22")
    expect(d.aviso).toMatch(/20 de 22.*suma 20 en 2 ventas/)
  })

  it("un rango al revés o de más de un año no cae en otro período", async () => {
    montar({ ventas: [venta()] })
    expect(await pedir({ desde: "2026-12-10", hasta: "2026-12-01" }, admin)).toHaveProperty("error")
    expect(await pedir({ desde: "2024-01-01", hasta: "2026-12-01" }, admin)).toHaveProperty("error")
    await expect(pedir({ desde: "2026-02-31" }, admin)).rejects.toThrow()
  })
})

describe("resumen_caja", () => {
  const sesion = (sucursal_id: string, extra: Record<string, unknown> = {}) => ({
    id: `s-${sucursal_id}`, organization_id: "org-1", sucursal_id, estado: "ABIERTA", saldo_inicial: 10000,
    opened_at: "2026-12-22T12:00:00Z", usuario: { nombre: `Cajero ${sucursal_id}` }, sucursales: { nombre: sucursal_id }, ...extra,
  })
  let n = 0
  const mov = (extra: Record<string, unknown> = {}) => ({
    id: `m-${++n}`, organization_id: "org-1", sucursal_id: A, tipo: "INGRESO", monto: 500, metodo_pago: "EFECTIVO",
    concepto: "Ingreso", observaciones: null, fecha: "2026-12-22T15:00:00Z", afecta_rentabilidad: true, ...extra,
  })
  const tablas = (): Tablas => ({
    sesiones_caja: [sesion(A), sesion(B, { saldo_inicial: 777 }), sesion("suc-X", { organization_id: "org-2" })],
    movimientos_caja: [
      mov(),
      mov({ tipo: "EGRESO", monto: 200 }),
      mov({ monto: 900, metodo_pago: "TRANSFERENCIA" }),
      mov({ monto: 50, fecha: "2026-12-22T11:00:00Z" }),
      // Costo automático de una venta: no es plata del cajón.
      mov({ tipo: "EGRESO", monto: 6666, concepto: "Costo de mercadería - Venta #1", afecta_rentabilidad: false }),
      mov({ sucursal_id: B, monto: 3333 }),
      mov({ organization_id: "org-2", monto: 8888 }),
    ],
  })
  const pedir = async (c: typeof admin) => (await resumenCaja.ejecutar({}, c)).datos as any

  it("el efectivo esperado sale de los movimientos desde la apertura, como el cierre", async () => {
    montar(tablas(), { vendedores_manejan_caja: true })
    const d = await pedir(vendedor)
    expect(d.cajasAbiertas).toHaveLength(1)
    expect(d.cajasAbiertas[0]).toMatchObject({
      abiertaPor: "Cajero suc-A",
      abiertaDesde: "2026-12-22 09:00",
      saldoInicial: 10000,
      desdeLaApertura: { ingresos: 1400, egresos: 200, ingresosEnEfectivo: 500, egresosEnEfectivo: 200 },
      efectivoEsperado: 10300,
    })
    expect(d.hoy).toMatchObject({ fecha: "2026-12-22", ingresos: 1450, egresos: 200, neto: 1250 })
    expect(d.hoy.netoPorMetodo).toEqual({ Efectivo: 350, Transferencia: 900 })
    expect(JSON.stringify(d)).not.toMatch(/3333|777|8888|6666|suc-B/)
  })

  it("un admin en todas las sucursales ve cada caja abierta con lo suyo", async () => {
    montar(tablas())
    const d = await pedir(admin)
    expect(d.cajasAbiertas.map((c: any) => [c.sucursal, c.efectivoEsperado])).toEqual([[A, 10300], [B, 4110]])
    expect(d.hoy.ingresos).toBe(4783)
  })

  it("sin permiso no se ejecuta, y no lee la caja", async () => {
    for (const c of [vendedor, tecnico]) {
      const mem = montar(tablas(), c === tecnico ? { vendedores_manejan_caja: true } : {})
      await expect(pedir(c)).rejects.toThrow(/sin permiso/)
      expect(mem.lecturas).not.toContain("sesiones_caja")
      expect(mem.lecturas).not.toContain("movimientos_caja")
    }
  })

  it("sin caja abierta lo dice, y avisa si el negocio la exige", async () => {
    montar({ sesiones_caja: [sesion(A, { estado: "CERRADA" })] }, { pos_exige_caja_abierta: true })
    const d = await pedir(admin)
    expect(d.cajasAbiertas).toEqual([])
    expect(d.aviso).toMatch(/No hay una caja abierta.*exige/)
  })

  it("si no se pueden leer las sesiones falla: no dice que la caja está cerrada", async () => {
    montar(tablas(), {}, { errorDeLectura: { sesiones_caja: { message: "timeout" } } })
    await expect(pedir(admin)).rejects.toThrow()
  })

  it("un vendedor sin sucursal no ve la caja de nadie", async () => {
    montar(tablas(), { vendedores_manejan_caja: true })
    const d = await pedir(vendedorSinSucursal)
    expect(d.cajasAbiertas).toEqual([])
    expect(d.hoy.ingresos).toBe(0)
  })
})

describe("turnos_agenda", () => {
  let n = 0
  const turno = (extra: Record<string, unknown> = {}) => ({
    id: `tu-${String(++n).padStart(4, "0")}`, organization_id: "org-1", sucursal_id: A, tecnico_id: "t-1", inicio: "2026-12-22T13:00:00Z", fin: null,
    estado: "agendado", tipo: "retiro", direccion: null, tipo_dispositivo: "Auto", marca: "Ford", modelo: "Fiesta", numero_serie: "AB123CD",
    problema_reportado: "Ruido", cliente_id: "c-1", cliente_snapshot: null, orden_id: null, clientes: { nombre: "Ana", telefono: "3510000000" },
    users: { nombre: "Tito" }, ordenes_servicio: null, sucursales: { nombre: "Centro" }, ...extra,
  })
  const pedir = async (input: unknown, c: typeof admin) => (await turnosAgenda.ejecutar(input, c)).datos as any

  it("hoy se corta en la zona horaria de la organización y muestra vehículo y patente", async () => {
    montar(
      { turnos: [turno(), turno({ inicio: "2026-12-23T01:00:00Z" }), turno({ inicio: "2026-12-23T13:00:00Z" }), turno({ organization_id: "org-2" })] },
      { rubro: "automotor" }
    )
    const d = await pedir({}, admin)
    expect(d.turnos.map((t: any) => t.hora)).toEqual(["10:00", "22:00"])
    expect(d.turnos[0]).toMatchObject({ vehiculo: "Auto · Ford · Fiesta", patente: "AB123CD", tipo: "Retiro de equipo", estado: "Agendado", cliente: "Ana", linkCliente: "/clientes/c-1" })
  })

  it("un técnico ve solo los suyos y un vendedor los de su sucursal", async () => {
    const turnos = [turno(), turno({ tecnico_id: "t-2" }), turno({ sucursal_id: B })]
    montar({ turnos })
    expect((await pedir({}, tecnico)).total).toBe(1)
    montar({ turnos })
    expect((await pedir({}, vendedor)).total).toBe(2)
    montar({ turnos })
    expect((await pedir({}, admin)).total).toBe(3)
    montar({ turnos })
    expect((await pedir({}, vendedorSinSucursal)).total).toBe(0)
  })

  it("el teléfono se oculta al técnico si el negocio lo apagó, también el del turno sin cliente cargado", async () => {
    montar(
      { turnos: [turno(), turno({ cliente_id: null, clientes: null, cliente_snapshot: { nombre: "Beto", telefono: "3519999999", dni: "11222333" } })] },
      { tecnicos_ven_telefono_clientes: false }
    )
    const d = await pedir({}, tecnico)
    expect(d.turnos.map((t: any) => t.cliente).sort()).toEqual(["Ana", "Beto"])
    expect(JSON.stringify(d)).not.toMatch(/3510000000|3519999999|11222333/)
  })

  it("con el módulo apagado no se ejecuta", async () => {
    montar({ turnos: [turno()] }, { modulo_agenda: false })
    await expect(pedir({}, admin)).rejects.toThrow()
  })

  it("como mucho 20 filas: quedan afuera primero los cancelados", async () => {
    montar({ turnos: [...Array.from({ length: 5 }, () => turno({ estado: "cancelado" })), ...Array.from({ length: 20 }, () => turno())] })
    const d = await pedir({}, admin)
    expect(d.total).toBe(25)
    expect(d.porEstado).toEqual({ Cancelado: 5, Agendado: 20 })
    expect(d.turnos).toHaveLength(20)
    expect(d.turnos.every((t: any) => t.estado === "Agendado")).toBe(true)
    expect(d.aviso).toMatch(/20 de 25/)
  })

  it("hasta 7 días seguidos", async () => {
    montar({ turnos: [turno(), turno({ inicio: "2026-12-24T13:00:00Z" })] })
    expect((await pedir({ dias: 3 }, admin)).total).toBe(2)
    await expect(pedir({ dias: 8 }, admin)).rejects.toThrow()
  })
})
