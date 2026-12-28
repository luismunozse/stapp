/**
 * Cola offline (auditoría 2026-12-09, hallazgos 2.19 y 2.20).
 *
 *  - 2.19: lo encolado se enviaba dos veces (pestaña + service worker, o dos
 *    pestañas) y sin clave de idempotencia.
 *  - 2.20: tras 5 intentos el ítem quedaba abandonado sin forma de reintentarlo
 *    ni descartarlo, estar sin red contaba como intento, y lo pendiente se
 *    enviaba con la sesión de quien entrara después.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { createFakeIndexedDB, type FakeIndexedDB } from "../helpers/fake-indexeddb"
import { ALL_STORES, STORES, MAX_RETRIES, SYNC_LEASE_MS, type PendingOperation } from "@/lib/offline/constants"
import { claimPendingOperation, getPendingOperations } from "@/lib/offline/db"
import {
  offlineFetch,
  syncStore,
  syncAllStores,
  setOfflineSession,
  retryOperation,
  discardOperation,
} from "@/lib/offline/sync-manager"

const ANA = { userId: "user-ana", organizationId: "org-1" }
const BETO = { userId: "user-beto", organizationId: "org-1" }

let idb: FakeIndexedDB
let fetchMock: ReturnType<typeof vi.fn>

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  })
}

function setOnline(value: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => value })
}

function op(overrides: Partial<PendingOperation> = {}): Omit<PendingOperation, "id"> {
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
    userId: ANA.userId,
    organizationId: ANA.organizationId,
    syncingAt: null,
    ...overrides,
  }
}

beforeEach(() => {
  idb = createFakeIndexedDB(ALL_STORES)
  vi.stubGlobal("indexedDB", idb)
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
  setOnline(true)
  setOfflineSession(ANA)
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  setOfflineSession(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("offlineFetch: clave de idempotencia y dueño", () => {
  it("manda una idempotencyKey desde el primer intento, aunque haya conexión", async () => {
    fetchMock.mockResolvedValue(json({ id: "o1" }, 201))

    const res = await offlineFetch(
      "/api/ordenes",
      { method: "POST", body: JSON.stringify({ dispositivo: "Moto G" }) },
      { store: STORES.ORDERS }
    )

    expect(res.status).toBe(201)
    const enviado = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(enviado.dispositivo).toBe("Moto G")
    expect(typeof enviado.idempotencyKey).toBe("string")
    expect(enviado.idempotencyKey.length).toBeGreaterThan(10)
    expect(idb.dump(STORES.ORDERS)).toHaveLength(0)
  })

  it("respeta la clave que ya trae el formulario", async () => {
    fetchMock.mockResolvedValue(json({}, 201))

    await offlineFetch(
      "/api/pagos",
      { method: "POST", body: JSON.stringify({ monto: 10, idempotencyKey: "del-form" }) },
      { store: STORES.PAYMENTS }
    )

    expect(JSON.parse(fetchMock.mock.calls[0][1].body).idempotencyKey).toBe("del-form")
  })

  it("si el primer intento falla por red, encola el MISMO cuerpo con la MISMA clave y el dueño", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))

    const res = await offlineFetch(
      "/api/ordenes",
      { method: "POST", body: JSON.stringify({ dispositivo: "Moto G" }) },
      { store: STORES.ORDERS, description: "Orden - Moto G" }
    )

    expect(res.status).toBe(202)
    const claveDelIntento = JSON.parse(fetchMock.mock.calls[0][1].body).idempotencyKey
    const [encolado] = idb.dump(STORES.ORDERS)
    expect(encolado.body.idempotencyKey).toBe(claveDelIntento)
    expect(encolado.idempotencyKey).toBe(claveDelIntento)
    expect(encolado.userId).toBe(ANA.userId)
    expect(encolado.organizationId).toBe(ANA.organizationId)
  })

  it("el 503 que inventa el service worker cuando no hay red se encola, no se muestra como error", async () => {
    fetchMock.mockResolvedValue(json({ error: "Network unavailable" }, 503, { "X-SW-Offline": "1" }))

    const res = await offlineFetch(
      "/api/clientes",
      { method: "POST", body: JSON.stringify({ nombre: "Ana" }) },
      { store: STORES.CLIENTS }
    )

    expect(res.status).toBe(202)
    expect(idb.dump(STORES.CLIENTS)).toHaveLength(1)
  })

  it("un 503 real del servidor se devuelve tal cual", async () => {
    fetchMock.mockResolvedValue(json({ error: "Servicio caído" }, 503))

    const res = await offlineFetch(
      "/api/clientes",
      { method: "POST", body: JSON.stringify({ nombre: "Ana" }) },
      { store: STORES.CLIENTS }
    )

    expect(res.status).toBe(503)
    expect(idb.dump(STORES.CLIENTS)).toHaveLength(0)
  })

  it("sin conexión encola sin tocar la red", async () => {
    setOnline(false)

    const res = await offlineFetch(
      "/api/ordenes",
      { method: "POST", body: JSON.stringify({ dispositivo: "Moto G" }) },
      { store: STORES.ORDERS }
    )

    expect(res.status).toBe(202)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(idb.dump(STORES.ORDERS)[0].body.idempotencyKey).toEqual(expect.any(String))
  })
})

describe("candado de la cola (2.19)", () => {
  it("de dos que toman el mismo ítem a la vez, gana uno solo", async () => {
    const [id] = idb.seed(STORES.ORDERS, [op()])

    const [a, b] = await Promise.all([
      claimPendingOperation(STORES.ORDERS, id),
      claimPendingOperation(STORES.ORDERS, id),
    ])

    expect([a, b].filter(Boolean)).toHaveLength(1)
    expect(idb.dump(STORES.ORDERS)[0].status).toBe("syncing")
  })

  it("un ítem tomado se puede volver a tomar cuando vence la marca", async () => {
    const [id] = idb.seed(STORES.ORDERS, [op()])
    const t0 = 1_000_000

    expect(await claimPendingOperation(STORES.ORDERS, id, t0)).not.toBeNull()
    expect(await claimPendingOperation(STORES.ORDERS, id, t0 + SYNC_LEASE_MS - 1)).toBeNull()
    expect(await claimPendingOperation(STORES.ORDERS, id, t0 + SYNC_LEASE_MS + 1)).not.toBeNull()
  })

  it("un 'syncing' viejo sin marca de tiempo (cola anterior a este cambio) no queda trabado", async () => {
    const [id] = idb.seed(STORES.ORDERS, [op({ status: "syncing", syncingAt: undefined })])
    expect(await claimPendingOperation(STORES.ORDERS, id)).not.toBeNull()
  })

  it("dos pasadas simultáneas (dos pestañas) envían cada ítem una sola vez", async () => {
    idb.seed(STORES.ORDERS, [op(), op({ tempId: "temp_2", idempotencyKey: "clave-2" })])
    fetchMock.mockImplementation(async () => json({ id: "o" }, 201))

    const [r1, r2] = await Promise.all([syncStore(STORES.ORDERS), syncStore(STORES.ORDERS)])

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(r1.synced + r2.synced).toBe(2)
    expect(idb.dump(STORES.ORDERS)).toHaveLength(0)
  })

  it("no envía lo que el service worker ya está enviando", async () => {
    idb.seed(STORES.ORDERS, [op({ status: "syncing", syncingAt: Date.now() })])

    const r = await syncStore(STORES.ORDERS)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(r.skipped).toBe(1)
  })

  it("syncAllStores pedido dos veces seguidas corre una sola pasada", async () => {
    idb.seed(STORES.ORDERS, [op()])
    fetchMock.mockImplementation(async () => json({ id: "o" }, 201))

    const p1 = syncAllStores()
    const p2 = syncAllStores()

    expect(p2).toBe(p1)
    await p1
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe("la cola es de quien la encoló (2.20)", () => {
  it("no envía con la sesión de otra persona lo que dejó pendiente la anterior", async () => {
    idb.seed(STORES.ORDERS, [op()])
    setOfflineSession(BETO)

    const r = await syncStore(STORES.ORDERS)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(r.skipped).toBe(1)
    expect(idb.dump(STORES.ORDERS)).toHaveLength(1)
  })

  it("no envía a otra organización lo del mismo usuario", async () => {
    idb.seed(STORES.ORDERS, [op()])
    setOfflineSession({ userId: ANA.userId, organizationId: "org-2" })

    await syncStore(STORES.ORDERS)

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("sin sesión no envía nada", async () => {
    idb.seed(STORES.ORDERS, [op()])
    setOfflineSession(null)

    const r = await syncStore(STORES.ORDERS)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(r.stopped).toBe("sin_sesion")
  })

  it("cuando vuelve su dueño, se envía", async () => {
    idb.seed(STORES.ORDERS, [op()])
    setOfflineSession(BETO)
    await syncStore(STORES.ORDERS)
    setOfflineSession(ANA)
    fetchMock.mockResolvedValue(json({ id: "o1" }, 201))

    const r = await syncStore(STORES.ORDERS)

    expect(r.synced).toBe(1)
    expect(idb.dump(STORES.ORDERS)).toHaveLength(0)
  })

  it("lo encolado sin dueño (antes de este cambio) espera: solo sale si alguien lo reintenta", async () => {
    idb.seed(STORES.ORDERS, [op({ userId: undefined, organizationId: undefined })])

    await syncStore(STORES.ORDERS)
    expect(fetchMock).not.toHaveBeenCalled()

    const [pendiente] = await getPendingOperations(STORES.ORDERS)
    expect(await retryOperation(pendiente)).toBe(true)
    fetchMock.mockResolvedValue(json({ id: "o1" }, 201))
    const r = await syncStore(STORES.ORDERS)

    expect(r.synced).toBe(1)
  })

  it("lo de otra cuenta no se puede reintentar, pero sí descartar", async () => {
    idb.seed(STORES.ORDERS, [op()])
    setOfflineSession(BETO)
    const [ajena] = await getPendingOperations(STORES.ORDERS)

    expect(await retryOperation(ajena)).toBe(false)
    expect(idb.dump(STORES.ORDERS)[0].userId).toBe(ANA.userId)

    await discardOperation(ajena)
    expect(idb.dump(STORES.ORDERS)).toHaveLength(0)
  })
})

describe("reintentos (2.20)", () => {
  it("reenvía el cuerpo guardado, con la clave de idempotencia del primer intento", async () => {
    idb.seed(STORES.ORDERS, [op()])
    fetchMock.mockResolvedValue(json({ id: "o1" }, 201))

    await syncStore(STORES.ORDERS)

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("/api/ordenes")
    expect(JSON.parse(init.body).idempotencyKey).toBe("clave-1")
  })

  it("estar sin red no cuenta como intento, y corta la pasada", async () => {
    idb.seed(STORES.ORDERS, [op(), op({ tempId: "temp_2" })])
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))

    for (let i = 0; i < MAX_RETRIES + 2; i++) {
      const r = await syncStore(STORES.ORDERS)
      expect(r.stopped).toBe("sin_red")
    }

    // Una llamada por pasada: tras el primer fallo de red no se prueba el segundo ítem.
    expect(fetchMock).toHaveBeenCalledTimes(MAX_RETRIES + 2)
    const filas = idb.dump(STORES.ORDERS)
    expect(filas.map((f) => f.retryCount)).toEqual([0, 0])
    expect(filas.map((f) => f.status)).toEqual(["pending", "pending"])
  })

  it("el 503 del service worker tampoco cuenta como intento", async () => {
    idb.seed(STORES.ORDERS, [op()])
    fetchMock.mockImplementation(async () =>
      json({ error: "Network unavailable" }, 503, { "X-SW-Offline": "1" })
    )

    const r = await syncStore(STORES.ORDERS)

    expect(r.stopped).toBe("sin_red")
    expect(idb.dump(STORES.ORDERS)[0].retryCount).toBe(0)
  })

  it("un 401 deja el ítem pendiente, sin contar el intento", async () => {
    idb.seed(STORES.ORDERS, [op()])
    fetchMock.mockResolvedValue(json({ error: "No autorizado" }, 401))

    const r = await syncStore(STORES.ORDERS)

    expect(r.stopped).toBe("sin_sesion")
    const [fila] = idb.dump(STORES.ORDERS)
    expect(fila.status).toBe("pending")
    expect(fila.retryCount).toBe(0)
  })

  it("un 5xx cuenta el intento y a los MAX_RETRIES deja de reintentar solo", async () => {
    idb.seed(STORES.ORDERS, [op()])
    fetchMock.mockImplementation(async () => json({ error: "Error al crear orden" }, 500))

    for (let i = 0; i < MAX_RETRIES; i++) await syncStore(STORES.ORDERS)
    expect(fetchMock).toHaveBeenCalledTimes(MAX_RETRIES)
    const [fila] = idb.dump(STORES.ORDERS)
    expect(fila.retryCount).toBe(MAX_RETRIES)
    expect(fila.status).toBe("failed")
    expect(fila.lastError).toBe("Error al crear orden")

    await syncStore(STORES.ORDERS)
    expect(fetchMock).toHaveBeenCalledTimes(MAX_RETRIES)
  })

  it("un 4xx es definitivo: queda fallido de una, con el mensaje del servidor", async () => {
    idb.seed(STORES.ORDERS, [op()])
    fetchMock.mockResolvedValue(json({ error: "El cliente es requerido" }, 400))

    await syncStore(STORES.ORDERS)

    const [fila] = idb.dump(STORES.ORDERS)
    expect(fila.status).toBe("failed")
    expect(fila.retryCount).toBe(MAX_RETRIES)
    expect(fila.lastError).toBe("El cliente es requerido")
  })

  it("un 409 queda en conflicto con el mensaje del servidor y se vuelve a probar en la pasada siguiente", async () => {
    idb.seed(STORES.ORDERS, [op()])
    fetchMock.mockResolvedValueOnce(
      json({ error: "La operación ya se está registrando. Volvé a intentar en unos segundos." }, 409)
    )

    const r1 = await syncStore(STORES.ORDERS)
    expect(r1.conflicts).toBe(1)
    expect(idb.dump(STORES.ORDERS)[0].status).toBe("conflict")
    expect(idb.dump(STORES.ORDERS)[0].lastError).toContain("ya se está registrando")

    fetchMock.mockResolvedValueOnce(json({ id: "o1" }, 201))
    const r2 = await syncStore(STORES.ORDERS)
    expect(r2.synced).toBe(1)
  })

  it("un ítem abandonado se puede reintentar: vuelve a cero y sale", async () => {
    idb.seed(STORES.ORDERS, [op({ status: "failed", retryCount: MAX_RETRIES, lastError: "Error 500" })])

    await syncStore(STORES.ORDERS)
    expect(fetchMock).not.toHaveBeenCalled()

    const [abandonado] = await getPendingOperations(STORES.ORDERS)
    expect(await retryOperation(abandonado)).toBe(true)
    expect(idb.dump(STORES.ORDERS)[0]).toMatchObject({ status: "pending", retryCount: 0, lastError: null })

    fetchMock.mockResolvedValue(json({ id: "o1" }, 201))
    const r = await syncStore(STORES.ORDERS)
    expect(r.synced).toBe(1)
  })

  it("un cliente con teléfono repetido espera la decisión y sale con el permiso al reintentarlo", async () => {
    idb.seed(STORES.CLIENTS, [op({ storeName: STORES.CLIENTS, url: "/api/clientes", body: { nombre: "Ana" } })])
    fetchMock.mockResolvedValueOnce(
      json({ error: "Ya existe un cliente con ese teléfono: Juan", code: "TELEFONO_REPETIDO" }, 409)
    )
    await syncStore(STORES.CLIENTS)

    const [repetido] = await getPendingOperations(STORES.CLIENTS)
    expect(repetido).toMatchObject({ status: "conflict", lastError: "Ya existe un cliente con ese teléfono: Juan" })
    expect(repetido.body).not.toHaveProperty("permitirTelefonoRepetido")

    await retryOperation(repetido)
    fetchMock.mockResolvedValueOnce(json({ id: "c1" }, 201))
    expect((await syncStore(STORES.CLIENTS)).synced).toBe(1)
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ nombre: "Ana", permitirTelefonoRepetido: true })
  })

  it("un ítem abandonado se puede descartar", async () => {
    idb.seed(STORES.ORDERS, [op({ status: "failed", retryCount: MAX_RETRIES })])
    const [abandonado] = await getPendingOperations(STORES.ORDERS)

    await discardOperation(abandonado)

    expect(idb.dump(STORES.ORDERS)).toHaveLength(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
