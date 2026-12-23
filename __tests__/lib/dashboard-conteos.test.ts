// @vitest-environment node
/** Los números del dashboard con más de 1000 filas (el tope silencioso de PostgREST). */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { consultarDatosDashboard } from "@/lib/dashboard/datos"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"

const n = (i: number) => String(i).padStart(5, "0")
const lista = <T>(cantidad: number, armar: (i: number) => T) => Array.from({ length: cantidad }, (_, i) => armar(i))
const ahora = new Date().toISOString()

const orden = (id: string, extra: Record<string, unknown> = {}) => ({
  id, organization_id: "org-1", sucursal_id: "s1", tecnico_id: "t1", estado: "ENTREGADO", es_practica: false, es_reingreso: false,
  numero_orden: 1, codigo_orden: null, dispositivo: "Equipo", costo_final: 0, total_cobrado: 0, descuento_cobro: 0,
  estado_cobro: "PAGADO", fecha_ingreso: ahora, fecha_prometida: null, created_at: ahora, clientes: { nombre: "Ana" }, ...extra,
})

const contarPor = <T>(filas: T[], clave: (f: T) => string) =>
  filas.reduce<Record<string, number>>((acc, f) => ({ ...acc, [clave(f)]: (acc[clave(f)] ?? 0) + 1 }), {})

describe("consultarDatosDashboard con mucho historial", () => {
  let base: ReturnType<typeof montarSupabaseEnMemoria>
  let datos: Awaited<ReturnType<typeof consultarDatosDashboard>>

  beforeEach(async () => {
    vi.clearAllMocks()
    base = montarSupabaseEnMemoria(
      {
        organizations: [{ id: "org-1", zona_horaria: null }],
        users: [
          { id: "t1", organization_id: "org-1", nombre: "Ana" },
          { id: "t2", organization_id: "org-1", nombre: "Beto" },
          { id: "x", organization_id: "org-2", nombre: "Ajeno" },
        ],
        ordenes_servicio: [
          ...lista(1300, (i) => orden(`a-${n(i)}`)),
          ...lista(30, (i) => orden(`b-${n(i)}`, { estado: "RECIBIDO", tecnico_id: "t2" })),
          orden("c-1", { estado: "CANCELADO", tecnico_id: null }),
          orden("c-2", { estado: "RECIBIDO", organization_id: "org-2", tecnico_id: "x" }),
        ],
        ventas: lista(1100, (i) => ({ id: `v-${n(i)}`, organization_id: "org-1", estado: "COMPLETADA", total: 10, created_at: ahora })),
        inventario: [
          { id: "i1", organization_id: "org-1", stock: 8, deleted_at: null, bajo_stock: true }, // mínimo propio de 10
          { id: "i2", organization_id: "org-1", stock: 2, deleted_at: null, bajo_stock: false }, // mínimo propio de 1
          { id: "i3", organization_id: "org-1", stock: 0, deleted_at: ahora, bajo_stock: true }, // archivado
        ],
      },
      { maxFilas: 1000 }
    )
    datos = await consultarDatosDashboard("org-1", { tipo: "todas" })
  })

  it("órdenes por estado: cuenta todo el historial", () => {
    expect(contarPor(datos.ordenesPorEstadoResult.data as { estado: string }[], (o) => o.estado)).toEqual({ ENTREGADO: 1300, RECIBIDO: 30, CANCELADO: 1 })
  })

  it("órdenes por técnico: cuenta todo el historial, solo de este taller", () => {
    const filas = datos.ordenesPorTecnicoResult.data as { estado: string; users: { nombre: string } }[]
    expect(contarPor(filas, (o) => `${o.users.nombre}:${o.estado}`)).toEqual({ "Ana:ENTREGADO": 1300, "Beto:RECIBIDO": 30 })
  })

  it("las lee contando, sin traer las órdenes", () => {
    expect(base.consultas("ordenes_servicio")).not.toContain("estado")
    expect(base.consultas("ordenes_servicio").some((c) => c.includes("users!"))).toBe(false)
  })

  it("las ventas del mes suman todas", () => {
    expect(datos.ventasMesResult.data).toHaveLength(1100)
  })

  it("bajo stock usa el mínimo de cada producto y no cuenta archivados", () => {
    expect(datos.itemsBajoStockResult.count).toBe(1)
  })
})
