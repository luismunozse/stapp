/**
 * Auditoría 2026-12-09, hallazgo 2.21: el logout no daba de baja el push del
 * dispositivo, y quien lo usara después recibía los avisos del anterior.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import fs from "node:fs"
import path from "node:path"
import { darDeBajaPushDelDispositivo, recordarPushToken } from "@/lib/push/baja-dispositivo"

let fetchMock: ReturnType<typeof vi.fn>

function conSuscripcionWeb(subscription: { endpoint: string; unsubscribe: () => Promise<boolean> } | null) {
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: async () => ({ pushManager: { getSubscription: async () => subscription } }),
    },
  })
}

beforeEach(() => {
  localStorage.clear()
  fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }))
  vi.stubGlobal("fetch", fetchMock)
  conSuscripcionWeb(null)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  // @ts-expect-error se saca el doble de prueba
  delete navigator.serviceWorker
})

describe("darDeBajaPushDelDispositivo", () => {
  it("app nativa: da de baja en el servidor el token que guardó el registro", async () => {
    recordarPushToken("fcm-token-1")

    await darDeBajaPushDelDispositivo()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("/api/push-token")
    expect(init.method).toBe("DELETE")
    expect(JSON.parse(init.body)).toEqual({ token: "fcm-token-1" })
    expect(localStorage.getItem("stapp-push-token")).toBeNull()
  })

  it("sin token ni suscripción no llama a nada", async () => {
    await darDeBajaPushDelDispositivo()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("web: desactiva la suscripción en el servidor y la cancela en el navegador", async () => {
    const unsubscribe = vi.fn().mockResolvedValue(true)
    conSuscripcionWeb({ endpoint: "https://push.example/abc", unsubscribe })

    await darDeBajaPushDelDispositivo()

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("/api/push/web-subscribe")
    expect(init.method).toBe("DELETE")
    expect(JSON.parse(init.body)).toEqual({ endpoint: "https://push.example/abc" })
    expect(unsubscribe).toHaveBeenCalled()
  })

  it("web sin red: no lanza y cancela igual la suscripción del navegador", async () => {
    const unsubscribe = vi.fn().mockResolvedValue(true)
    conSuscripcionWeb({ endpoint: "https://push.example/abc", unsubscribe })
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))

    await expect(darDeBajaPushDelDispositivo()).resolves.toBeUndefined()

    expect(unsubscribe).toHaveBeenCalled()
  })

  it("nativa sin red: no lanza (el alta del próximo usuario reasigna el token en el servidor)", async () => {
    recordarPushToken("fcm-token-1")
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))

    await expect(darDeBajaPushDelDispositivo()).resolves.toBeUndefined()
  })

  it("no cuelga el logout si el servidor no responde", async () => {
    vi.useFakeTimers()
    recordarPushToken("fcm-token-1")
    fetchMock.mockImplementation(() => new Promise(() => {}))

    let termino = false
    const baja = darDeBajaPushDelDispositivo().then(() => {
      termino = true
    })
    await vi.advanceTimersByTimeAsync(3000)
    expect(termino).toBe(false)
    await vi.advanceTimersByTimeAsync(2000)
    await baja

    expect(termino).toBe(true)
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true)
  })
})

describe("los logout dan de baja el push antes de cerrar la sesión", () => {
  // La baja necesita la sesión: si va después de signOut, las rutas responden 401.
  const ARCHIVOS = [
    "components/layout/navbar.tsx",
    "components/subscription/subscription-required-view.tsx",
    "components/perfil/cerrar-sesion-tras-baja.ts",
  ]

  it.each(ARCHIVOS)("%s", (archivo) => {
    const fuente = fs.readFileSync(path.join(process.cwd(), archivo), "utf8")
    const baja = fuente.indexOf("await darDeBajaPushDelDispositivo()")
    const cierre = fuente.indexOf("await signOut(")
    expect(baja).toBeGreaterThan(-1)
    expect(cierre).toBeGreaterThan(-1)
    expect(baja).toBeLessThan(cierre)
  })

  it("el registro nativo guarda el token para poder darlo de baja", () => {
    const fuente = fs.readFileSync(path.join(process.cwd(), "hooks/use-push-notifications.ts"), "utf8")
    expect(fuente).toContain("recordarPushToken(token.value)")
  })
})
