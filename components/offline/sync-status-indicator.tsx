"use client"

import { useState } from "react"
import { useOffline } from "@/contexts/offline-context"
import { Cloud, CloudOff, AlertTriangle, RefreshCw, ChevronDown, Check, Trash2 } from "lucide-react"
import { OPERATION_LABELS, MAX_RETRIES, isAbandoned } from "@/lib/offline/constants"
import type { StoreName } from "@/lib/offline/constants"
import { esAvisoTelefonoRepetido } from "@/lib/clientes/telefono-repetido"
import { AroCarga } from "@/components/ui/spinner"

export function SyncStatusIndicator() {
  const {
    isOnline,
    pendingCount,
    isSyncing,
    pendingOperations,
    needsAttention,
    ownershipOf,
    retryOperation,
    discardOperation,
    syncNow,
  } = useOffline()
  const [isExpanded, setIsExpanded] = useState(false)
  // Descartar pide una segunda confirmación en el mismo renglón: no se puede deshacer.
  const [confirmandoDescarte, setConfirmandoDescarte] = useState<string | null>(null)
  const atencion = needsAttention.length

  // Don't show anything if online and no pending operations
  if (isOnline && pendingCount === 0 && !isSyncing) return null

  return (
    <div className="fixed bottom-[calc(4rem+env(safe-area-inset-bottom,0px)+0.5rem)] left-3 z-[55] lg:bottom-6 lg:left-auto lg:right-4">
      {/* Main indicator button */}
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className={`
          flex items-center gap-2 rounded-full px-4 py-2.5 shadow-lg backdrop-blur-sm
          text-sm font-medium transition-all active:scale-95
          ${!isOnline
            ? "bg-yellow-500/90 text-yellow-950"
            : atencion > 0
              ? "bg-red-500/90 text-white"
              : isSyncing
                ? "bg-blue-500/90 text-white"
                : "bg-primary/90 text-primary-foreground"
          }
        `}
      >
        {!isOnline ? (
          <CloudOff className="h-4 w-4" />
        ) : isSyncing ? (
          <AroCarga className="h-4 w-4" />
        ) : atencion > 0 ? (
          <AlertTriangle className="h-4 w-4" />
        ) : (
          <Cloud className="h-4 w-4" />
        )}

        <span>
          {!isOnline
            ? `Sin conexión · ${pendingCount} pendiente${pendingCount !== 1 ? "s" : ""}`
            : isSyncing
              ? "Sincronizando..."
              : atencion > 0
                ? `${atencion} ${atencion !== 1 ? "requieren" : "requiere"} atención`
                : `${pendingCount} pendiente${pendingCount !== 1 ? "s" : ""}`
          }
        </span>

        <ChevronDown className={`h-3 w-3 transition-transform ${isExpanded ? "rotate-180" : ""}`} />
      </button>

      {/* Expanded panel */}
      {isExpanded && (
        <div className="absolute bottom-full left-0 lg:left-auto lg:right-0 mb-2 w-80 rounded-lg bg-background border shadow-xl overflow-hidden">
          <div className="p-3 border-b flex items-center justify-between">
            <h3 className="font-semibold text-sm">
              {!isOnline ? "Sin conexión" : "Operaciones pendientes"}
            </h3>
            {isOnline && pendingCount > 0 && (
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  syncNow()
                }}
                disabled={isSyncing}
                className="text-xs flex items-center gap-1 text-primary hover:underline disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${isSyncing ? "animate-spin" : ""}`} />
                Sincronizar ahora
              </button>
            )}
          </div>

          <div className="max-h-60 overflow-y-auto">
            {pendingOperations.length === 0 ? (
              <div className="p-4 text-center text-sm text-muted-foreground">
                <Check className="h-5 w-5 mx-auto mb-1 text-success-text" />
                Todo sincronizado
              </div>
            ) : (
              <ul className="divide-y">
                {pendingOperations.map((op) => {
                  const clave = `${op.storeName}-${op.id}`
                  const propiedad = ownershipOf(op)
                  const abandonada = isAbandoned(op)
                  const detenida = propiedad !== "propia" || abandonada || op.status === "conflict"
                  return (
                    <li key={clave} className="px-3 py-2 text-sm">
                      <div className="flex items-center justify-between">
                        <span className="font-medium">
                          {OPERATION_LABELS[op.storeName as StoreName] || op.storeName}
                        </span>
                        <StatusBadge
                          status={
                            propiedad === "ajena"
                              ? "ajena"
                              : propiedad === "sin_dueno"
                                ? "sin_dueno"
                                : abandonada
                                  ? "failed"
                                  : op.status === "failed"
                                    ? "pending"
                                    : op.status
                          }
                        />
                      </div>
                      {op.description && (
                        <p className="text-xs text-muted-foreground mt-0.5 truncate">
                          {op.description}
                        </p>
                      )}
                      {propiedad === "ajena" && (
                        <p className="text-xs text-muted-foreground mt-0.5">
                          La guardó otra cuenta. Se envía cuando esa persona vuelva a entrar en este dispositivo.
                        </p>
                      )}
                      {propiedad === "sin_dueno" && (
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Quedó guardada sin cuenta asociada. Reintentala para enviarla con la tuya.
                        </p>
                      )}
                      {propiedad === "propia" && op.lastError && (abandonada || op.status === "conflict") && (
                        <p className="text-xs text-destructive-text mt-0.5 break-words">{op.lastError}</p>
                      )}
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {new Date(op.createdAt).toLocaleTimeString()}
                        {op.retryCount > 0 && !abandonada && ` · Intento ${op.retryCount}/${MAX_RETRIES}`}
                      </p>
                      {detenida && (
                        <div className="mt-1.5 flex items-center gap-3 text-xs">
                          {confirmandoDescarte === clave ? (
                            <>
                              <span className="text-muted-foreground">¿Descartar? No se puede deshacer.</span>
                              <button
                                type="button"
                                onClick={async (e) => {
                                  e.stopPropagation()
                                  setConfirmandoDescarte(null)
                                  await discardOperation(op)
                                }}
                                className="text-destructive-text hover:underline"
                              >
                                Sí, descartar
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setConfirmandoDescarte(null)
                                }}
                                className="text-muted-foreground hover:underline"
                              >
                                Cancelar
                              </button>
                            </>
                          ) : (
                            <>
                              {propiedad !== "ajena" && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    retryOperation(op)
                                  }}
                                  disabled={!isOnline || isSyncing}
                                  className="flex items-center gap-1 text-primary hover:underline disabled:opacity-50"
                                >
                                  <RefreshCw className="h-3 w-3" />
                                  {esAvisoTelefonoRepetido(op.lastError) ? "Agregar igual" : "Reintentar"}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setConfirmandoDescarte(clave)
                                }}
                                className="flex items-center gap-1 text-destructive-text hover:underline"
                              >
                                <Trash2 className="h-3 w-3" />
                                Descartar
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          {!isOnline && (
            <div className="p-3 border-t bg-yellow-50 dark:bg-yellow-950/20 text-xs text-yellow-800 dark:text-yellow-200">
              Los cambios se sincronizarán automáticamente cuando vuelva la conexión.
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    pending: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300",
    syncing: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300",
    failed: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300",
    conflict: "bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300",
    ajena: "bg-slate-100 text-slate-800 dark:bg-slate-800/50 dark:text-slate-300",
    sin_dueno: "bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300",
  }

  const labels: Record<string, string> = {
    pending: "Pendiente",
    syncing: "Sincronizando",
    failed: "Error",
    conflict: "Conflicto",
    ajena: "De otra cuenta",
    sin_dueno: "Sin cuenta",
  }

  return (
    <span className={`text-xs px-1.5 py-0.5 rounded-full ${styles[status] || styles.pending}`}>
      {labels[status] || status}
    </span>
  )
}
