// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { fetchInstances, getConnectionState, sendText } from "../providers/evolution"
import { sendTemplateMessage, sendTextMessage, verifyCredentials } from "../client"
import { TOPE_WHATSAPP_MS } from "../fetch-con-tope"

/**
 * Auditoría 2026-12-23: ninguna llamada a WhatsApp tenía tiempo máximo. Con el
 * servidor colgado, un cron entero se cortaba sin avisarle al resto.
 */
const CREDS = { baseUrl: "https://evo.test", apiKey: "k", instanceName: "i1" }

/** Un servidor que nunca contesta: solo termina si quien llama le puso un tope. */
const colgado = (_url: string, init?: RequestInit) =>
  init?.signal?.aborted ? Promise.reject(init.signal.reason) : new Promise<Response>(() => {})

describe("llamadas a WhatsApp con el servidor colgado", () => {
  let topes: number[]
  beforeEach(() => {
    topes = []
    vi.stubGlobal("fetch", colgado)
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      topes.push(ms)
      return AbortSignal.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError"))
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([
    ["Evolution: enviar", () => sendText(CREDS, "+5493515551234", "hola", "AR"), { success: false }],
    ["Evolution: estado", () => getConnectionState(CREDS), { state: "unknown" }],
    ["Evolution: instancias", () => fetchInstances(CREDS), { ok: false, instances: [] }],
    ["Meta: texto", () => sendTextMessage("p1", "t", "+5493515551234", "hola", "AR"), { success: false }],
    ["Meta: plantilla", () => sendTemplateMessage("p1", "t", "+5493515551234", "tpl", "es", undefined, "AR"), { success: false }],
    ["Meta: credenciales", () => verifyCredentials("p1", "t"), { valid: false }],
  ] as [string, () => Promise<unknown>, object][])("%s: corta y devuelve el error", async (_nombre, llamar, esperado) => {
    await expect(llamar()).resolves.toMatchObject({ ...esperado, error: expect.any(String) })
    expect(topes).toEqual([TOPE_WHATSAPP_MS])
  })

  it("el motivo se entiende", async () => {
    const r = await sendText(CREDS, "+5493515551234", "hola", "AR")
    expect(r.error).toBe("El servidor de WhatsApp no respondió a tiempo")
  })
})
