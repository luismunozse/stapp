import { describe, it, expect, vi, beforeEach } from "vitest"
import { createChainMock, mockSupabaseFrom, createGetRequest } from "./helpers"
import { installPostgrestFake } from "./postgrest-fake"
import { supabaseAdmin } from "@/lib/supabase"

vi.mock("@/lib/superadmin-auth", () => ({
  requireSuperadmin: vi.fn().mockResolvedValue({ error: null, email: "admin@stapp.com.ar" }),
}))

import { GET } from "@/app/api/superadmin/organizations/route"

describe("GET /api/superadmin/organizations — archived filter", () => {
  beforeEach(() => vi.clearAllMocks())

  it("excludes archived orgs by default (filters deleted_at IS NULL)", async () => {
    const orgChain = createChainMock([], null, 0)
    mockSupabaseFrom({
      organizations: orgChain,
      users: createChainMock([]),
      subscriptions: createChainMock([]),
      audit_logs: createChainMock([]),
    })

    await GET(createGetRequest("http://localhost/api/superadmin/organizations"))

    expect(orgChain.is).toHaveBeenCalledWith("deleted_at", null)
  })

  it("includes archived when includeArchived=true (no deleted_at filter on list query, only on dup-detection)", async () => {
    const orgChain = createChainMock([], null, 0)
    mockSupabaseFrom({
      organizations: orgChain,
      users: createChainMock([]),
      subscriptions: createChainMock([]),
      audit_logs: createChainMock([]),
    })

    // page=2 skips KPI block; with includeArchived=true the list query skips .is("deleted_at", null),
    // but the duplicate-detection query always filters archived — so .is is called exactly once.
    await GET(createGetRequest("http://localhost/api/superadmin/organizations?includeArchived=true&page=2"))

    // The list query must NOT have added the deleted_at filter, but the dup-detection query does,
    // so .is("deleted_at", null) should be called exactly once (from the dup query, not the list).
    expect(orgChain.is).toHaveBeenCalledTimes(1)
    expect(orgChain.is).toHaveBeenCalledWith("deleted_at", null)
  })
})

describe("GET /api/superadmin/organizations — última actividad", () => {
  const DIA = 24 * 60 * 60 * 1000
  const haceDias = (d: number, segundos = 0) => new Date(Date.now() - d * DIA - segundos * 1000).toISOString()
  const org = (id: string, extra: Record<string, unknown> = {}) => ({
    id, nombre: `Taller ${id}`, slug: id, email: null, telefono: null, activo: true,
    created_at: haceDias(200), deleted_at: null, ...extra,
  })
  const log = (organization_id: string | null, created_at: string, n: number) => ({
    id: `log-${organization_id}-${String(n).padStart(5, "0")}`, organization_id, created_at,
  })

  // "ruidoso" solo ya llena las 1000 filas que PostgREST devuelve por consulta, y sus
  // movimientos son los más nuevos: lo que quede afuera del corte es siempre de los demás.
  const tablas = () => ({
    organizations: [
      org("ruidoso"),
      org("tranquilo"),
      org("dormido"),
      org("nuevo-sin-uso"),
      org("archivado", { deleted_at: haceDias(1) }),
    ],
    audit_logs: [
      ...Array.from({ length: 1200 }, (_, i) => log("ruidoso", haceDias(0, i), i)),
      log(null, haceDias(2), 0),
      log("tranquilo", haceDias(5), 0),
      log("tranquilo", haceDias(90), 1),
      log("dormido", haceDias(45), 0),
      log("archivado", haceDias(3), 0),
    ],
    subscriptions: [],
    users: [],
  })

  const pedir = async (query: string) => {
    const res = await GET(createGetRequest(`http://localhost/api/superadmin/organizations?${query}`))
    const body = await res.json()
    return { status: res.status, body, ids: (body.organizations ?? []).map((o: { id: string }) => o.id).sort() }
  }

  beforeEach(() => vi.clearAllMocks())

  it("«sin actividad» no incluye un taller activo cuyos registros quedan después de los primeros 1000", async () => {
    installPostgrestFake(tablas())

    const { status, body, ids } = await pedir("status=no_activity")

    expect(status).toBe(200)
    expect(ids).toEqual(["dormido", "nuevo-sin-uso"])
    expect(body.total).toBe(2)
  })

  it("«sin actividad» con archivadas incluye la archivada inactiva, no la que tuvo actividad", async () => {
    const datos = tablas()
    datos.organizations.push(org("archivado-dormido", { deleted_at: haceDias(1) }))
    installPostgrestFake(datos)

    const { ids } = await pedir("status=no_activity&includeArchived=true")

    expect(ids).toEqual(["archivado-dormido", "dormido", "nuevo-sin-uso"])
  })

  // status=active: saltea el bloque de KPIs, que no tiene que ver con la actividad.
  it.each(["status=active", "status=active&sort=usersCount&dir=desc", "status=active&sort=subscription&dir=asc"])(
    "muestra la última actividad real de cada taller de la lista (%s)",
    async (orden) => {
      const datos = tablas()
      installPostgrestFake(datos)

      const { body } = await pedir(orden)

      const fechas = Object.fromEntries(
        body.organizations.map((o: { id: string; last_activity_at: string | null }) => [o.id, o.last_activity_at])
      )
      const fechaDe = (id: string) => datos.audit_logs.find((l) => l.organization_id === id)!.created_at
      expect(fechas).toEqual({
        ruidoso: fechaDe("ruidoso"),
        tranquilo: fechaDe("tranquilo"),
        dormido: fechaDe("dormido"),
        "nuevo-sin-uso": null,
      })
    }
  )

  it("si falla la lectura de actividad, el filtro da error en vez de mostrar a todos como inactivos", async () => {
    const fake = installPostgrestFake(tablas())
    const from = fake.from
    vi.mocked(supabaseAdmin.from).mockImplementation(((tabla: string) => {
      const chain = from(tabla) as Record<string, any>
      const select = chain.select
      chain.select = (cols: string, ...resto: unknown[]) => {
        select(cols, ...resto)
        if (tabla === "audit_logs" || cols.includes("audit_logs")) {
          chain.then = (ok: (v: unknown) => unknown) =>
            Promise.resolve({ data: null, error: { code: "57014", message: "statement timeout" } }).then(ok)
        }
        return chain
      }
      return chain
    }) as any)
    const consola = vi.spyOn(console, "error").mockImplementation(() => {})

    const filtro = await pedir("status=no_activity")
    expect(filtro.status).toBe(500)

    // En la lista común es un dato accesorio: se muestra igual, sin la fecha.
    const lista = await pedir("status=active")
    expect(lista.status).toBe(200)
    expect(lista.ids).toHaveLength(4)
    expect(consola).toHaveBeenCalled()
    consola.mockRestore()
  })
})
