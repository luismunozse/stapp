/**
 * Arreglos chicos de la auditoría 2026-12-09 (auth y rutas públicas):
 * recuperar contraseña, carrito abandonado, adjuntos de soporte, avatar,
 * bootstrap de 2FA, secreto de cron, búsqueda de leads y firma pública.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createGetRequest, createPostRequest, parseResponse } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

const { persistentRateLimit, sendPasswordResetEmail, uploadAvatar, logSuperadminAudit } = vi.hoisted(() => ({
  persistentRateLimit: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  uploadAvatar: vi.fn(),
  logSuperadminAudit: vi.fn(),
}))
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  persistentRateLimit,
}))
vi.mock("@/lib/email", () => ({ sendPasswordResetEmail }))
vi.mock("@/lib/storage", () => ({ uploadAvatar, deleteAvatar: vi.fn() }))
vi.mock("@/lib/superadmin-audit", () => ({
  logSuperadminAudit,
  extractRequestInfo: () => ({ ipAddress: "1.2.3.4", userAgent: "test" }),
}))
vi.mock("@/lib/totp", () => ({
  generateTOTPSecret: () => ({ secret: "SECRETO", uri: "otpauth://totp/x" }),
  encryptSecret: () => "cifrado",
  generateBackupCodes: () => ["AAAA1111"],
  hashBackupCodes: async () => ["hash"],
}))
vi.mock("qrcode", () => ({ default: { toDataURL: async () => "data:image/png;base64,AAAA" } }))

import { POST as olvide } from "@/app/api/auth/forgot-password/route"
import { POST as abandono } from "@/app/api/public/catalogo/[slug]/abandono/route"
import { POST as subirAvatar } from "@/app/api/users/avatar/route"
import { POST as bootstrap2fa } from "@/app/api/bootstrap-2fa/route"
import { GET as listarLeads } from "@/app/api/leads/route"
import { POST as aprobarCotizacionDeOrden } from "@/app/api/public/ordenes/[token]/approve-cotizacion/route"
import { requireCronAuth } from "@/lib/cron-auth"
import { decodificarAdjuntoImagen, MAX_ADJUNTO_BYTES } from "@/lib/adjunto-imagen"

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)])
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')

beforeEach(() => {
  vi.clearAllMocks()
  persistentRateLimit.mockResolvedValue({ success: true, limit: 3, remaining: 2, reset: Date.now() + 1000 })
})

describe("POST /api/auth/forgot-password", () => {
  const usuario = { id: "u1", email: "ana@taller.test", nombre: "Ana", organizations: { slug: "taller" } }

  it("normaliza el email (trim + minúsculas) para buscar y para el tope", async () => {
    const users = createChainMock(usuario)
    mockSupabaseFrom({ users })
    const { status } = await parseResponse(await olvide(createPostRequest({ email: "  Ana@Taller.TEST " })))
    expect(status).toBe(200)
    expect(users.eq).toHaveBeenCalledWith("email", "ana@taller.test")
    expect(persistentRateLimit).toHaveBeenCalledWith("email:ana@taller.test", "auth:forgot-password", 3, 3600)
    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(1)
  })

  it("pasado el tope por casilla responde igual pero no pisa el token ni manda el mail", async () => {
    const users = createChainMock(usuario)
    mockSupabaseFrom({ users })
    persistentRateLimit.mockResolvedValue({ success: false, limit: 3, remaining: 0, reset: Date.now() + 1000 })
    const { status, body } = await parseResponse(await olvide(createPostRequest({ email: "ana@taller.test" })))
    expect(status).toBe(200)
    expect(body.message).toMatch(/Si el email existe/)
    expect(users.update).not.toHaveBeenCalled()
    expect(sendPasswordResetEmail).not.toHaveBeenCalled()
  })
})

describe("POST /api/public/catalogo/[slug]/abandono", () => {
  const ctx = { params: Promise.resolve({ slug: "demo" }) }
  const body = {
    cliente: { nombre: "Atacante", telefono: "3515550000" },
    items: [{ itemId: "i1", nombre: "Funda", cantidad: 1, precioUnitario: 10 }],
    total: 10,
    consent: true,
  }
  const pedir = (headers: Record<string, string>) =>
    new Request("http://localhost/api/public/catalogo/demo/abandono", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    })

  it("nunca busca el carrito por el teléfono del body: la clave es el visitante", async () => {
    const carritos = createChainMock(null)
    mockSupabaseFrom({ catalogo_config: createChainMock({ organization_id: "org-1", activo: true }), catalogo_carritos_abandonados: carritos })
    const { status } = await parseResponse(await abandono(pedir({ "x-forwarded-for": "9.9.9.9", "user-agent": "UA" }), ctx))
    expect(status).toBe(200)
    const columnas = carritos.eq.mock.calls.map((c) => c[0])
    expect(columnas).toContain("visitor_hash")
    expect(columnas).not.toContain("cliente_telefono")
    expect(carritos.insert).toHaveBeenCalled()
    expect(carritos.update).not.toHaveBeenCalled()
  })

  it("sin IP no hay visitante que identificar: inserta y no actualiza nada", async () => {
    const carritos = createChainMock({ id: "carrito-de-otro" })
    mockSupabaseFrom({ catalogo_config: createChainMock({ organization_id: "org-1", activo: true }), catalogo_carritos_abandonados: carritos })
    await abandono(pedir({}), ctx)
    expect(carritos.update).not.toHaveBeenCalled()
    expect(carritos.insert).toHaveBeenCalled()
  })

  it("el mismo visitante actualiza SU carrito", async () => {
    const carritos = createChainMock({ id: "mio" })
    mockSupabaseFrom({ catalogo_config: createChainMock({ organization_id: "org-1", activo: true }), catalogo_carritos_abandonados: carritos })
    await abandono(pedir({ "x-forwarded-for": "9.9.9.9", "user-agent": "UA" }), ctx)
    expect(carritos.update).toHaveBeenCalled()
    expect(carritos.eq).toHaveBeenCalledWith("id", "mio")
    expect(carritos.insert).not.toHaveBeenCalled()
  })
})

describe("adjuntos de imagen en base64 (soporte)", () => {
  it("acepta PNG por sus bytes, venga como data URL o como base64 pelado", () => {
    const comoDataUrl = decodificarAdjuntoImagen(`data:image/png;base64,${PNG.toString("base64")}`)
    expect(comoDataUrl).toMatchObject({ mime: "image/png", ext: "png" })
    expect(decodificarAdjuntoImagen(PNG.toString("base64"))).toMatchObject({ mime: "image/png" })
  })

  it("el tipo declarado no cuenta: un PNG rotulado como SVG se guarda como PNG", () => {
    expect(decodificarAdjuntoImagen(`data:image/svg+xml;base64,${PNG.toString("base64")}`)).toMatchObject({ mime: "image/png" })
  })

  it.each([
    ["SVG con script rotulado image/png", `data:image/png;base64,${SVG.toString("base64")}`],
    ["SVG rotulado como SVG", `data:image/svg+xml;base64,${SVG.toString("base64")}`],
    ["HTML", `data:text/html;base64,${Buffer.from("<html><script>1</script></html>").toString("base64")}`],
    ["vacío", "data:image/png;base64,"],
  ])("rechaza %s", (_caso, data) => {
    expect(decodificarAdjuntoImagen(data)).toHaveProperty("error")
  })

  it("rechaza más de 5 MB", () => {
    const grande = Buffer.concat([PNG, Buffer.alloc(MAX_ADJUNTO_BYTES)])
    expect(decodificarAdjuntoImagen(grande.toString("base64"))).toEqual({ error: "Cada imagen puede pesar hasta 5 MB" })
  })

  it("las dos rutas de soporte validan con decodificarAdjuntoImagen y no usan el mime del cliente", () => {
    for (const ruta of ["app/api/soporte/route.ts", "app/api/soporte/[id]/mensajes/route.ts"]) {
      const fuente = readFileSync(path.join(process.cwd(), ruta), "utf8")
      expect(fuente).toContain("decodificarAdjuntoImagen(")
      expect(fuente).not.toContain("contentType: img.mime")
      expect(fuente).not.toContain("dataUrlToBuffer")
    }
  })
})

describe("POST /api/users/avatar", () => {
  const subir = (bytes: Buffer, type: string) => {
    const form = new FormData()
    form.append("file", new File([new Uint8Array(bytes)], "avatar.png", { type }))
    return subirAvatar(new Request("http://localhost/api/users/avatar", { method: "POST", body: form }))
  }

  beforeEach(() => {
    mockAuthSuccess()
    mockSupabaseFrom({ users: createChainMock(null) })
    uploadAvatar.mockResolvedValue({ url: "https://cdn/avatar.png" })
  })

  it("un SVG que dice ser image/png se rechaza", async () => {
    const { status } = await parseResponse(await subir(SVG, "image/png"))
    expect(status).toBe(400)
    expect(uploadAvatar).not.toHaveBeenCalled()
  })

  it("se guarda con el tipo real, no con el declarado", async () => {
    const { status } = await parseResponse(await subir(PNG, "image/webp"))
    expect(status).toBe(200)
    expect(uploadAvatar).toHaveBeenCalledWith("org-1", "user-1", expect.anything(), "image/png")
  })
})

describe("POST /api/bootstrap-2fa", () => {
  const SUPER = "root@stapp.com.ar"
  beforeEach(() => {
    vi.stubEnv("ADMIN_2FA_BOOTSTRAP_TOKEN", "token-de-bootstrap")
    vi.stubEnv("SUPERADMIN_EMAILS", SUPER)
  })

  it("sin la variable de entorno no existe", async () => {
    vi.stubEnv("ADMIN_2FA_BOOTSTRAP_TOKEN", "")
    expect((await bootstrap2fa(createPostRequest({ email: SUPER, token: "x" }))).status).toBe(404)
  })

  it("token incorrecto → 401 sin tocar la base", async () => {
    const res = await bootstrap2fa(createPostRequest({ email: SUPER, token: "token-de-bootstraP" }))
    expect(res.status).toBe(401)
    expect(supabaseAdmin.from).not.toHaveBeenCalled()
  })

  it("si la cuenta ya tiene 2FA se niega (no reemplaza el segundo factor) y lo audita", async () => {
    const users = createChainMock({ id: "u-root", email: SUPER, totp_enabled: true })
    mockSupabaseFrom({ users })
    const res = await bootstrap2fa(createPostRequest({ email: SUPER, token: "token-de-bootstrap" }))
    expect(res.status).toBe(409)
    expect(users.update).not.toHaveBeenCalled()
    expect(logSuperadminAudit).toHaveBeenCalledWith(
      expect.objectContaining({ entityId: "u-root", metadata: expect.objectContaining({ resultado: "rechazado" }) })
    )
  })

  it("cuenta sin 2FA: lo activa y lo audita", async () => {
    const users = createChainMock({ id: "u-root", email: SUPER, totp_enabled: false })
    mockSupabaseFrom({ users })
    const res = await bootstrap2fa(createPostRequest({ email: SUPER, token: "token-de-bootstrap" }))
    expect(res.status).toBe(200)
    expect(users.update).toHaveBeenCalledWith(expect.objectContaining({ totp_enabled: true }))
    expect(logSuperadminAudit).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ resultado: "activado" }) })
    )
  })
})

describe("requireCronAuth", () => {
  const con = (authorization?: string) =>
    requireCronAuth(new Request("http://localhost/api/cron/x", { headers: authorization ? { authorization } : {} }))

  beforeEach(() => vi.stubEnv("CRON_SECRET", "secreto-del-cron"))

  it("acepta solo el secreto exacto", () => {
    expect(con("Bearer secreto-del-cron")).toBeNull()
    expect(con("Bearer secreto-del-croN")?.status).toBe(401)
    expect(con("Bearer secreto-del-cron-y-mas")?.status).toBe(401)
    expect(con("Bearer ")?.status).toBe(401)
    expect(con()?.status).toBe(401)
  })

  it("sin CRON_SECRET falla cerrado", () => {
    vi.stubEnv("CRON_SECRET", "")
    expect(con("Bearer ")?.status).toBe(500)
  })
})

describe("GET /api/leads", () => {
  beforeEach(() => mockAuthSuccess())

  it("escapa `search` antes de armar el .or() y le pone tope a `limit`", async () => {
    const leads = createChainMock([], null, 0)
    mockSupabaseFrom({ leads })
    const url = "http://localhost/api/leads?limit=999999&offset=-5&search=" + encodeURIComponent("x,organization_id.neq.(1)")
    const { status } = await parseResponse(await listarLeads(createGetRequest(url)))
    expect(status).toBe(200)
    expect(leads.range).toHaveBeenCalledWith(0, 199)
    const filtro = leads.or.mock.calls[0][0] as string
    expect(filtro.split(",")).toHaveLength(4)
    expect(filtro).not.toMatch(/[()]/)
    expect(filtro).not.toContain("organization_id.neq")
  })
})

describe("rutas públicas de cotización", () => {
  it("la firma en base64 tiene tope", async () => {
    const res = await aprobarCotizacionDeOrden(
      createPostRequest({ cotizacionId: "c1", firmaAprobacion: "A".repeat(1_500_000), firmaMime: "image/png" }),
      { params: Promise.resolve({ token: "t".repeat(32) }) }
    )
    const { status, body } = await parseResponse(res)
    expect(status).toBe(400)
    expect(body.error).toMatch(/demasiado grande/)
  })

  it("el PDF público no se puede cachear en CDN ni proxies", () => {
    const fuente = readFileSync(path.join(process.cwd(), "app/api/public/cotizaciones/[token]/pdf/route.ts"), "utf8")
    expect(fuente).toContain('"Cache-Control": "private, no-store"')
    expect(fuente).not.toContain("public, max-age")
  })
})
