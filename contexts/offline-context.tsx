"use client"

import { createContext, useContext, useEffect, useState, useCallback, useRef } from "react"
import { useSession } from "next-auth/react"
import { getPendingCount, getAllPendingOperations } from "@/lib/offline/db"
import {
  offlineFetch as offlineFetchFn,
  syncAllStores,
  onSyncComplete,
  onSyncConflict,
  setOfflineSession,
  retryOperation as retryOperationFn,
  discardOperation as discardOperationFn,
} from "@/lib/offline/sync-manager"
import { SYNC_INTERVAL_MS, PENDING_CHECK_INTERVAL_MS, operationOwnership, isAbandoned } from "@/lib/offline/constants"
import type { OfflineFetchConfig } from "@/lib/offline/sync-manager"
import type { PendingOperation } from "@/lib/offline/constants"

interface OfflineContextValue {
  isOnline: boolean
  pendingCount: number
  isSyncing: boolean
  conflicts: PendingOperation[]
  pendingOperations: PendingOperation[]
  /** Operaciones que no van a salir solas: fallidas, en conflicto, sin dueño o de otra cuenta. */
  needsAttention: PendingOperation[]
  /** De quién es cada operación respecto de la sesión actual. */
  ownershipOf: (op: PendingOperation) => ReturnType<typeof operationOwnership>
  /** Vuelve a intentar una operación fallida, en conflicto o sin dueño. */
  retryOperation: (op: PendingOperation) => Promise<void>
  /** Saca una operación de la cola sin enviarla. */
  discardOperation: (op: PendingOperation) => Promise<void>
  offlineFetch: (url: string, options: RequestInit, config: OfflineFetchConfig) => Promise<Response>
  syncNow: () => Promise<void>
  refreshPendingCount: () => Promise<void>
}

const OfflineContext = createContext<OfflineContextValue>({
  isOnline: true,
  pendingCount: 0,
  isSyncing: false,
  conflicts: [],
  pendingOperations: [],
  needsAttention: [],
  ownershipOf: () => "propia",
  retryOperation: async () => {},
  discardOperation: async () => {},
  offlineFetch: offlineFetchFn,
  syncNow: async () => {},
  refreshPendingCount: async () => {},
})

export function useOffline() {
  return useContext(OfflineContext)
}

export function OfflineProvider({ children }: { children: React.ReactNode }) {
  const [isOnline, setIsOnline] = useState(true)
  const [pendingCount, setPendingCount] = useState(0)
  const [isSyncing, setIsSyncing] = useState(false)
  const [conflicts, setConflicts] = useState<PendingOperation[]>([])
  const [pendingOperations, setPendingOperations] = useState<PendingOperation[]>([])
  const syncIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const wasOfflineRef = useRef(false)
  const isSyncingRef = useRef(false)

  // La cola es del navegador y sobrevive al logout: cada operación guarda quién
  // la encoló y solo sale con esa misma sesión.
  const { data: session } = useSession()
  const userId = session?.user?.id ?? null
  const organizationId = session?.user?.organizationId ?? null

  // Va antes que cualquier efecto que sincronice: los efectos de un componente
  // corren en el orden en que se declaran.
  useEffect(() => {
    setOfflineSession(userId && organizationId ? { userId, organizationId } : null)
  }, [userId, organizationId])

  const refreshPendingCount = useCallback(async () => {
    try {
      const count = await getPendingCount()
      setPendingCount(count)
      if (count > 0) {
        const ops = await getAllPendingOperations()
        setPendingOperations(ops)
        setConflicts(ops.filter((op) => op.status === "conflict"))
      } else {
        setPendingOperations([])
        setConflicts([])
      }
    } catch {
      // IndexedDB not available
    }
  }, [])

  // El freno es un ref y no el estado `isSyncing`: el estado se lee de la
  // clausura, así que dos disparos seguidos ("online" + visibilitychange) veían
  // los dos `false` y arrancaban dos pasadas.
  const syncNow = useCallback(async () => {
    if (isSyncingRef.current || !navigator.onLine) return
    isSyncingRef.current = true
    setIsSyncing(true)
    try {
      await syncAllStores()
    } finally {
      isSyncingRef.current = false
      setIsSyncing(false)
      await refreshPendingCount()
    }
  }, [refreshPendingCount])

  const ownershipOf = useCallback(
    (op: PendingOperation) =>
      operationOwnership(op, userId && organizationId ? { userId, organizationId } : null),
    [userId, organizationId]
  )

  const retryOperation = useCallback(
    async (op: PendingOperation) => {
      const ok = await retryOperationFn(op)
      await refreshPendingCount()
      if (ok) await syncNow()
    },
    [refreshPendingCount, syncNow]
  )

  const discardOperation = useCallback(
    async (op: PendingOperation) => {
      await discardOperationFn(op)
      await refreshPendingCount()
    },
    [refreshPendingCount]
  )

  // Al entrar (o al cambiar de cuenta) se intenta enviar lo que esa cuenta dejó pendiente.
  useEffect(() => {
    if (!userId || !organizationId || !navigator.onLine) return
    let cancelled = false
    getPendingCount()
      .then((count) => {
        if (!cancelled && count > 0) syncNow()
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [userId, organizationId, syncNow])

  // Online/offline listeners
  useEffect(() => {
    setIsOnline(navigator.onLine)

    const handleOnline = () => {
      setIsOnline(true)
      // If was offline, trigger sync
      if (wasOfflineRef.current) {
        wasOfflineRef.current = false
        syncNow()
      }
    }

    const handleOffline = () => {
      setIsOnline(false)
      wasOfflineRef.current = true
    }

    window.addEventListener("online", handleOnline)
    window.addEventListener("offline", handleOffline)

    return () => {
      window.removeEventListener("online", handleOnline)
      window.removeEventListener("offline", handleOffline)
    }
  }, [syncNow])

  // Listen for SW sync messages
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return

    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === "SYNC_ITEM_COMPLETE") {
        refreshPendingCount()
      }
      if (event.data?.type === "SYNC_CONFLICT") {
        refreshPendingCount()
      }
      if (event.data?.type === "SYNC_ALL_COMPLETE") {
        setIsSyncing(false)
        refreshPendingCount()
      }
    }

    navigator.serviceWorker.addEventListener("message", handleMessage)
    return () => {
      navigator.serviceWorker.removeEventListener("message", handleMessage)
    }
  }, [refreshPendingCount])

  // Listen for sync-manager events (direct, not via SW)
  useEffect(() => {
    const unsubComplete = onSyncComplete(() => refreshPendingCount())
    const unsubConflict = onSyncConflict(() => refreshPendingCount())
    return () => {
      unsubComplete()
      unsubConflict()
    }
  }, [refreshPendingCount])

  // Periodic pending count check
  useEffect(() => {
    refreshPendingCount()
    const interval = setInterval(refreshPendingCount, PENDING_CHECK_INTERVAL_MS)
    return () => clearInterval(interval)
  }, [refreshPendingCount])

  // iOS fallback: periodic sync when online (Background Sync not supported)
  useEffect(() => {
    const hasBackgroundSync = "SyncManager" in window
    if (hasBackgroundSync) return // Background Sync available, no fallback needed

    // Visibility-based sync for iOS
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        syncNow()
      }
    }
    document.addEventListener("visibilitychange", handleVisibilityChange)

    // Periodic sync for iOS (every 30s while online)
    syncIntervalRef.current = setInterval(() => {
      if (navigator.onLine) {
        syncNow()
      }
    }, SYNC_INTERVAL_MS)

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      if (syncIntervalRef.current) {
        clearInterval(syncIntervalRef.current)
      }
    }
  }, [syncNow])

  const needsAttention = pendingOperations.filter(
    (op) => op.status === "conflict" || isAbandoned(op) || ownershipOf(op) !== "propia"
  )

  const value: OfflineContextValue = {
    isOnline,
    pendingCount,
    isSyncing,
    conflicts,
    pendingOperations,
    needsAttention,
    ownershipOf,
    retryOperation,
    discardOperation,
    offlineFetch: offlineFetchFn,
    syncNow,
    refreshPendingCount,
  }

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>
}
