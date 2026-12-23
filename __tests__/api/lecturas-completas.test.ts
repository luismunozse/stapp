// @vitest-environment node
/** Totales y listas que se quedaban en las primeras 1000 filas (el tope silencioso de PostgREST). */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, parseResponse } from "./helpers"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"

vi.mock("@/lib/catalogo/recibe-pedidos", () => ({ catalogoRecibePedidos: vi.fn().mockResolvedValue(false) }))
vi.mock("@/lib/superadmin-auth", () => ({
  requireSuperadmin: vi.fn().mockResolvedValue({ error: null, email: "admin@example.com" }),
}))
vi.mock("@/lib/superadmin-audit", () => ({
  createSuperadminAuditLogger: vi.fn(() => ({ log: vi.fn().mockResolvedValue(undefined) })),
}))

import { GET as clientesGet } from "@/app/api/clientes/route"
import { GET as summaryGet } from "@/app/api/tecnicos/summary/route"
import { GET as insightsGet } from "@/app/api/tecnicos/[id]/insights/route"
import { GET as itemsGet } from "@/app/api/public/catalogo/[slug]/items/route"
import { GET as suscripcionesGet } from "@/app/api/superadmin/subscriptions/route"
import { GET as superadminExportGet } from "@/app/api/superadmin/export/route"
import { fetchCatalogoBaseData } from "@/lib/catalogo/fetch-data"

const n = (i: number) => String(i).padStart(5, "0")
const lista = <T>(cantidad: number, armar: (i: number) => T) => Array.from({ length: cantidad }, (_, i) => armar(i))
const MAX = { maxFilas: 1000 }
const ayer = new Date(Date.now() - 86_400_000).toISOString()

describe("lecturas completas con más de 1000 filas", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN" })
  })

  it("clientes: el total adeudado suma a todos", async () => {
    montarSupabaseEnMemoria(
      {
        v_clientes_resumen: lista(1500, (i) => ({
          id: `c-${n(i)}`, organization_id: "org-1", nombre: `Cliente ${n(i)}`, created_at: ayer, deuda_pendiente: "10",
        })),
      },
      MAX
    )

    const { status, body } = await parseResponse(await clientesGet(new Request("http://localhost/api/clientes")))

    expect(status).toBe(200)
    expect(body.totalDeuda).toBe(15000)
  })

  describe("técnicos", () => {
    beforeEach(() => {
      montarSupabaseEnMemoria(
        {
          users: [{ id: "t1", organization_id: "org-1", rol: "TECNICO", nombre: "Ana" }],
          ordenes_servicio: lista(1200, (i) => ({
            id: `o-${n(i)}`, organization_id: "org-1", tecnico_id: "t1", numero_orden: i, codigo_orden: null, dispositivo: "Equipo",
            tipo_dispositivo: "CELULAR", marca: "Otra", estado: "ENTREGADO", fecha_ingreso: ayer, fecha_completado: ayer,
            fecha_prometida: null, costo_final: 100, es_reingreso: false, es_practica: false, orden_origen_id: null, repuestos_orden: [],
          })),
        },
        MAX
      )
    })

    it("el resumen cuenta todas las órdenes del período", async () => {
      const { body } = await parseResponse(await summaryGet(new Request("http://localhost/api/tecnicos/summary")))
      expect(body.tecnicos[0]).toMatchObject({ tecnicoId: "t1", ordenesPeriodo: 1200, completadas: 1200, ingresos: 120000 })
    })

    it("la ficha del técnico también", async () => {
      const res = await insightsGet(new Request("http://localhost/api/tecnicos/t1/insights"), { params: Promise.resolve({ id: "t1" }) })
      const { body } = await parseResponse(res)
      expect(body.totales).toMatchObject({ totalOrdenes: 1200, completadas: 1200 })
    })
  })

  describe("tienda online", () => {
    beforeEach(() => {
      montarSupabaseEnMemoria(
        {
          catalogo_config: [{
            slug: "mi-taller", titulo: "T", descripcion: null, color_primary: "#111111", whatsapp: null, banner_url: null,
            trust_badges: [], activo: true, organization_id: "org-1", max_unidades_por_producto: null,
          }],
          organizations: [{ id: "org-1", nombre: "T", nombre_mostrar: "T", logo_url: null, telefono: null, moneda: "ARS", pais: "AR" }],
          catalogo_items: lista(1300, (i) => ({
            id: `i-${n(i)}`, organization_id: "org-1", activo: true, tipo: "PRODUCTO", nombre: `Item ${n(i)}`, descripcion: null,
            categoria_id: null, precio: 1, precio_hasta: null, precio_lista: null, imagen_url: null, imagenes: [], etiquetas: [],
            stock: 1, destacado: false, inventario_id: null, orden: 0, inventario: null, variantes: [],
          })),
        },
        MAX
      )
    })

    it("la página publica todos los productos", async () => {
      const datos = await fetchCatalogoBaseData("mi-taller")
      expect(new Set(datos?.items.map((i) => i.id)).size).toBe(1300)
    })

    it("la lista pública de ítems también", async () => {
      const res = await itemsGet(new Request("http://localhost/api/public/catalogo/mi-taller/items"), {
        params: Promise.resolve({ slug: "mi-taller" }),
      })
      const { status, body } = await parseResponse(res)
      expect(status).toBe(200)
      expect(body.items).toHaveLength(1300)
    })
  })
})

describe("superadmin: suscripciones", () => {
  const vieja = "2026-01-01T00:00:00Z"
  const sub = (org: string) => ({
    id: `s-${org}`, organization_id: org, status: "ACTIVE", billing_period: null, payment_provider: null, current_period_start: null,
    current_period_end: null, trial_end: null, cancel_at_period_end: false, created_at: vieja, plan_id: "p1",
    plans: { id: "p1", nombre: "Profesional", tipo: "PRO" },
    organizations: { nombre: org, slug: org },
  })
  const org = (id: string) => ({ id, nombre: id, slug: id, activo: true, created_at: vieja, email: null, deleted_at: null })

  it("marca activo al taller que solo cargó órdenes, aunque otro tenga miles", async () => {
    const orden = (id: string, organization_id: string) => ({ id, organization_id, es_practica: false, fecha_ingreso: ayer })
    montarSupabaseEnMemoria(
      {
        subscriptions: [sub("org-a"), sub("org-b"), sub("org-c")],
        organizations: [org("org-a"), org("org-b"), org("org-c")],
        ordenes_servicio: [...lista(1400, (i) => orden(`o-${n(i)}`, "org-a")), orden("z-1", "org-b")],
      },
      MAX
    )

    const { status, body } = await parseResponse(await suscripcionesGet(new Request("http://localhost/api/superadmin/subscriptions")))

    expect(status).toBe(200)
    const actividad = Object.fromEntries(
      body.subscriptions.map((s: { organization: { id: string }; hasRecentActivity: boolean }) => [s.organization.id, s.hasRecentActivity])
    )
    expect(actividad).toEqual({ "org-a": true, "org-b": true, "org-c": false })
  })

  it("el archivo trae el nombre del plan", async () => {
    const { consultas } = montarSupabaseEnMemoria({ subscriptions: [sub("org-a")] })

    const res = await superadminExportGet(new Request("http://localhost/api/superadmin/export?type=subscriptions"))

    expect(res.status).toBe(200)
    expect((await res.text()).split("\n")[1]).toContain("Profesional")
    // La tabla plans tiene `nombre`: con `name` la base rechaza la consulta entera.
    expect(consultas("subscriptions")[0]).toMatch(/plans \(nombre\)/)
  })
})
