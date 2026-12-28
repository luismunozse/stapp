"use client"

import { useState, useEffect, useCallback } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { IconButton } from "@/components/ui/icon-button"
import { useCurrency } from "@/contexts/currency-context"
import {
  ArrowUp,
  ArrowDown,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
} from "lucide-react"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { pedirApi } from "@/lib/pedir-api"
import { cuantos } from "@/lib/ordenes/cuantos"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type TipoMovimiento = "ENTRADA" | "SALIDA" | "AJUSTE" | "VENTA" | "DEVOLUCION" | "ANULACION"

interface Movimiento {
  id: string
  inventarioId: string
  tipo: TipoMovimiento
  cantidad: number
  stockAnterior: number
  stockPosterior: number
  referenciaId: string | null
  referenciaTipo: string | null
  observaciones: string | null
  usuario: { id: string; nombre: string } | null
  createdAt: string
}

interface MovimientosResponse {
  data: Movimiento[]
  total: number
  page: number
  limit: number
  totalPages: number
}

interface MovimientosHistorialProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  inventarioId: string
  inventarioNombre: string
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const LIMIT = 20

const tipoConfig: Record<
  TipoMovimiento,
  { label: string; color: string; icon: typeof ArrowUp; prefix: string }
> = {
  ENTRADA: {
    label: "Entrada",
    color: "border-transparent bg-success/15 text-success-text hover:bg-success/15",
    icon: ArrowUp,
    prefix: "+",
  },
  DEVOLUCION: {
    label: "Devolución",
    color: "border-transparent bg-success/15 text-success-text hover:bg-success/15",
    icon: ArrowUp,
    prefix: "+",
  },
  SALIDA: {
    label: "Salida",
    color: "border-transparent bg-destructive/15 text-destructive-text hover:bg-destructive/15",
    icon: ArrowDown,
    prefix: "-",
  },
  VENTA: {
    label: "Venta",
    color: "border-transparent bg-destructive/15 text-destructive-text hover:bg-destructive/15",
    icon: ArrowDown,
    prefix: "-",
  },
  AJUSTE: {
    label: "Ajuste",
    color: "border-transparent bg-info/15 text-info-text hover:bg-info/15",
    icon: RefreshCw,
    prefix: "",
  },
  ANULACION: {
    label: "Anulación",
    color: "border-transparent bg-warning/15 text-warning-text hover:bg-warning/15",
    icon: RefreshCw,
    prefix: "",
  },
}

/** Una salida por cambio en garantía no es una venta ni una salida cualquiera (445). */
function etiquetaMovimiento(m: Pick<Movimiento, "tipo" | "referenciaTipo">, porDefecto: string): string {
  return m.referenciaTipo === "CAMBIO_GARANTIA" ? "Cambio por garantía" : porDefecto
}

function getQuantityPrefix(tipo: TipoMovimiento, cantidad: number): string {
  const cfg = tipoConfig[tipo]
  if (cfg.prefix) return cfg.prefix
  // For AJUSTE / ANULACION, derive from sign
  return cantidad >= 0 ? "+" : ""
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function MovimientosHistorial({
  open,
  onOpenChange,
  inventarioId,
  inventarioNombre,
}: MovimientosHistorialProps) {
  const { formatDateTime } = useCurrency()

  const [movimientos, setMovimientos] = useState<Movimiento[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [total, setTotal] = useState(0)

  const fetchMovimientos = useCallback(
    async (targetPage: number) => {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams({
          page: targetPage.toString(),
          limit: LIMIT.toString(),
        })

        const res = await pedirApi(
          `/api/inventario/${inventarioId}/movimientos?${params.toString()}`,
          { cache: "no-store" },
          "No pudimos cargar los movimientos."
        )
        const data: MovimientosResponse = await res.json()

        setMovimientos(data.data)
        setTotalPages(data.totalPages)
        setTotal(data.total)
      } catch (err) {
        setError(err)
        setMovimientos([])
      } finally {
        setLoading(false)
      }
    },
    [inventarioId]
  )

  // Fetch when dialog opens or page changes
  useEffect(() => {
    if (open) {
      fetchMovimientos(page)
    } else {
      // Reset state when dialog closes
      setPage(1)
      setMovimientos([])
      setTotal(0)
      setTotalPages(1)
    }
  }, [open, page, fetchMovimientos])

  const handlePrevPage = () => {
    if (page > 1) setPage((p) => p - 1)
  }

  const handleNextPage = () => {
    if (page < totalPages) setPage((p) => p + 1)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[80vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>
            Historial de movimientos - {inventarioNombre}
          </DialogTitle>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto min-h-0">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <AroCarga className="h-5 w-5 text-muted-foreground" />
              <span className="ml-2 text-muted-foreground">Cargando movimientos...</span>
            </div>
          ) : error != null ? (
            <ErrorDeCarga que="los movimientos" error={error} onReintentar={() => fetchMovimientos(page)} />
          ) : movimientos.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">
              No hay movimientos registrados
            </div>
          ) : (
            <div className="relative space-y-0">
              {/* Timeline line */}
              <div className="absolute left-[19px] top-3 bottom-3 w-px bg-border" />

              {movimientos.map((mov) => {
                const cfg = tipoConfig[mov.tipo]
                const Icon = cfg.icon
                const prefix = getQuantityPrefix(mov.tipo, mov.cantidad)

                return (
                  <div key={mov.id} className="relative flex gap-4 py-3">
                    {/* Timeline dot */}
                    <div className="relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border bg-card">
                      <Icon className="h-4 w-4 text-muted-foreground" />
                    </div>

                    {/* Content */}
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge className={cfg.color}>{etiquetaMovimiento(mov, cfg.label)}</Badge>
                        <span className="font-semibold text-sm">
                          {prefix}{Math.abs(mov.cantidad)}
                        </span>
                        <span className="text-sm text-muted-foreground">
                          {mov.stockAnterior} &rarr; {mov.stockPosterior}
                        </span>
                      </div>

                      {mov.observaciones && (
                        <p className="text-sm text-muted-foreground">
                          {mov.observaciones}
                        </p>
                      )}

                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        {mov.usuario && <span>{mov.usuario.nombre}</span>}
                        {mov.usuario && <span>&middot;</span>}
                        <span>{formatDateTime(mov.createdAt)}</span>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Pagination */}
        {!loading && total > LIMIT && (
          <div className="flex items-center justify-between border-t pt-4">
            <span className="text-sm text-muted-foreground">
              Página {page} de {totalPages} ({cuantos(total, "movimiento", "movimientos")})
            </span>
            <div className="flex items-center gap-2">
              <IconButton
                label="Página anterior"
                variant="outline"
                onClick={handlePrevPage}
                disabled={page <= 1}
              >
                <ChevronLeft className="h-4 w-4" />
              </IconButton>
              <IconButton
                label="Página siguiente"
                variant="outline"
                onClick={handleNextPage}
                disabled={page >= totalPages}
              >
                <ChevronRight className="h-4 w-4" />
              </IconButton>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
