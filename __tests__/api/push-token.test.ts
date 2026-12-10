// @vitest-environment node
/**
 * Auditoría 2026-12-09, hallazgo 2.21: el token push es del dispositivo. Al
 * registrarlo un usuario, deja de ser del anterior (que quizá no pudo darlo de
 * baja al salir: sin red, sesión vencida, app cerrada).
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, mockAuthError, mockSupabaseFrom, createChainMock } from "./helpers"
import { POST, DELETE } from "@/app/api/push-token/route"

function pedido(method: "POST" | "DELETE", body: unknown) {
  return new Request("http://localhost/api/push-token", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

describe("/api/push-token", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, "error").mockImplementation(() => {})
    mockAuthSuccess({ role: "TECNICO", userId: "user-beto" })
  })

  it("POST registra el token para quien llama", async () => {
    const tokens = createChainMock(null)
    mockSupabaseFrom({ push_tokens: tokens })

    const res = await POST(pedido("POST", { token: "fcm-1", platform: "android" }))

    expect(res.status).toBe(200)
    expect(tokens.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: "user-beto", token: "fcm-1", active: true }),
      { onConflict: "user_id,token" }
    )
  })

  it("POST desactiva ese mismo token en las filas de los demás usuarios", async () => {
    const tokens = createChainMock(null)
    mockSupabaseFrom({ push_tokens: tokens })

    await POST(pedido("POST", { token: "fcm-1", platform: "android" }))

    expect(tokens.update).toHaveBeenCalledWith(expect.objectContaining({ active: false }))
    expect(tokens.eq).toHaveBeenCalledWith("token", "fcm-1")
    expect(tokens.neq).toHaveBeenCalledWith("user_id", "user-beto")
  })

  it("POST sin token no toca la base", async () => {
    const tokens = createChainMock(null)
    mockSupabaseFrom({ push_tokens: tokens })

    const res = await POST(pedido("POST", {}))

    expect(res.status).toBe(400)
    expect(tokens.upsert).not.toHaveBeenCalled()
    expect(tokens.update).not.toHaveBeenCalled()
  })

  it("DELETE desactiva solo el token de quien llama", async () => {
    const tokens = createChainMock(null)
    mockSupabaseFrom({ push_tokens: tokens })

    const res = await DELETE(pedido("DELETE", { token: "fcm-1" }))

    expect(res.status).toBe(200)
    expect(tokens.update).toHaveBeenCalledWith({ active: false })
    expect(tokens.eq).toHaveBeenCalledWith("user_id", "user-beto")
    expect(tokens.eq).toHaveBeenCalledWith("token", "fcm-1")
  })

  it("sin sesión responde 401", async () => {
    mockAuthError()
    const tokens = createChainMock(null)
    mockSupabaseFrom({ push_tokens: tokens })

    const res = await DELETE(pedido("DELETE", { token: "fcm-1" }))

    expect(res.status).toBe(401)
    expect(tokens.update).not.toHaveBeenCalled()
  })
})
