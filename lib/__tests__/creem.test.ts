import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { cancelCreemSubscription, fechaDeAltaEnCreem } from "@/lib/creem"

const fetchMock = vi.fn()

describe("cancelCreemSubscription", () => {
  beforeEach(() => {
    vi.stubEnv("CREEM_API_KEY", "creem_test_key")
    vi.stubGlobal("fetch", fetchMock)
    fetchMock.mockReset()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it("cancela al final del período (mode scheduled)", async () => {
    fetchMock.mockResolvedValue({ ok: true })

    await cancelCreemSubscription("sub_123")

    expect(fetchMock).toHaveBeenCalledWith(
      "https://test-api.creem.io/v1/subscriptions/sub_123/cancel",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "x-api-key": "creem_test_key" }),
        body: JSON.stringify({ mode: "scheduled", onExecute: "cancel" }),
      })
    )
  })

  it("es idempotente: si Creem rechaza pero la suscripción ya está cancelada, no lanza", async () => {
    // Reintento tras fallo parcial (Creem canceló pero nuestra base no se
    // actualizó): el segundo cancel devuelve 400 y no debe romper el flujo.
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 400, text: async () => "already canceled" })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: "sub_123", status: "scheduled_cancel" }),
      })

    await expect(cancelCreemSubscription("sub_123")).resolves.toBeUndefined()
    // La ruta documentada: GET /v1/subscriptions?subscription_id=
    expect(fetchMock.mock.calls[1][0]).toBe("https://test-api.creem.io/v1/subscriptions?subscription_id=sub_123")
  })

  it("mode immediate: en el momento, sin onExecute", async () => {
    fetchMock.mockResolvedValue({ ok: true })

    await cancelCreemSubscription("sub_123", "immediate")

    expect(fetchMock.mock.calls[0][1].body).toBe(JSON.stringify({ mode: "immediate" }))
  })

  it("lanza si Creem rechaza y la suscripción sigue activa", async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 500, text: async () => "boom" })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: "sub_123", status: "active" }),
      })

    await expect(cancelCreemSubscription("sub_123")).rejects.toThrow(/Creem cancel error/)
  })
  it("404 cuenta como cancelada: la key real no conoce los ids del sandbox", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    fetchMock.mockResolvedValue({ ok: false, status: 404, text: async () => "not found" })

    await expect(cancelCreemSubscription("sub_sandbox")).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([400, 401, 403, 429, 500])("un %i no se toma como cancelada", async (status) => {
    fetchMock.mockResolvedValue({ ok: false, status, text: async () => "boom" })

    await expect(cancelCreemSubscription("sub_123")).rejects.toThrow(/Creem cancel error/)
  })
})

describe("fechaDeAltaEnCreem", () => {
  beforeEach(() => {
    vi.stubEnv("CREEM_API_KEY", "creem_test_key")
    vi.stubGlobal("fetch", fetchMock)
    fetchMock.mockReset()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it("devuelve el alta", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ created_at: "2026-12-01T10:00:00.000Z" }) })
    await expect(fechaDeAltaEnCreem("sub_1")).resolves.toEqual(new Date("2026-12-01T10:00:00.000Z"))
  })

  it("null si Creem no la conoce", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 404 })
    await expect(fechaDeAltaEnCreem("sub_1")).resolves.toBeNull()
  })

  it.each([
    ["error de Creem", { ok: false, status: 500 }],
    ["respuesta sin fecha", { ok: true, status: 200, json: async () => ({}) }],
  ])("lanza con %s: no se asume nada", async (_caso, respuesta) => {
    fetchMock.mockResolvedValue(respuesta)
    await expect(fechaDeAltaEnCreem("sub_1")).rejects.toThrow()
  })
})
