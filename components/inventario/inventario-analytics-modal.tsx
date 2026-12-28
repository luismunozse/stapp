"use client"

import { useCallback, useEffect, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useCurrency } from "@/contexts/currency-context"
import { Package, TrendingUp, TrendingDown, Clock, AlertTriangle } from "lucide-react"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"

interface AnalyticsData {
  ventasUlt30d: number
  ventasUlt90d: number
  promedioDiario30: number
  promedioDiario90: number
  diasDeStockRestantes: number
  ultimaVenta: string | null
  sinMovimientoDias: number
  disponible: number
  stockReservado: number
  puntoReorden: number | null
  /** null cuando el rol no puede ver costos de compra (hasInventarioAccess):
   *  se calcula como stock × precio_compra. */
  valorStock: number | null
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  inventarioId: string
  inventarioNombre: string
}

export function InventarioAnalyticsModal({ open, onOpenChange, inventarioId, inventarioNombre }: Props) {
  const [data, setData] = useState<AnalyticsData | null>(null)
  const [loading, setLoading] = useState(true)
  const { formatPrice, formatDate } = useCurrency()

  const [error, setError] = useState<unknown>(null)

  const cargar = useCallback(() => {
    setLoading(true)
    setError(null)
    leerApi(`/api/inventario/${inventarioId}/analytics`)
      .then((d) => setData(d))
      .catch((err) => {
        setData(null)
        setError(err)
      })
      .finally(() => setLoading(false))
  }, [inventarioId])

  useEffect(() => {
    if (open) cargar()
  }, [open, cargar])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <TrendingUp className="h-4 w-4" />
            Análisis de {inventarioNombre}
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-8">
            <AroCarga className="h-6 w-6 text-primary" />
          </div>
        ) : !data ? (
          <ErrorDeCarga que="el análisis" error={error} onReintentar={cargar} />
        ) : (
          <div className="space-y-4">
            {/* Ventas */}
            <div className="grid grid-cols-2 gap-3">
              <StatCard
                label="Ventas 30 días"
                value={`${data.ventasUlt30d} u.`}
                sub={`~${data.promedioDiario30}/día`}
                icon={<TrendingUp className="h-4 w-4 text-muted-foreground" />}
              />
              <StatCard
                label="Ventas 90 días"
                value={`${data.ventasUlt90d} u.`}
                sub={`~${data.promedioDiario90}/día`}
                icon={<TrendingUp className="h-4 w-4 text-muted-foreground" />}
              />
            </div>

            {/* Stock */}
            <div className="grid grid-cols-2 gap-3">
              <StatCard
                label="Días de stock"
                value={data.diasDeStockRestantes >= 999 ? "∞" : `${data.diasDeStockRestantes}d`}
                sub={data.diasDeStockRestantes < 14 && data.diasDeStockRestantes < 999 ? "Queda poco" : undefined}
                icon={<Package className="h-4 w-4 text-muted-foreground" />}
                warn={data.diasDeStockRestantes < 14 && data.diasDeStockRestantes < 999}
              />
              <StatCard
                label="Disponible"
                value={`${data.disponible}`}
                sub={data.stockReservado > 0 ? `${data.stockReservado} reservado` : undefined}
                icon={<Package className="h-4 w-4 text-muted-foreground" />}
              />
            </div>

            {/* Last sale + idle */}
            <div className="grid grid-cols-2 gap-3">
              <StatCard
                label="Última venta"
                value={data.ultimaVenta ? formatDate(data.ultimaVenta) : "Nunca"}
                icon={<Clock className="h-4 w-4 text-muted-foreground" />}
              />
              <StatCard
                label="Sin movimiento"
                value={data.sinMovimientoDias >= 999 ? "Nunca vendido" : `${data.sinMovimientoDias}d`}
                icon={<TrendingDown className="h-4 w-4 text-muted-foreground" />}
                warn={data.sinMovimientoDias >= 90 && data.sinMovimientoDias < 999}
              />
            </div>

            {/* Extra info */}
            <div className="rounded-lg bg-muted/50 p-3 space-y-1.5">
              {data.valorStock !== null && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Valor en stock</span>
                  <span className="font-medium">{formatPrice(data.valorStock)}</span>
                </div>
              )}
              {data.puntoReorden != null && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Punto de reorden</span>
                  <span className="font-medium flex items-center gap-1">
                    {data.disponible <= data.puntoReorden && (
                      <AlertTriangle className="h-3.5 w-3.5 text-warning-text" />
                    )}
                    {data.puntoReorden} u.
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function StatCard({ label, value, sub, icon, warn }: {
  label: string
  value: string
  sub?: string
  icon: React.ReactNode
  warn?: boolean
}) {
  return (
    <div className={`rounded-lg border p-3 ${warn ? "border-warning/40 bg-warning/5" : ""}`}>
      <div className="flex items-center gap-1.5 mb-1">
        {icon}
        <span className="text-xs text-muted-foreground">{label}</span>
      </div>
      <div className="text-lg font-bold leading-tight">{value}</div>
      {sub && <div className="text-xs text-muted-foreground mt-0.5">{sub}</div>}
    </div>
  )
}
