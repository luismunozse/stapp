/**
 * Con la sesión ya abierta:
 *  - cambiar la contraseña corta las demás sesiones (la propia sigue);
 *  - que un ADMIN le cambie la contraseña a un técnico o vendedor corta las de
 *    esa persona, y la contraseña nueva tiene al menos 8 caracteres;
 *  - la contraseña actual y el código 2FA cuentan intentos con el mismo
 *    bloqueo que el login, y el TOTP no se puede repetir (verifyUserTotpCode).
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createPostRequest, parseResponse } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

const { getToken, invalidarOtrasSesiones, invalidateRefreshToken, verifyUserTotpCode, compare } = vi.hoisted(() => ({
  getToken: vi.fn(),
  invalidarOtrasSesiones: vi.fn(),
  invalidateRefreshToken: vi.fn(),
  verifyUserTotpCode: vi.fn(),
  compare: vi.fn(),
}))

vi.mock("next-auth/jwt", () => ({ getToken }))
vi.mock("bcryptjs", () => ({ default: { compare, hash: vi.fn().mockResolvedValue("hash-nuevo") } }))
vi.mock("@/lib/auth-tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth-tokens")>()),
  invalidarOtrasSesiones,
  invalidateRefreshToken,
}))
vi.mock("@/lib/totp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/totp")>()),
  verifyUserTotpCode,
  generateBackupCodes: () => ["AAAA1111"],
  hashBackupCodes: async () => ["hash"],
}))

import { POST as cambiarPassword } from "@/app/api/users/change-password/route"
import { POST as desactivar2fa } from "@/app/api/auth/2fa/disable/route"
import { POST as regenerarCodigos } from "@/app/api/auth/2fa/backup-codes/route"
import { PUT as editarTecnico } from "@/app/api/tecnicos/[id]/route"
import { PUT as editarVendedor } from "@/app/api/vendedores/[id]/route"

const EN_UNA_HORA = new Date(Date.now() + 3600_000).toISOString()
const rpcs = () => vi.mocked(supabaseAdmin.rpc).mock.calls.map((c) => c[0])
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const put = (body: unknown) =>
  new Request("http://localhost/api/x", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthSuccess({ userId: "user-1", role: "ADMIN" })
  vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: null, error: null } as never)
  getToken.mockResolvedValue({ id: "user-1", refreshToken: "t".repeat(128) })
})

describe("POST /api/users/change-password", () => {
  const body = { currentPassword: "actual", newPassword: "nueva-clave-1", confirmPassword: "nueva-clave-1" }
  const usuario = (extra: Record<string, unknown> = {}) =>
    mockSupabaseFrom({ users: createChainMock({ email: "a@taller.test", password: "hash-viejo", locked_until: null, ...extra }) })

  it("corta las demás sesiones y conserva la que hizo el cambio", async () => {
    usuario()
    compare.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    const { status } = await parseResponse(await cambiarPassword(createPostRequest(body)))
    expect(status).toBe(200)
    expect(invalidarOtrasSesiones).toHaveBeenCalledWith("user-1", "t".repeat(128))
    expect(rpcs()).toContain("reset_failed_login")
  })

  it("contraseña actual incorrecta: suma un intento y no corta nada", async () => {
    usuario()
    compare.mockResolvedValue(false)
    const { status } = await parseResponse(await cambiarPassword(createPostRequest(body)))
    expect(status).toBe(400)
    expect(rpcs()).toEqual(["handle_failed_login"])
    expect(invalidarOtrasSesiones).not.toHaveBeenCalled()
  })

  it("cuenta bloqueada: 429 sin evaluar la contraseña", async () => {
    usuario({ locked_until: EN_UNA_HORA })
    const { status, body: respuesta } = await parseResponse(await cambiarPassword(createPostRequest(body)))
    expect(status).toBe(429)
    expect(respuesta.code).toBe("ACCOUNT_LOCKED")
    expect(compare).not.toHaveBeenCalled()
  })

  it("si la cookie es de otro usuario no se conserva ninguna sesión", async () => {
    usuario()
    getToken.mockResolvedValue({ id: "otro", refreshToken: "z".repeat(128) })
    compare.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    await cambiarPassword(createPostRequest(body))
    expect(invalidarOtrasSesiones).toHaveBeenCalledWith("user-1", null)
  })
})

describe("PUT /api/tecnicos/[id] y /api/vendedores/[id]: contraseña", () => {
  const fila = { id: "t-1", email: "t@taller.test", nombre: "T" }

  it.each([
    ["técnico", editarTecnico],
    ["vendedor", editarVendedor],
  ])("%s: una contraseña de menos de 8 caracteres se rechaza", async (_n, handler) => {
    const users = createChainMock(fila)
    mockSupabaseFrom({ users })
    const { status, body } = await parseResponse(await handler(put({ password: "1234567" }), ctx("t-1")))
    expect(status).toBe(400)
    expect(body.error).toMatch(/8 caracteres/)
    expect(users.update).not.toHaveBeenCalled()
    expect(invalidateRefreshToken).not.toHaveBeenCalled()
  })

  it.each([
    ["técnico", editarTecnico],
    ["vendedor", editarVendedor],
  ])("%s: contraseña nueva → se cortan sus sesiones", async (_n, handler) => {
    mockSupabaseFrom({ users: createChainMock(fila) })
    const { status } = await parseResponse(await handler(put({ password: "12345678" }), ctx("t-1")))
    expect(status).toBe(200)
    expect(invalidateRefreshToken).toHaveBeenCalledWith("t-1")
  })

  it.each([
    ["técnico", editarTecnico],
    ["vendedor", editarVendedor],
  ])("%s: editar otro dato no corta sesiones", async (_n, handler) => {
    mockSupabaseFrom({ users: createChainMock(fila) })
    const { status } = await parseResponse(await handler(put({ nombre: "Otro nombre" }), ctx("t-1")))
    expect(status).toBe(200)
    expect(invalidateRefreshToken).not.toHaveBeenCalled()
  })
})

describe("2FA con sesión: desactivar y regenerar códigos", () => {
  const usuario = (extra: Record<string, unknown> = {}) => {
    const users = createChainMock({
      email: "a@taller.test",
      totp_secret: "iv:tag:cifrado",
      totp_enabled: true,
      locked_until: null,
      ...extra,
    })
    mockSupabaseFrom({ users })
    return users
  }

  it.each([
    ["disable", desactivar2fa],
    ["backup-codes", regenerarCodigos],
  ])("%s: código incorrecto suma un intento y no cambia nada", async (_n, handler) => {
    const users = usuario()
    verifyUserTotpCode.mockResolvedValue({ valid: false })
    const { status } = await parseResponse(await handler(createPostRequest({ code: "000000" }) as never))
    expect(status).toBe(400)
    expect(verifyUserTotpCode).toHaveBeenCalledWith("user-1", "000000")
    expect(rpcs()).toEqual(["handle_failed_login"])
    expect(users.update).not.toHaveBeenCalled()
  })

  it.each([
    ["disable", desactivar2fa],
    ["backup-codes", regenerarCodigos],
  ])("%s: cuenta bloqueada → 429 sin verificar el código", async (_n, handler) => {
    usuario({ locked_until: EN_UNA_HORA })
    const { status } = await parseResponse(await handler(createPostRequest({ code: "123456" }) as never))
    expect(status).toBe(429)
    expect(verifyUserTotpCode).not.toHaveBeenCalled()
  })

  it.each([
    ["disable", desactivar2fa],
    ["backup-codes", regenerarCodigos],
  ])("%s: código correcto pasa por verifyUserTotpCode (anti-replay) y limpia el contador", async (_n, handler) => {
    const users = usuario()
    verifyUserTotpCode.mockResolvedValue({ valid: true })
    const { status } = await parseResponse(await handler(createPostRequest({ code: "123456" }) as never))
    expect(status).toBe(200)
    expect(rpcs()).toEqual(["reset_failed_login"])
    expect(users.update).toHaveBeenCalled()
  })
})
