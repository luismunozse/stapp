/** Superadmin: las listas no se cortan en 50, 100 ni 1.000 sin avisar. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createGetRequest, parseResponse } from "./helpers"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"

vi.mock("@/lib/superadmin-auth", () => ({
  requireSuperadmin: vi.fn().mockResolvedValue({ error: null, email: "root@stapp.com.ar" }),
}))
vi.mock("@/lib/superadmin-audit", () => ({
  createSuperadminAuditLogger: () => ({ log: vi.fn().mockResolvedValue(undefined) }),
}))
import { GET as opciones } from "@/app/api/superadmin/organizations/opciones/route"
import { GET as leads } from "@/app/api/superadmin/leads/route"
import { GET as conversaciones } from "@/app/api/superadmin/conversaciones/route"
import { GET as exportarAuditoria } from "@/app/api/superadmin/audit-logs/export/route"
import { GET as detalle } from "@/app/api/superadmin/organizations/[id]/route"

const LIMITE = { maxFilas: 1000 }
const n = (i: number) => String(i).padStart(5, "0")
const pedir = async (get: (r: any) => Promise<Response>, ruta: string) =>
  parseResponse(await get(createGetRequest(`http://localhost/api/superadmin/${ruta}`)))

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("opciones de talleres", () => {
  it("trae todos, sin el del panel, y marca los archivados", async () => {
    const organizations = [
      ...Array.from({ length: 1300 }, (_, i) => ({ id: `o${n(i)}`, nombre: `Taller ${n(i)}`, slug: `t${i}`, activo: true, deleted_at: i === 0 ? "2026-12-01T00:00:00Z" : null })),
      { id: "zz", nombre: "Panel", slug: "superadmin", activo: true, deleted_at: null },
    ]
    montarSupabaseEnMemoria({ organizations }, LIMITE)
    const { status, body } = await pedir(opciones, "organizations/opciones")
    expect(status).toBe(200)
    expect(body.organizations).toHaveLength(1300)
    expect(body.organizations[0]).toEqual({ id: "o00000", nombre: "Taller 00000", slug: "t0", activo: true, archivada: true })
    expect(body.organizations.some((o: any) => o.slug === "superadmin")).toBe(false)
  })

  it("si falla la lectura, 500", async () => {
    montarSupabaseEnMemoria({ organizations: [] }, { errorDeLectura: { organizations: { message: "timeout" } } })
    expect((await pedir(opciones, "organizations/opciones")).status).toBe(500)
  })
})

describe("leads", () => {
  const lead = (i: number, over = {}) => ({
    id: `l${n(i)}`, nombre: `Lead ${i}`, email: null, telefono: null, empresa: null, estado: "NUEVO", origen: "CHATBOT",
    urgencia: "baja", score: 10, created_at: "2026-12-01T00:00:00Z", chatbot_conversaciones: [], ...over,
  })
  const filas = [
    ...Array.from({ length: 60 }, (_, i) => lead(i, { score: 90 })),
    ...Array.from({ length: 5 }, (_, i) => lead(100 + i, { score: 72 })),
    ...Array.from({ length: 4 }, (_, i) => lead(200 + i, { estado: "CALIFICADO" })),
    ...Array.from({ length: 3 }, (_, i) => lead(300 + i, { estado: "CONVERTIDO", origen: "OTRO" })),
  ]

  it("los totales cuentan todos, no los de la página", async () => {
    montarSupabaseEnMemoria({ leads: filas })
    const { body } = await pedir(leads, "leads")
    expect(body.leads).toHaveLength(50)
    expect(body.total).toBe(72)
    expect(body.stats).toEqual({ calientes: 60, calificados: 69, convertidos: 3 })
  })

  it("la segunda página trae el resto y los filtros valen también para los totales", async () => {
    montarSupabaseEnMemoria({ leads: filas })
    expect((await pedir(leads, "leads?page=2")).body.leads).toHaveLength(22)
    montarSupabaseEnMemoria({ leads: filas })
    expect((await pedir(leads, "leads?origen=OTRO")).body).toMatchObject({ total: 3, stats: { calientes: 0, calificados: 0, convertidos: 3 } })
  })
})

describe("conversaciones", () => {
  const conv = (i: number) => ({
    id: `c${n(i)}`, session_id: `s${i}`, ip_address: null, referrer: null, created_at: `2026-12-01T00:00:${String(i % 60).padStart(2, "0")}Z`,
    activa: true, lead_capturado: false, lead_id: null, leads: null,
  })
  it("la segunda página trae las que siguen", async () => {
    montarSupabaseEnMemoria({ chatbot_conversaciones: Array.from({ length: 55 }, (_, i) => conv(i)), chatbot_mensajes: [] })
    const { body } = await pedir(conversaciones, "conversaciones?page=2")
    expect(body.conversaciones).toHaveLength(5)
    expect(body.total).toBe(55)
  })

  it("cuenta todos los mensajes aunque pasen los 1.000", async () => {
    const chatbot_mensajes = Array.from({ length: 1500 }, (_, i) => ({
      id: `m${n(i)}`, conversacion_id: i < 1100 ? "c00000" : "c00001", tipo: "USER", contenido: `msg ${i}`,
      created_at: new Date(Date.UTC(2026, 11, 1) + i * 1000).toISOString(),
    }))
    montarSupabaseEnMemoria({ chatbot_conversaciones: [conv(0), conv(1)], chatbot_mensajes }, LIMITE)
    const { body } = await pedir(conversaciones, "conversaciones")
    const porId = Object.fromEntries(body.conversaciones.map((c: any) => [c.id, c]))
    expect(porId.c00000).toMatchObject({ mensaje_count: 1100, ultimo_mensaje_usuario: "msg 1099" })
    expect(porId.c00001).toMatchObject({ mensaje_count: 400, ultimo_mensaje_usuario: "msg 1499" })
  })
})

describe("exportar auditoría", () => {
  const log = (i: number, over = {}) => ({
    id: `a${n(i)}`, organization_id: "o1", user_id: null, action: "UPDATE", entity: "clientes", entity_id: null, description: null,
    changes: {}, ip_address: null, user_agent: null, created_at: new Date(Date.UTC(2026, 11, 1) + i * 1000).toISOString(),
    "changes->>is_superadmin_action": null, ...over,
  })
  const exportar = async (query = "") => {
    const res = await exportarAuditoria(createGetRequest(`http://localhost/api/superadmin/audit-logs/export?${query}`))
    return { res, renglones: (await res.text()).split("\n") }
  }

  it("trae más de 1.000 registros", async () => {
    montarSupabaseEnMemoria({ audit_logs: Array.from({ length: 2300 }, (_, i) => log(i)), organizations: [{ id: "o1", nombre: "Taller", slug: "t" }], users: [] }, LIMITE)
    const { res, renglones } = await exportar()
    expect(res.status).toBe(200)
    expect(renglones).toHaveLength(2301)
    expect(res.headers.get("X-Registros-Totales")).toBe("2300")
  })

  it("si hay más de los que entran, dice cuántos hay", async () => {
    montarSupabaseEnMemoria({ audit_logs: Array.from({ length: 20100 }, (_, i) => log(i)), organizations: [], users: [] }, LIMITE)
    const { res, renglones } = await exportar()
    expect(renglones).toHaveLength(20001)
    expect(res.headers.get("X-Registros-Totales")).toBe("20100")
    // los más nuevos
    expect(renglones[1]).toContain(log(20099).created_at)
  })

  it("respeta la solapa elegida", async () => {
    montarSupabaseEnMemoria({ audit_logs: [log(0), log(1, { action: "LOGIN" })], organizations: [], users: [] }, LIMITE)
    const { renglones } = await exportar("tab=security")
    expect(renglones).toHaveLength(2)
    expect(renglones[1]).toContain("LOGIN")
  })

  it("la búsqueda encuentra por autor y por descripción", async () => {
    const audit_logs = [
      log(0, { "changes->>performer_email": "luis@stapp.com.ar", "changes->>description": null }),
      log(1, { description: "Rol cambiado", "changes->>performer_email": null, "changes->>description": null }),
    ]
    montarSupabaseEnMemoria({ audit_logs, organizations: [], users: [] }, LIMITE)
    expect((await exportar("search=luis")).renglones).toHaveLength(2)
    montarSupabaseEnMemoria({ audit_logs, organizations: [], users: [] }, LIMITE)
    expect((await exportar("search=cambiado")).renglones).toHaveLength(2)
  })

  it("un nombre con comas no corre las columnas", async () => {
    montarSupabaseEnMemoria({ audit_logs: [log(0)], organizations: [{ id: "o1", nombre: "Pérez, Juan", slug: "t" }], users: [] }, LIMITE)
    expect((await exportar()).renglones[1]).toContain('"Pérez, Juan"')
  })
})

describe("órdenes por mes de un taller", () => {
  it("cuenta los meses recientes aunque haya más de 1.000", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-31T15:00:00Z"), toFake: ["Date"] })
    const orden = (i: number, fecha: string, es_practica = false) => ({ id: `r${n(i)}`, organization_id: "o1", es_practica, fecha_ingreso: fecha })
    montarSupabaseEnMemoria(
      {
        organizations: [{ id: "o1", nombre: "Taller", slug: "t" }], users: [], organization_usage: [], subscriptions: [], organization_limit_overrides: [],
        ordenes_servicio: [
          ...Array.from({ length: 1200 }, (_, i) => orden(i, "2026-08-15T12:00:00Z")),
          ...Array.from({ length: 30 }, (_, i) => orden(2000 + i, "2026-12-10T12:00:00Z")),
          orden(3000, "2026-12-11T12:00:00Z", true),
          // 22:30 del 30/11 en Argentina
          orden(3001, "2026-12-01T01:30:00Z"),
        ],
      },
      LIMITE
    )
    const { body } = await parseResponse(
      await detalle(createGetRequest("http://localhost/api/superadmin/organizations/o1"), { params: Promise.resolve({ id: "o1" }) })
    )
    expect(body.ordersHistory).toEqual([
      { month: "2026-07", count: 0 }, { month: "2026-08", count: 1200 }, { month: "2026-09", count: 0 },
      { month: "2026-10", count: 0 }, { month: "2026-11", count: 1 }, { month: "2026-12", count: 30 },
    ])
  })
})
