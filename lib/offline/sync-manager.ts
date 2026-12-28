import {
  addPendingOperation,
  claimPendingOperation,
  getPendingOperations,
  removePendingOperation,
  updatePendingOperation,
} from "./db"
import {
  ALL_STORES,
  SYNC_TAGS,
  MAX_RETRIES,
  isAbandoned,
  operationOwnership,
  type OfflineSession,
  type StoreName,
  type PendingOperation,
} from "./constants"
import { esAvisoTelefonoRepetido } from "@/lib/clientes/telefono-repetido"

function generateTempId(): string {
  return `temp_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  return `off_${Date.now()}_${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`
}

function hasBackgroundSync(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "SyncManager" in window
}

// Sesión actual. La fija OfflineProvider; sin sesión no se envía nada.
let currentSession: OfflineSession | null = null

export function setOfflineSession(session: OfflineSession | null): void {
  currentSession = session
}

export function getOfflineSession(): OfflineSession | null {
  return currentSession
}

/** Header con el que public/sw.js marca la respuesta que inventa cuando no hay red. */
export const SW_OFFLINE_HEADER = "X-SW-Offline"

/**
 * El service worker responde los pedidos a /api que no llegan a la red con un
 * 503 propio en vez de dejar que el fetch falle. Para la cola eso es "sin red",
 * no un error del servidor. El cuerpo se mira también por los service workers
 * viejos, que todavía no ponen el header.
 */
async function isOfflineResponse(response: Response): Promise<boolean> {
  if (!response || response.status !== 503) return false
  if (response.headers?.get?.(SW_OFFLINE_HEADER) === "1") return true
  try {
    const data = await response.clone().json()
    return data?.error === "Network unavailable"
  } catch {
    return false
  }
}

async function errorMessageFrom(response: Response): Promise<string> {
  try {
    const data = await response.clone().json()
    if (data && typeof data.error === "string" && data.error.trim()) return data.error
  } catch {
    // respuesta sin JSON
  }
  return `Error ${response.status}`
}

export interface OfflineFetchConfig {
  store: StoreName
  description?: string
}

export type SyncEventCallback = (data: {
  storeName: StoreName
  tempId: string
  serverData?: any
  error?: string
}) => void

const syncListeners: SyncEventCallback[] = []
const conflictListeners: SyncEventCallback[] = []

export function onSyncComplete(callback: SyncEventCallback): () => void {
  syncListeners.push(callback)
  return () => {
    const idx = syncListeners.indexOf(callback)
    if (idx >= 0) syncListeners.splice(idx, 1)
  }
}

export function onSyncConflict(callback: SyncEventCallback): () => void {
  conflictListeners.push(callback)
  return () => {
    const idx = conflictListeners.indexOf(callback)
    if (idx >= 0) conflictListeners.splice(idx, 1)
  }
}

function notifySyncComplete(data: Parameters<SyncEventCallback>[0]) {
  syncListeners.forEach((cb) => cb(data))
}

function notifySyncConflict(data: Parameters<SyncEventCallback>[0]) {
  conflictListeners.forEach((cb) => cb(data))
}

/**
 * Drop-in replacement for fetch() that queues operations when offline.
 * Returns normal Response when online, or a synthetic 202 Response when queued offline.
 *
 * Todo pedido sale con una `idempotencyKey` en el cuerpo (se respeta la que ya
 * traiga). Tiene que ir desde el PRIMER intento: si ese intento llegó al
 * servidor y lo que se perdió fue la respuesta, el reintento de la cola lleva
 * la misma clave y el servidor devuelve lo que ya hizo en vez de repetirlo.
 */
export async function offlineFetch(
  url: string,
  options: RequestInit,
  config: OfflineFetchConfig
): Promise<Response> {
  let body: any = {}
  let idempotencyKey: string | undefined
  let requestOptions = options
  if (typeof options.body === "string") {
    body = JSON.parse(options.body)
    if (body && typeof body === "object" && !Array.isArray(body)) {
      if (typeof body.idempotencyKey === "string" && body.idempotencyKey) {
        idempotencyKey = body.idempotencyKey
      } else {
        idempotencyKey = generateIdempotencyKey()
        body = { ...body, idempotencyKey }
        requestOptions = { ...options, body: JSON.stringify(body) }
      }
    }
  }

  // Try the real fetch first
  if (navigator.onLine) {
    try {
      const response = await fetch(url, requestOptions)
      if (!(await isOfflineResponse(response))) return response
      console.warn("[OfflineSync] Sin red (respuesta del service worker), se encola")
    } catch (error) {
      // Network error even though navigator.onLine says true — queue offline
      console.warn("[OfflineSync] Network error, queueing offline:", error)
    }
  }

  // Queue the operation in IndexedDB
  const tempId = generateTempId()

  await addPendingOperation(config.store, {
    url,
    method: (options.method as PendingOperation["method"]) || "POST",
    body,
    headers: { "Content-Type": "application/json" },
    tempId,
    createdAt: new Date().toISOString(),
    retryCount: 0,
    lastError: null,
    status: "pending",
    description: config.description,
    idempotencyKey,
    // Dueño: la cola es del navegador, no de la sesión. Sin esto, lo que quedó
    // pendiente se enviaba con la cuenta de quien entrara después.
    userId: currentSession?.userId,
    organizationId: currentSession?.organizationId,
    syncingAt: null,
  })

  // Try to register background sync
  if (hasBackgroundSync()) {
    try {
      const registration = await navigator.serviceWorker.ready
      await (registration as any).sync.register(SYNC_TAGS[config.store])
    } catch (e) {
      console.warn("[OfflineSync] Background sync registration failed:", e)
    }
  }

  // Return a synthetic 202 response so the caller can handle optimistically
  return new Response(
    JSON.stringify({
      _offline: true,
      tempId,
      message: "Operación guardada offline. Se sincronizará automáticamente.",
    }),
    {
      status: 202,
      headers: { "Content-Type": "application/json" },
    }
  )
}

export interface SyncResult {
  synced: number
  failed: number
  conflicts: number
  /** Ítems que no se tocaron: de otra cuenta, sin dueño, o tomados por otra pestaña. */
  skipped: number
  /** Motivo por el que se cortó la pasada antes de terminar, si se cortó. */
  stopped?: "sin_red" | "sin_sesion"
}

/**
 * Manually sync all pending operations for a given store.
 * Used as iOS fallback and for manual sync triggers.
 *
 * La misma lógica, a mano, vive en syncStore() de public/sw.js: lo que cambie
 * acá tiene que cambiar allá.
 */
export async function syncStore(storeName: StoreName): Promise<SyncResult> {
  const results: SyncResult = { synced: 0, failed: 0, conflicts: 0, skipped: 0 }

  const session = currentSession
  if (!session) {
    results.stopped = "sin_sesion"
    return results
  }

  let operations: PendingOperation[]
  try {
    operations = await getPendingOperations(storeName)
  } catch {
    return results
  }

  for (const listed of operations) {
    // Solo lo propio: lo de otra cuenta espera a su dueño y lo que no tiene
    // dueño espera a que alguien lo reintente a mano.
    if (operationOwnership(listed, session) !== "propia") {
      results.skipped++
      continue
    }
    // Abandonado: no se reintenta solo, pero queda a la vista para reintentar o descartar.
    if (isAbandoned(listed)) {
      results.failed++
      continue
    }

    // Candado: si otra pestaña o el service worker ya lo está enviando, no se envía de nuevo.
    let op: PendingOperation | null
    try {
      op = await claimPendingOperation(storeName, listed.id!)
    } catch {
      op = null
    }
    if (!op) {
      results.skipped++
      continue
    }

    let response: Response
    try {
      response = await fetch(op.url, {
        method: op.method,
        headers: op.headers || { "Content-Type": "application/json" },
        body: JSON.stringify(op.body),
      })
      if (await isOfflineResponse(response)) throw new Error("sin red")
    } catch {
      // Sin red: no es un intento fallido. Contarlo abandonaba la operación
      // tras cinco pasadas sin señal. Se corta acá: lo que sigue tampoco va a salir.
      await updatePendingOperation(storeName, op.id!, {
        status: "pending",
        syncingAt: null,
        lastError: "Sin conexión",
      }).catch(() => {})
      results.stopped = "sin_red"
      return results
    }

    try {
      if (response.ok) {
        const serverData = await response.json().catch(() => null)
        await removePendingOperation(storeName, op.id!)
        results.synced++
        notifySyncComplete({ storeName, tempId: op.tempId, serverData })
      } else if (response.status === 401) {
        // La sesión venció: la operación no tiene nada malo. Espera al próximo ingreso.
        await updatePendingOperation(storeName, op.id!, {
          status: "pending",
          syncingAt: null,
          lastError: "Sesión vencida",
        })
        results.stopped = "sin_sesion"
        return results
      } else if (response.status === 409) {
        // Conflict
        const mensaje = await errorMessageFrom(response)
        await updatePendingOperation(storeName, op.id!, {
          status: "conflict",
          syncingAt: null,
          lastError: mensaje.startsWith("Error ")
            ? "Conflicto: el recurso fue modificado por otro usuario"
            : mensaje,
        })
        results.conflicts++
        notifySyncConflict({
          storeName,
          tempId: op.tempId,
          error: "Conflicto detectado",
        })
      } else {
        const transitorio = response.status >= 500 || response.status === 408 || response.status === 429
        // Un 4xx es una respuesta definitiva: repetir el mismo pedido da lo mismo.
        // Queda como fallido de una, a la espera de que alguien lo reintente o lo descarte.
        const retryCount = transitorio ? (op.retryCount || 0) + 1 : MAX_RETRIES
        await updatePendingOperation(storeName, op.id!, {
          status: retryCount >= MAX_RETRIES ? "failed" : "pending",
          syncingAt: null,
          retryCount,
          lastError: await errorMessageFrom(response),
        })
        results.failed++
      }
    } catch (error) {
      console.warn("[OfflineSync] No se pudo actualizar la cola:", error)
      results.failed++
    }
  }

  return results
}

// Una sola pasada por pestaña a la vez: "online", visibilitychange, el intervalo
// de iOS y el botón pueden pedirla casi juntos.
let syncEnCurso: Promise<SyncResult> | null = null

/**
 * Sync all stores. Used for iOS fallback and manual sync button.
 */
export function syncAllStores(): Promise<SyncResult> {
  if (syncEnCurso) return syncEnCurso
  syncEnCurso = (async () => {
    const totals: SyncResult = { synced: 0, failed: 0, conflicts: 0, skipped: 0 }
    for (const storeName of ALL_STORES) {
      const result = await syncStore(storeName)
      totals.synced += result.synced
      totals.failed += result.failed
      totals.conflicts += result.conflicts
      totals.skipped += result.skipped
      if (result.stopped) {
        totals.stopped = result.stopped
        break
      }
    }
    return totals
  })().finally(() => {
    syncEnCurso = null
  })
  return syncEnCurso
}

/**
 * Vuelve a poner en carrera un ítem fallido, en conflicto o sin dueño. Un ítem
 * sin dueño pasa a ser de quien lo reintenta: es esa persona la que decide
 * enviarlo con su cuenta. Lo de otra cuenta no se puede reintentar.
 *
 * Un cliente que volvió con el aviso de teléfono repetido sale con el permiso
 * puesto: sin conexión no hubo a quién preguntarle, y quien toca "Agregar
 * igual" acaba de leer el aviso en el panel.
 */
export async function retryOperation(op: PendingOperation): Promise<boolean> {
  const session = currentSession
  if (!session || op.id === undefined) return false
  if (operationOwnership(op, session) === "ajena") return false
  await updatePendingOperation(op.storeName, op.id, {
    ...(esAvisoTelefonoRepetido(op.lastError) && {
      body: { ...op.body, permitirTelefonoRepetido: true },
    }),
    status: "pending",
    retryCount: 0,
    lastError: null,
    syncingAt: null,
    userId: session.userId,
    organizationId: session.organizationId,
  })
  return true
}

/** Saca un ítem de la cola sin enviarlo. No se puede deshacer. */
export async function discardOperation(op: PendingOperation): Promise<void> {
  if (op.id === undefined) return
  await removePendingOperation(op.storeName, op.id)
}
