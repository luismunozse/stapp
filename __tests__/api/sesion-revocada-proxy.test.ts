/**
 * Una sesión marcada con `error` (refresh token revocado o vencido) no
 * autentica nada: 401 en la API, /login en páginas, y se borra la cookie.
 * Las rutas públicas pasan: /login tiene que mostrarse y /api/auth/* tiene que
 * seguir andando para que el cliente pueda cerrar la sesión (sin loops).
 *
 * Además: la clave del rate limit de las rutas sin sesión no lleva el
 * subdominio, y el matcher nunca saltea /api/.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextRequest } from "next/server"

const { getToken, getTenantStatusBySlug, rateLimit } = vi.hoisted(() => ({
  getToken: vi.fn(),
  getTenantStatusBySlug: vi.fn(),
  rateLimit: vi.fn(),
}))

vi.mock("next-auth/jwt", () => ({ getToken }))
vi.mock("@/lib/org-slug-edge", () => ({ getOrgSlugById: vi.fn() }))
vi.mock("@/lib/user-status-edge", () => ({
  getUserDeletedStatus: vi.fn().mockResolvedValue({ kind: "ok", deleted: false, bloqueado: false, esSuperadmin: true }),
}))
vi.mock("@/lib/suscripcion-edge", () => ({
  escrituraPermitidaSinSuscripcion: vi.fn().mockReturnValue(false),
  getSuscripcionBloqueada: vi.fn().mockResolvedValue({ kind: "ok", bloqueada: false }),
}))
vi.mock("@/lib/rate-limit", () => ({
  rateLimit,
  getApiRateLimit: vi.fn().mockReturnValue({ max: 100, windowMs: 60000 }),
  isExemptFromRateLimit: vi.fn().mockReturnValue(false),
  extractPublicToken: vi.fn().mockReturnValue(null),
  extractPublicCatalogoSlug: vi.fn().mockReturnValue(null),
}))
vi.mock("@/lib/tenant-status-edge", () => ({ getTenantStatusBySlug }))

import { proxy, config } from "@/proxy"
import { sessionCookieName } from "@/lib/session-cookie"

const SUPER = "root@stapp.com.ar"
const peticion = (host: string, path: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
  new NextRequest(`https://${host}${path}`, {
    method: init.method ?? "GET",
    headers: { host, cookie: `${sessionCookieName()}=jwt`, "x-forwarded-for": "1.2.3.4", ...init.headers },
  })
const tenant = (path: string) => peticion("taller.stapp.com.ar", path)
const apex = (path: string) => peticion("stapp.com.ar", path)
const admin = (path: string) => peticion("admin.stapp.com.ar", path)

const borraCookie = (r: Response) => (r.headers.get("set-cookie") ?? "").includes(`${sessionCookieName()}=;`)
const REVOCADA = { id: "u1", organizationId: "org-1", role: "ADMIN", error: "RefreshTokenExpired" }
const VIGENTE = { id: "u1", organizationId: "org-1", role: "ADMIN" }

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv("SUPERADMIN_EMAILS", SUPER)
  rateLimit.mockResolvedValue({ success: true, remaining: 99, reset: 0, limit: 100 })
  getTenantStatusBySlug.mockResolvedValue({ kind: "ok", status: { id: "org-1", activo: true } })
  getToken.mockResolvedValue(REVOCADA)
})

describe("proxy: sesión revocada en el subdominio del taller", () => {
  it("página protegida → /login?expired=true y borra la cookie", async () => {
    const r = await proxy(tenant("/dashboard"))
    expect(r.status).toBe(307)
    const destino = new URL(r.headers.get("location") as string)
    expect(destino.pathname).toBe("/login")
    expect(destino.searchParams.get("expired")).toBe("true")
    expect(borraCookie(r)).toBe(true)
  })

  it("API protegida → 401 SESSION_EXPIRED, borra la cookie y no pasa headers de usuario", async () => {
    const r = await proxy(tenant("/api/ordenes"))
    expect(r.status).toBe(401)
    expect((await r.json()).code).toBe("SESSION_EXPIRED")
    expect(borraCookie(r)).toBe(true)
    expect(r.headers.get("x-middleware-request-x-user-id")).toBeNull()
  })

  it("la landing del subdominio no la manda al panel", async () => {
    const r = await proxy(tenant("/"))
    expect(new URL(r.headers.get("location") as string).pathname).toBe("/login")
  })

  it.each(["/login", "/login?expired=true", "/api/auth/session", "/api/auth/signout", "/api/auth/csrf"])(
    "%s pasa sin redirigir: el cliente tiene que poder cerrar la sesión",
    async (path) => {
      const r = await proxy(tenant(path))
      expect(r.status).toBe(200)
      expect(r.headers.get("location")).toBeNull()
    }
  )

  it("una sesión vigente sigue entrando", async () => {
    getToken.mockResolvedValue(VIGENTE)
    const r = await proxy(tenant("/dashboard"))
    expect(r.headers.get("location")).toBeNull()
    expect(r.headers.get("x-middleware-request-x-user-id")).toBe("u1")
    expect(borraCookie(r)).toBe(false)
  })
})

describe("proxy: sesión revocada en el apex y en admin.*", () => {
  it("API del apex → 401 y borra la cookie", async () => {
    const r = await proxy(apex("/api/ordenes"))
    expect(r.status).toBe(401)
    expect(borraCookie(r)).toBe(true)
  })

  it("/api/auth del apex pasa", async () => {
    const r = await proxy(apex("/api/auth/session"))
    expect(r.status).toBe(200)
  })

  it("panel superadmin → /superadmin-login, sin headers de superadmin", async () => {
    getToken.mockResolvedValue({ id: "u-root", email: SUPER, isSuperadmin: true, error: "RefreshTokenExpired" })
    const r = await proxy(admin("/superadmin/dashboard"))
    expect(new URL(r.headers.get("location") as string).pathname).toBe("/superadmin-login")
    expect(borraCookie(r)).toBe(true)
    expect(r.headers.get("x-middleware-request-x-superadmin-email")).toBeNull()
  })

  it("API de superadmin → 401", async () => {
    getToken.mockResolvedValue({ id: "u-root", email: SUPER, isSuperadmin: true, error: "RefreshTokenExpired" })
    const r = await proxy(admin("/api/superadmin/organizations"))
    expect(r.status).toBe(401)
    expect(r.headers.get("x-middleware-request-x-superadmin-email")).toBeNull()
  })

  it("/superadmin-login pasa", async () => {
    getToken.mockResolvedValue({ id: "u-root", email: SUPER, isSuperadmin: true, error: "RefreshTokenExpired" })
    const r = await proxy(admin("/superadmin-login"))
    expect(r.headers.get("location")).toBeNull()
  })
})

describe("proxy: clave del rate limit en rutas sin sesión", () => {
  const claves = () => rateLimit.mock.calls.map((c) => c[0] as string)

  it.each(["/api/auth/forgot-password", "/api/auth/register", "/api/public/catalogo/demo/abandono"])(
    "%s cuenta por IP, sin el subdominio: repartir entre subdominios no multiplica el cupo",
    async (path) => {
      getToken.mockResolvedValue(null)
      await proxy(peticion("taller-a.stapp.com.ar", path, { method: "POST" }))
      await proxy(peticion("taller-b.stapp.com.ar", path, { method: "POST" }))
      const [a, b] = claves()
      expect(a).toBe(b)
      expect(a).toContain("1.2.3.4")
      expect(a).not.toContain("taller-a")
    }
  )

  it("las rutas con sesión siguen llevando la organización", async () => {
    getToken.mockResolvedValue(VIGENTE)
    await proxy(peticion("taller-a.stapp.com.ar", "/api/ordenes/1"))
    expect(claves()[0]).toContain("org:taller-a")
  })
})

describe("matcher del proxy: /api nunca se saltea", () => {
  const pasaPorProxy = (pathname: string) =>
    config.matcher.some((m: string) => new RegExp(`^${m}$`).test(pathname))

  it.each([
    "/api/superadmin/organizations/x.png",
    "/api/ordenes/123/foto.jpg",
    "/api/logo/taller.svg",
    "/api/public/catalogo/demo/a.webp",
    "/api/x.ico",
    "/api/x.avif",
  ])("%s pasa por el proxy aunque termine en extensión de imagen", (p) => {
    expect(pasaPorProxy(p)).toBe(true)
  })

  it.each(["/fondo-login.avif", "/icons/icon-192.png", "/hero.png", "/favicon.svg", "/apiary.png", "/_next/static/a.js"])(
    "%s (estático fuera de /api) sigue sin pasar",
    (p) => expect(pasaPorProxy(p)).toBe(false)
  )
})
