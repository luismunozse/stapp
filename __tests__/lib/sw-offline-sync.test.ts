/**
 * Cola offline del lado del service worker (auditoría 2026-12-09, 2.19 y 2.20).
 *
 * public/sw.js no pasa por el bundler y repite a mano la lógica de
 * lib/offline/sync-manager.ts. Estos tests evalúan el archivo real contra un
 * ServiceWorkerGlobalScope falso y un IndexedDB falso, para que las dos copias
 * no se separen: mismas reglas de dueño, mismo candado, mismos reintentos.
 */
import { describe, it, expect, beforeEach, vi } from "vitest"
import fs from "node:fs"
import path from "node:path"
import { createFakeIndexedDB, type FakeIndexedDB } from "../helpers/fake-indexeddb"
import { ALL_STORES, STORES, MAX_RETRIES, SYNC_LEASE_MS } from "@/lib/offline/constants"
import { SW_OFFLINE_HEADER } from "@/lib/offline/sync-manager"

const SW_SOURCE = fs.readFileSync(path.join(process.cwd(), "public", "sw.js"), "utf8")
const ORIGIN = "https://taller.test"

const ANA = { id: "user-ana", organizationId: "org-1" }
const BETO = { id: "user-beto", organizationId: "org-1" }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

function item(overrides: Record<string, unknown> = {}) {
  return {
    storeName: STORES.ORDERS,
    url: "/api/ordenes",
    method: "POST",
    body: { dispositivo: "Moto G", idempotencyKey: "clave-1" },
    tempId: "temp_1",
    createdAt: "2026-12-09T10:00:00.000Z",
    retryCount: 0,
    lastError: null,
    status: "pending",
    idempotencyKey: "clave-1",
    userId: ANA.id,
    organizationId: ANA.organizationId,
    syncingAt: null,
    ...overrides,
  }
}

function loadServiceWorker(idb: FakeIndexedDB) {
  const listeners: Record<string, Array<(event: any) => void>> = {}
  const mensajes: any[] = []
  /** Usuario con sesión abierta, o null. */
  let sesion: { id: string; organizationId: string } | null = ANA
  let sesionSinRed = false
  /** Respuesta de la API para los ítems de la cola. */
  let api: (url: string, init: any) => Promise<Response> = async () => {
    throw new Error("api sin configurar")
  }
  const llamadasApi: Array<{ url: string; init: any }> = []

  const self = {
    addEventListener(type: string, handler: (event: any) => void) {
      ;(listeners[type] ||= []).push(handler)
    },
    skipWaiting() {},
    clients: {
      claim: async () => {},
      matchAll: async () => [{ postMessage: (m: any) => mensajes.push(m) }],
    },
    registration: { showNotification: async () => {} },
    location: { origin: ORIGIN },
  }

  const fetchFalso = async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : input.url
    if (url === "/api/auth/session") {
      if (sesionSinRed) throw new TypeError("Failed to fetch")
      return json(sesion ? { user: sesion } : {})
    }
    llamadasApi.push({ url, init })
    return api(url, init)
  }

  new Function("self", "caches", "location", "fetch", "indexedDB", SW_SOURCE)(
    self,
    { open: async () => ({}), keys: async () => [], delete: async () => true, match: async () => undefined },
    { origin: ORIGIN },
    fetchFalso,
    idb
  )

  return {
    mensajes,
    llamadasApi,
    setSesion(valor: typeof sesion) {
      sesion = valor
    },
    setSesionSinRed(valor: boolean) {
      sesionSinRed = valor
    },
    setApi(handler: typeof api) {
      api = handler
    },
    /** Dispara el Background Sync del store de órdenes. Rechaza si el SW pide reintento. */
    async sync(tag = "sync-orders") {
      const pendientes: Array<Promise<unknown>> = []
      for (const handler of listeners.sync ?? []) {
        handler({ tag, waitUntil: (p: Promise<unknown>) => pendientes.push(p) })
      }
      await Promise.all(pendientes)
    },
    async fetchDeApi(pathname: string, method: string) {
      const responded: Array<Promise<Response>> = []
      for (const handler of listeners.fetch ?? []) {
        handler({
          request: { url: `${ORIGIN}${pathname}`, method, mode: "cors" },
          respondWith: (value: Promise<Response>) => responded.push(value),
          waitUntil: () => {},
        })
      }
      return responded[0]
    },
  }
}

let idb: FakeIndexedDB
let sw: ReturnType<typeof loadServiceWorker>

beforeEach(() => {
  idb = createFakeIndexedDB(ALL_STORES)
  vi.spyOn(console, "log").mockImplementation(() => {})
  sw = loadServiceWorker(idb)
})

describe("sw.js: quién puede enviar qué", () => {
  it("envía lo de la sesión abierta, con la clave de idempotencia guardada", async () => {
    idb.seed(STORES.ORDERS, [item()])
    sw.setApi(async () => json({ id: "o1" }, 201))

    await sw.sync()

    expect(sw.llamadasApi).toHaveLength(1)
    expect(JSON.parse(sw.llamadasApi[0].init.body).idempotencyKey).toBe("clave-1")
    expect(idb.dump(STORES.ORDERS)).toHaveLength(0)
    expect(sw.mensajes.map((m) => m.type)).toContain("SYNC_ITEM_COMPLETE")
  })

  it("no envía con la sesión de otra persona lo que dejó la anterior", async () => {
    idb.seed(STORES.ORDERS, [item()])
    sw.setSesion(BETO)

    await sw.sync()

    expect(sw.llamadasApi).toHaveLength(0)
    expect(idb.dump(STORES.ORDERS)).toHaveLength(1)
  })

  it("no envía a otra organización lo del mismo usuario", async () => {
    idb.seed(STORES.ORDERS, [item()])
    sw.setSesion({ id: ANA.id, organizationId: "org-2" })

    await sw.sync()

    expect(sw.llamadasApi).toHaveLength(0)
  })

  it("sin sesión abierta no envía nada", async () => {
    idb.seed(STORES.ORDERS, [item()])
    sw.setSesion(null)

    await sw.sync()

    expect(sw.llamadasApi).toHaveLength(0)
    expect(idb.dump(STORES.ORDERS)[0].retryCount).toBe(0)
  })

  it("lo encolado sin dueño no sale solo", async () => {
    idb.seed(STORES.ORDERS, [item({ userId: undefined, organizationId: undefined })])

    await sw.sync()

    expect(sw.llamadasApi).toHaveLength(0)
  })
})

describe("sw.js: candado y reintentos", () => {
  it("no envía lo que una pestaña ya está enviando", async () => {
    idb.seed(STORES.ORDERS, [item({ status: "syncing", syncingAt: Date.now() })])

    await sw.sync()

    expect(sw.llamadasApi).toHaveLength(0)
  })

  it("retoma un ítem cuya marca venció", async () => {
    idb.seed(STORES.ORDERS, [item({ status: "syncing", syncingAt: Date.now() - SYNC_LEASE_MS - 1000 })])
    sw.setApi(async () => json({ id: "o1" }, 201))

    await sw.sync()

    expect(sw.llamadasApi).toHaveLength(1)
  })

  it("dos sync a la vez envían el ítem una sola vez", async () => {
    idb.seed(STORES.ORDERS, [item()])
    sw.setApi(async () => json({ id: "o1" }, 201))

    await Promise.all([sw.sync(), sw.sync()])

    expect(sw.llamadasApi).toHaveLength(1)
  })

  it("sin red no cuenta el intento y pide al navegador que reintente el sync", async () => {
    idb.seed(STORES.ORDERS, [item()])
    sw.setApi(async () => {
      throw new TypeError("Failed to fetch")
    })

    await expect(sw.sync()).rejects.toThrow("sin red")

    const [fila] = idb.dump(STORES.ORDERS)
    expect(fila.retryCount).toBe(0)
    expect(fila.status).toBe("pending")
  })

  it("si ni la sesión se puede consultar, no toca la cola y pide reintento", async () => {
    idb.seed(STORES.ORDERS, [item()])
    sw.setSesionSinRed(true)

    await expect(sw.sync()).rejects.toThrow("sin red")

    expect(sw.llamadasApi).toHaveLength(0)
    expect(idb.dump(STORES.ORDERS)[0].status).toBe("pending")
  })

  it("un 401 deja el ítem pendiente sin contar el intento", async () => {
    idb.seed(STORES.ORDERS, [item()])
    sw.setApi(async () => json({ error: "No autorizado" }, 401))

    await sw.sync()

    const [fila] = idb.dump(STORES.ORDERS)
    expect(fila.status).toBe("pending")
    expect(fila.retryCount).toBe(0)
  })

  it("un 5xx cuenta el intento; a los MAX_RETRIES deja de reintentar solo", async () => {
    idb.seed(STORES.ORDERS, [item()])
    sw.setApi(async () => json({ error: "Error al crear orden" }, 500))

    for (let i = 0; i < MAX_RETRIES + 2; i++) await sw.sync()

    expect(sw.llamadasApi).toHaveLength(MAX_RETRIES)
    const [fila] = idb.dump(STORES.ORDERS)
    expect(fila.status).toBe("failed")
    expect(fila.retryCount).toBe(MAX_RETRIES)
    expect(fila.lastError).toBe("Error al crear orden")
  })

  it("un 4xx es definitivo y guarda el mensaje del servidor", async () => {
    idb.seed(STORES.ORDERS, [item()])
    sw.setApi(async () => json({ error: "El cliente es requerido" }, 400))

    await sw.sync()

    const [fila] = idb.dump(STORES.ORDERS)
    expect(fila.status).toBe("failed")
    expect(fila.retryCount).toBe(MAX_RETRIES)
    expect(fila.lastError).toBe("El cliente es requerido")
  })

  it("un 409 queda en conflicto con el mensaje del servidor", async () => {
    idb.seed(STORES.ORDERS, [item()])
    sw.setApi(async () => json({ error: "La operación ya se está registrando." }, 409))

    await sw.sync()

    const [fila] = idb.dump(STORES.ORDERS)
    expect(fila.status).toBe("conflict")
    expect(fila.lastError).toBe("La operación ya se está registrando.")
    expect(sw.mensajes.map((m) => m.type)).toContain("SYNC_CONFLICT")
  })
})

describe("sw.js: respuesta sin red", () => {
  it("marca el 503 que inventa para que la cola lo trate como 'sin red'", async () => {
    sw.setApi(async () => {
      throw new TypeError("Failed to fetch")
    })

    const res = await sw.fetchDeApi("/api/ordenes", "POST")

    expect(res.status).toBe(503)
    expect(res.headers.get(SW_OFFLINE_HEADER)).toBe("1")
  })

  it("usa las mismas constantes que lib/offline/constants.ts", () => {
    expect(SW_SOURCE).toContain(`const MAX_RETRIES = ${MAX_RETRIES}`)
    expect(/const SYNC_LEASE_MS = ([^\n]+)/.exec(SW_SOURCE)![1]).toBe("2 * 60000")
    expect(SYNC_LEASE_MS).toBe(2 * 60000)
  })
})
