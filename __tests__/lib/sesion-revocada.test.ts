// @vitest-environment node
/**
 * `auth()` (lib/auth.ts) pasa la sesión por sinSesionRevocada: una sesión con
 * `error` cuenta como que no hay sesión, y la cookie se borra cuando se puede.
 * requireSuperadmin() exige esa sesión real además de los headers del proxy.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { cookies, headers } from "next/headers"
import { auth } from "@/lib/auth"
import { sinSesionRevocada } from "@/lib/sesion-revocada"
import { sesionRevocada } from "@/lib/auth-tokens"
import { sessionCookieName } from "@/lib/session-cookie"
import { requireSuperadmin } from "@/lib/superadmin-auth"

const set = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(cookies).mockResolvedValue({ get: vi.fn(), set } as never)
})

describe("sinSesionRevocada", () => {
  it("una sesión sana pasa tal cual y no toca cookies", async () => {
    const session: { user: { id: string }; expires: string; error?: string } = { user: { id: "u1" }, expires: "x" }
    expect(await sinSesionRevocada(session)).toBe(session)
    expect(await sinSesionRevocada(null)).toBeNull()
    expect(set).not.toHaveBeenCalled()
  })

  it("una sesión con error es null y borra la cookie de sesión", async () => {
    const session = { user: { id: "u1" }, expires: "x", error: "RefreshTokenExpired" }
    expect(await sinSesionRevocada(session)).toBeNull()
    expect(set).toHaveBeenCalledWith(sessionCookieName(), "", expect.objectContaining({ maxAge: 0, path: "/" }))
  })

  it("si no se pueden escribir cookies (render de una página) igual devuelve null", async () => {
    vi.mocked(cookies).mockResolvedValue({
      get: vi.fn(),
      set: vi.fn(() => {
        throw new Error("Cookies can only be modified in a Server Action or Route Handler")
      }),
    } as never)
    expect(await sinSesionRevocada({ error: "RefreshTokenExpired" })).toBeNull()
  })

  it("sesionRevocada distingue con y sin error", () => {
    expect(sesionRevocada({ error: "RefreshTokenExpired" })).toBe(true)
    expect(sesionRevocada({})).toBe(false)
    expect(sesionRevocada(null)).toBe(false)
  })
})

describe("requireSuperadmin: headers del proxy + sesión real", () => {
  const SUPER = "root@stapp.com.ar"

  function conHeaders(valores: Record<string, string>) {
    vi.mocked(headers).mockResolvedValue({ get: (k: string) => valores[k] ?? null } as never)
  }
  const delProxy = { "x-superadmin-panel": "true", "x-superadmin-email": SUPER, "x-user-id": "u-root" }
  const sesion = (user: Record<string, unknown>) =>
    vi.mocked(auth).mockResolvedValue({ user, expires: "x" } as never)

  beforeEach(() => {
    vi.stubEnv("SUPERADMIN_EMAILS", SUPER)
    vi.stubEnv("SUPERADMIN_IP_WHITELIST", "*")
    conHeaders(delProxy)
  })

  it("headers correctos y sesión de ese superadmin → entra", async () => {
    sesion({ id: "u-root", email: SUPER, isSuperadmin: true })
    const r = await requireSuperadmin()
    expect(r.error).toBeNull()
    expect(r.email).toBe(SUPER)
  })

  it("headers correctos SIN sesión (request que no pasó por el proxy) → 403", async () => {
    vi.mocked(auth).mockResolvedValue(null as never)
    const r = await requireSuperadmin()
    expect(r.error?.status).toBe(403)
    expect(r.email).toBeNull()
  })

  it.each([
    ["sesión de un usuario de taller", { id: "u1", email: "dueño@taller.test", isSuperadmin: false }],
    ["email de la lista con la fila sin marcar", { id: "u-root", email: SUPER, isSuperadmin: false }],
    ["otro email que el del header", { id: "u2", email: "otro@stapp.com.ar", isSuperadmin: true }],
    ["sesión de impersonación", { id: "u-root", email: SUPER, isSuperadmin: true, isImpersonating: true }],
  ])("%s → 403", async (_caso, user) => {
    sesion(user)
    const r = await requireSuperadmin()
    expect(r.error?.status).toBe(403)
  })

  it("sin los headers del proxy no alcanza con la sesión", async () => {
    conHeaders({})
    sesion({ id: "u-root", email: SUPER, isSuperadmin: true })
    expect((await requireSuperadmin()).error?.status).toBe(403)
  })
})
