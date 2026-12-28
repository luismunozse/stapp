/** Un taller no puede quedar sin administrador por un cambio de rol hecho desde el panel. */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"

vi.mock("@/lib/superadmin-auth", () => ({
  requireSuperadmin: vi.fn().mockResolvedValue({ error: null, email: "root@stapp.com.ar" }),
}))
vi.mock("@/lib/superadmin-audit", () => ({
  createSuperadminAuditLogger: () => ({
    exigir: vi.fn().mockResolvedValue({ ok: true, completar: vi.fn().mockResolvedValue(undefined) }),
  }),
}))
vi.mock("@/lib/sucursal", () => ({ getPrincipalId: vi.fn().mockResolvedValue("suc-1") }))
import { POST } from "@/app/api/superadmin/users/[userId]/change-role/route"

const usuario = (id: string, over = {}) => ({
  id, nombre: id, email: `${id}@t.com`, rol: "ADMIN", organization_id: "o1", sucursal_id: null,
  deleted_at: null, acceso_bloqueado_at: null, ...over,
})
const cambiar = (id: string, rol: string) =>
  POST(
    new Request("http://localhost/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rol }) }),
    { params: Promise.resolve({ userId: id }) }
  )

beforeEach(() => vi.clearAllMocks())

describe("cambio de rol desde superadmin", () => {
  it.each([
    ["es el único", []],
    ["los otros son de otro taller", [usuario("ajeno", { organization_id: "o2" })]],
    ["el otro está dado de baja", [usuario("baja", { deleted_at: "2026-01-01T00:00:00Z" })]],
    ["el otro tiene el acceso bloqueado", [usuario("bloqueado", { acceso_bloqueado_at: "2026-01-01T00:00:00Z" })]],
    ["los otros no son administradores", [usuario("tec", { rol: "TECNICO", sucursal_id: "suc-1" })]],
  ])("409 si el taller queda sin administrador: %s", async (_caso, otros) => {
    const mem = montarSupabaseEnMemoria({ users: [usuario("ana"), ...otros] })
    const res = await cambiar("ana", "TECNICO")
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/único administrador/)
    expect(mem.filas("users")[0].rol).toBe("ADMIN")
  })

  it("con otro administrador, cambia", async () => {
    const mem = montarSupabaseEnMemoria({ users: [usuario("ana"), usuario("beto")] })
    expect((await cambiar("ana", "TECNICO")).status).toBe(200)
    expect(mem.filas("users")[0].rol).toBe("TECNICO")
  })

  it("nombrar administrador no se frena", async () => {
    montarSupabaseEnMemoria({ users: [usuario("tec", { rol: "TECNICO", sucursal_id: "suc-1" })] })
    expect((await cambiar("tec", "ADMIN")).status).toBe(200)
  })
})
