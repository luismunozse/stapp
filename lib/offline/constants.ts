// Offline sync constants

export const DB_NAME = "stapp-offline"
export const DB_VERSION = 2

// IndexedDB store names
export const STORES = {
  ORDERS: "pendingOrders",
  CLIENTS: "pendingClients",
  SALES: "pendingVentas",
  PAYMENTS: "pendingPagos",
  COBROS: "pendingCobros",
  ORDER_EDITS: "pendingOrderEdits",
  INVOICES: "pendingFacturas",
  UPLOADS: "pendingUploads",
} as const

export type StoreName = (typeof STORES)[keyof typeof STORES]

// All store names for iteration
export const ALL_STORES: StoreName[] = Object.values(STORES)

// Background Sync tags
export const SYNC_TAGS: Record<StoreName, string> = {
  [STORES.ORDERS]: "sync-orders",
  [STORES.CLIENTS]: "sync-clients",
  [STORES.SALES]: "sync-ventas",
  [STORES.PAYMENTS]: "sync-pagos",
  [STORES.COBROS]: "sync-cobros",
  [STORES.ORDER_EDITS]: "sync-order-edits",
  [STORES.INVOICES]: "sync-facturas",
  [STORES.UPLOADS]: "sync-uploads",
}

// Operation types for display
export const OPERATION_LABELS: Record<StoreName, string> = {
  [STORES.ORDERS]: "Orden de servicio",
  [STORES.CLIENTS]: "Cliente",
  [STORES.SALES]: "Venta",
  [STORES.PAYMENTS]: "Pago",
  [STORES.COBROS]: "Cobro",
  [STORES.ORDER_EDITS]: "Edición de orden",
  [STORES.INVOICES]: "Remito",
  [STORES.UPLOADS]: "Archivo",
}

// Retry config
export const MAX_RETRIES = 5
// Cuánto vale la marca "syncing" de un ítem. Pasado ese tiempo se considera que
// quien lo tomó murió (pestaña cerrada, service worker terminado) y otro puede
// volver a tomarlo. La clave de idempotencia cubre el caso de que no haya muerto.
export const SYNC_LEASE_MS = 2 * 60_000
export const SYNC_INTERVAL_MS = 30_000 // 30 seconds for iOS fallback
export const PENDING_CHECK_INTERVAL_MS = 5_000 // 5 seconds for UI polling

export interface PendingOperation {
  id?: number
  storeName: StoreName
  url: string
  method: "POST" | "PUT" | "PATCH" | "DELETE"
  body: any
  headers?: Record<string, string>
  tempId: string
  createdAt: string
  retryCount: number
  lastError: string | null
  status: "pending" | "syncing" | "failed" | "conflict"
  description?: string // Human-readable description for UI
  /** Clave de idempotencia del pedido: la misma en el primer intento y en cada reintento. */
  idempotencyKey?: string
  /** Dueño de la operación: solo se envía con la sesión de ese usuario en esa organización.
   *  Los ítems encolados antes de que existiera este campo no lo traen. */
  userId?: string
  organizationId?: string
  /** Momento (epoch ms) en que alguien tomó el ítem para enviarlo. Ver SYNC_LEASE_MS. */
  syncingAt?: number | null
}

/** Sesión con la que se encolan y se envían las operaciones. */
export interface OfflineSession {
  userId: string
  organizationId: string
}

export type OperationOwnership = "propia" | "ajena" | "sin_dueno"

/**
 * De quién es una operación encolada respecto de la sesión actual. Las ajenas
 * no se envían (se enviarían a nombre de otra persona, o a otro taller) y las
 * que no tienen dueño —encoladas antes de que se registrara— esperan a que
 * alguien las reintente a mano. La copia para el service worker vive en
 * public/sw.js (propiedadDe).
 */
export function operationOwnership(
  op: Pick<PendingOperation, "userId" | "organizationId">,
  session: OfflineSession | null
): OperationOwnership {
  if (!op.userId) return "sin_dueno"
  if (!session) return "ajena"
  if (op.userId !== session.userId) return "ajena"
  if (op.organizationId && op.organizationId !== session.organizationId) return "ajena"
  return "propia"
}

/** Un ítem que ya no se reintenta solo: hay que reintentarlo o descartarlo a mano. */
export function isAbandoned(op: Pick<PendingOperation, "retryCount">): boolean {
  return (op.retryCount || 0) >= MAX_RETRIES
}
