"use client"

import { useState, useEffect, useCallback, useRef, useMemo } from "react"
import { Maximize, Minimize, RefreshCw, WifiOff, ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"
import { DEFAULT_TIMEZONE } from "@/lib/timezone"
import { getEstadoOrdenUi } from "@/lib/estado-orden-ui"
import { cuantos } from "@/lib/ordenes/cuantos"
import { StatusPill } from "@/components/ui/status-pill"

interface KioskOrder {
  id: string
  numeroOrden: number
  codigoOrden?: string
  dispositivo: string
  tipoDispositivo: string
  marca: string | null
  estado: string
  fechaIngreso: string
  clienteNombre: string
}

interface KioskConfig {
  filter_estados?: string[]
  auto_refresh_seconds?: number
  font_size?: string
  show_branding?: boolean
  show_cliente?: boolean
  show_dispositivo?: boolean
  show_marca?: boolean
  display_mode?: "grid" | "grouped"
  auto_paginate_seconds?: number
}

interface KioskData {
  kiosk: { name: string; config: KioskConfig }
  organizacion: {
    nombre: string
    logoUrl: string | null
    colorPrimary: string
    colorSecondary: string
  }
  ordenes: KioskOrder[]
}

const ESTADO_ORDER = [
  "REPARADO",
  "SIN_FALLA_DETECTADA",
  "EN_REPARACION",
  "ESPERANDO_REPUESTO",
  "APROBADO",
  "PRESUPUESTADO",
  "EN_DIAGNOSTICO",
  "RECIBIDO",
]

// Etiqueta, ícono y tono salen de lib/estado-orden-ui.ts (los mismos del
// seguimiento público). REPARADO va en mayúsculas para que se lea de lejos.
function kioskLabel(estado: string): string {
  return estado === "REPARADO" ? "LISTO PARA RETIRAR" : getEstadoOrdenUi(estado).labelCliente
}

const ITEMS_PER_PAGE = 16
const ROTACION_POR_DEFECTO = 15

interface KioskDisplayProps {
  token: string
}

// Order card component
function OrderCard({
  orden,
  fontSize,
  showDispositivo,
  showMarca,
  showCliente,
  compact,
}: {
  orden: KioskOrder
  fontSize: string
  showDispositivo: boolean
  showMarca: boolean
  showCliente: boolean
  compact?: boolean
}) {
  return (
    <div className="bg-white/5 backdrop-blur-sm border border-white/10 rounded-xl p-4 hover:bg-white/10 transition-all">
      <div className="flex items-center justify-between mb-2">
        <span
          className={cn(
            "font-bold",
            compact
              ? "text-lg"
              : fontSize === "large"
                ? "text-2xl"
                : "text-xl"
          )}
        >
          #{orden.codigoOrden || orden.numeroOrden}
        </span>
      </div>

      {!compact && (
        <div className="mb-2">
          <StatusPill
            tone={getEstadoOrdenUi(orden.estado).tone}
            icon={getEstadoOrdenUi(orden.estado).icon}
            className="px-3 py-1"
          >
            {kioskLabel(orden.estado)}
          </StatusPill>
        </div>
      )}

      {showDispositivo && (
        <p
          className={cn(
            "font-medium text-gray-200",
            compact
              ? "text-sm"
              : fontSize === "large"
                ? "text-lg"
                : "text-base"
          )}
        >
          {orden.dispositivo}
        </p>
      )}

      {showMarca && orden.marca && (
        <p className="text-sm text-gray-400 mt-0.5">{orden.marca}</p>
      )}

      {showCliente && (
        <p className="text-xs text-gray-400 mt-1">
          {orden.clienteNombre.split(" ")[0]}
        </p>
      )}
    </div>
  )
}

export function KioskDisplay({ token }: KioskDisplayProps) {
  const [data, setData] = useState<KioskData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [lastUpdate, setLastUpdate] = useState<Date>(new Date())
  const [isOffline, setIsOffline] = useState(false)
  const [currentPage, setCurrentPage] = useState(0)
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const paginateRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const retryCountRef = useRef(0)

  const fetchData = useCallback(async (isRetry = false) => {
    try {
      const res = await fetch(`/api/public/kiosco/${token}`)
      if (!res.ok) {
        if (!data) {
          setError("Kiosco no encontrado o desactivado")
        }
        return
      }
      const json = await res.json()
      setData(json)
      setLastUpdate(new Date())
      setError(null)
      setIsOffline(false)
      retryCountRef.current = 0
    } catch {
      if (!data) {
        setError("Error de conexión")
      } else {
        setIsOffline(true)
      }
      if (isRetry) {
        retryCountRef.current++
      }
    }
  }, [token, data])

  // Auto-refresh with visibility API support
  useEffect(() => {
    fetchData()

    const startInterval = () => {
      if (intervalRef.current) clearInterval(intervalRef.current)
      const refreshSeconds = (data?.kiosk?.config?.auto_refresh_seconds as number) || 30
      intervalRef.current = setInterval(() => fetchData(true), refreshSeconds * 1000)
    }

    startInterval()

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        fetchData(true)
        startInterval()
      } else {
        if (intervalRef.current) clearInterval(intervalRef.current)
      }
    }

    document.addEventListener("visibilitychange", handleVisibility)

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current)
      document.removeEventListener("visibilitychange", handleVisibility)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, data?.kiosk?.config?.auto_refresh_seconds])

  // Compute pages for grid mode
  const displayMode = data?.kiosk?.config?.display_mode || "grid"
  const ordenes = useMemo(() => {
    const lista = data?.ordenes || []
    if (displayMode !== "grouped") return lista
    // Por estado antes de cortar en páginas, así un grupo no se reparte salteado.
    const puesto = (o: KioskOrder) => {
      const i = ESTADO_ORDER.indexOf(o.estado)
      return i === -1 ? ESTADO_ORDER.length : i
    }
    return [...lista].sort((a, b) => puesto(a) - puesto(b))
  }, [data?.ordenes, displayMode])
  const totalPages = Math.max(1, Math.ceil(ordenes.length / ITEMS_PER_PAGE))

  // Auto-paginate
  // Una pantalla en la pared no tiene quién la toque: rota salvo que el taller
  // la haya desactivado. En "agrupado" esa opción no existe en la configuración.
  const configurado = data?.kiosk?.config?.auto_paginate_seconds
  const autoPaginateSeconds =
    displayMode === "grouped" ? configurado || ROTACION_POR_DEFECTO : configurado ?? ROTACION_POR_DEFECTO
  useEffect(() => {
    if (paginateRef.current) clearInterval(paginateRef.current)

    if (!autoPaginateSeconds || autoPaginateSeconds <= 0 || totalPages <= 1) return

    paginateRef.current = setInterval(() => {
      setCurrentPage((prev) => (prev + 1) % totalPages)
    }, autoPaginateSeconds * 1000)

    return () => {
      if (paginateRef.current) clearInterval(paginateRef.current)
    }
  }, [autoPaginateSeconds, totalPages])

  // Reset page if data changes and page is out of bounds
  useEffect(() => {
    if (currentPage >= totalPages) setCurrentPage(0)
  }, [totalPages, currentPage])

  const paginatedOrders = useMemo(
    () => ordenes.slice(currentPage * ITEMS_PER_PAGE, (currentPage + 1) * ITEMS_PER_PAGE),
    [ordenes, currentPage]
  )

  // Grouped orders by estado
  const groupedOrders = useMemo(() => {
    const groups: Record<string, KioskOrder[]> = {}
    for (const orden of paginatedOrders) {
      if (!groups[orden.estado]) groups[orden.estado] = []
      groups[orden.estado].push(orden)
    }
    // Sort groups by ESTADO_ORDER
    return ESTADO_ORDER
      .filter((estado) => groups[estado]?.length > 0)
      .map((estado) => ({
        estado,
        label: kioskLabel(estado),
        ordenes: groups[estado],
      }))
  }, [paginatedOrders])

  // Fullscreen
  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement)
    document.addEventListener("fullscreenchange", handler)
    return () => document.removeEventListener("fullscreenchange", handler)
  }, [])

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen()
      setIsFullscreen(true)
    } else {
      document.exitFullscreen()
      setIsFullscreen(false)
    }
  }

  if (error && !data) {
    return (
      <div className="min-h-dvh bg-gray-950 flex items-center justify-center text-white">
        <div className="text-center">
          <p className="text-2xl font-bold mb-2">Error</p>
          <p className="text-gray-400">{error}</p>
          <button
            onClick={() => fetchData()}
            className="mt-4 px-4 py-2 bg-blue-600 rounded hover:bg-blue-700 flex items-center gap-2 mx-auto"
          >
            <RefreshCw className="h-4 w-4" />
            Reintentar
          </button>
        </div>
      </div>
    )
  }

  if (!data) {
    return (
      <div className="min-h-dvh bg-gray-950 flex items-center justify-center">
        <div className="animate-pulse text-white text-xl">Cargando...</div>
      </div>
    )
  }

  const { organizacion } = data
  const config = data.kiosk.config || {}
  const fontSize = config.font_size || "large"
  const showBranding = config.show_branding !== false
  const showCliente = config.show_cliente !== false
  const showDispositivo = config.show_dispositivo !== false
  const showMarca = config.show_marca === true

  return (
    // `dark`: el kiosco siempre es oscuro, así las píldoras usan su variante oscura.
    <div
      className="dark min-h-dvh text-white flex flex-col"
      style={{
        background: `linear-gradient(135deg, ${organizacion.colorPrimary}15, ${organizacion.colorSecondary}10, #0a0a0a)`,
        backgroundColor: "#0a0a0a",
      }}
    >
      {/* Header */}
      <header
        className="flex items-center justify-between px-6 py-4 border-b border-white/10 shrink-0"
        style={{ backgroundColor: `${organizacion.colorPrimary}20` }}
      >
        <div className="flex items-center gap-4">
          {showBranding && organizacion.logoUrl && (
            <img
              src={organizacion.logoUrl}
              alt={organizacion.nombre}
              className="h-10 w-auto object-contain"
            />
          )}
          {showBranding ? (
            <h1 className="text-2xl font-bold">{organizacion.nombre}</h1>
          ) : (
            <h1 className="text-2xl font-bold">{data.kiosk.name}</h1>
          )}
        </div>
        <div className="flex items-center gap-4">
          {isOffline && (
            <div className="flex items-center gap-1.5 text-amber-400 text-sm">
              <WifiOff className="h-4 w-4" />
              <span>Sin conexión</span>
            </div>
          )}
          {totalPages > 1 && (
            <p className="text-lg font-semibold">Página {currentPage + 1} de {totalPages}</p>
          )}
          <p className="text-sm text-gray-400">
            Actualizado: {lastUpdate.toLocaleTimeString("es-AR", { timeZone: DEFAULT_TIMEZONE })}
          </p>
          <button aria-label={isFullscreen ? "Salir de pantalla completa" : "Pantalla completa"}
            onClick={toggleFullscreen}
            className="p-2 hover:bg-white/10 rounded-lg transition-colors"
          >
            {isFullscreen ? (
              <Minimize className="h-5 w-5" />
            ) : (
              <Maximize className="h-5 w-5" />
            )}
          </button>
        </div>
      </header>

      {/* Main content */}
      <main className="flex-1 p-6 pb-12">
        {ordenes.length === 0 ? (
          <div className="flex items-center justify-center h-[60vh]">
            <p className="text-2xl text-gray-400">No hay órdenes activas</p>
          </div>
        ) : displayMode === "grouped" ? (
          /* ─── Grouped by estado ─── */
          <div className="space-y-6">
            {groupedOrders.map((group) => (
              <div key={group.estado}>
                <div className="flex items-center gap-3 mb-3">
                  <span
                    aria-hidden="true"
                    className="inline-block w-3 h-3 rounded-full"
                    style={{ backgroundColor: getEstadoOrdenUi(group.estado).chartColor }}
                  />
                  <h2 className="text-lg font-semibold text-gray-200">
                    {group.label}
                  </h2>
                  <span className="text-sm text-gray-400">
                    ({ordenes.filter((o) => o.estado === group.estado).length})
                  </span>
                </div>
                <div
                  className={cn(
                    "grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3",
                  )}
                >
                  {group.ordenes.map((orden) => (
                    <div
                      key={orden.id}
                      className={cn(
                        "bg-white/5 backdrop-blur-sm border rounded-lg p-3 hover:bg-white/10 transition-all"
                      )}
                      style={{ borderColor: `${getEstadoOrdenUi(orden.estado).chartColor}66` }}
                    >
                      <span
                        className={cn(
                          "font-bold block",
                          fontSize === "large" ? "text-xl" : "text-lg"
                        )}
                      >
                        #{orden.codigoOrden || orden.numeroOrden}
                      </span>
                      {showDispositivo && (
                        <p className="text-sm font-medium text-gray-200 mt-1">
                          {orden.dispositivo}
                        </p>
                      )}
                      {showMarca && orden.marca && (
                        <p className="text-xs text-gray-400">{orden.marca}</p>
                      )}
                      {showCliente && (
                        <p className="text-xs text-gray-400 mt-0.5">
                          {orden.clienteNombre.split(" ")[0]}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          /* ─── Grid mode with pagination ─── */
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {paginatedOrders.map((orden) => (
              <OrderCard
                key={orden.id}
                orden={orden}
                fontSize={fontSize}
                showDispositivo={showDispositivo}
                showMarca={showMarca}
                showCliente={showCliente}
              />
            ))}
          </div>
        )}

        {/* Pagination indicators */}
        {totalPages > 1 && (
          <div className="flex items-center justify-center gap-4 mt-6">
            <button aria-label="Página anterior"
              onClick={() => setCurrentPage((p) => Math.max(0, p - 1))}
              className="p-2 hover:bg-white/10 rounded-lg transition-colors disabled:opacity-30"
              disabled={currentPage === 0}
            >
              <ChevronLeft className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-2">
              {Array.from({ length: totalPages }, (_, i) => (
                <button
                  key={i}
                  onClick={() => setCurrentPage(i)}
                  aria-label={`Página ${i + 1}`}
                  aria-current={i === currentPage ? "page" : undefined}
                  className={cn(
                    "w-2.5 h-2.5 rounded-full transition-all",
                    i === currentPage
                      ? "bg-white scale-125"
                      : "bg-white/30 hover:bg-white/50"
                  )}
                />
              ))}
            </div>

            <button aria-label="Página siguiente"
              onClick={() => setCurrentPage((p) => Math.min(totalPages - 1, p + 1))}
              className="p-2 hover:bg-white/10 rounded-lg transition-colors disabled:opacity-30"
              disabled={currentPage === totalPages - 1}
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="fixed bottom-0 left-0 right-0 px-6 py-2 text-center text-xs text-gray-400 bg-gray-950/80 backdrop-blur-sm">
        Powered by STApp · {cuantos(ordenes.length, "orden activa", "órdenes activas")}
      </footer>
    </div>
  )
}
