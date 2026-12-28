"use client"

import useSWR from "swr"
import { Card } from "@/components/ui/card"
import { Package, Layers, DollarSign, TrendingUp, AlertTriangle } from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { AvisoExcluidos, prefijoAprox } from "@/components/inventario/aviso-valuacion"
import { AvisoNoCargo } from "@/components/inventario/aviso-no-cargo"
import { leerApi } from "@/lib/pedir-api"

interface Summary {
  totalArticulos: number
  totalStock: number
  /** null cuando el rol no puede ver costos de compra (hasInventarioAccess). */
  valorCosto: number | null
  valorVenta: number
  /** null junto con valorCosto: el margen lo devolvería por resta. */
  margenEstimado: number | null
  itemsBajoStock: number
  itemsSinStock: number
  truncated: boolean
  aproximado?: boolean
  excluidosSinCotizacion?: number
}

interface InventarioProveedorStatsProps {
  proveedorNombre: string
  proveedorId: string
  /** Escrituras de la categoría elegida (una categoría puede estar escrita de varias formas). */
  categorias?: string[]
  tipoDispositivo?: string
  bajoStock?: boolean
  refreshKey?: number
}

export function InventarioProveedorStats({
  proveedorNombre,
  proveedorId,
  categorias = [],
  tipoDispositivo,
  bajoStock,
  refreshKey = 0,
}: InventarioProveedorStatsProps) {
  const { formatPrice } = useCurrency()

  const params = new URLSearchParams({ proveedorId })
  for (const c of categorias) params.append("categoria", c)
  if (tipoDispositivo) params.append("tipoDispositivo", tipoDispositivo)
  if (bajoStock) params.append("bajoStock", "true")
  params.append("_r", refreshKey.toString())

  const { data, error, isLoading, mutate } = useSWR<Summary>(
    `/api/inventario/summary?${params.toString()}`,
    leerApi,
    { revalidateOnFocus: false }
  )

  if (error && !isLoading) {
    return <AvisoNoCargo que={`las métricas de ${proveedorNombre}`} onReintentar={() => mutate()} />
  }

  if (isLoading || !data) {
    return (
      <Card className="p-3 bg-muted/30">
        <div className="text-xs text-muted-foreground">
          Calculando métricas de {proveedorNombre}...
        </div>
      </Card>
    )
  }

  const stats: { label: string; value: string; icon: React.ReactNode; color?: string }[] = [
    {
      label: "Artículos",
      value: data.totalArticulos.toLocaleString("es-AR"),
      icon: <Package className="h-4 w-4" />,
    },
    {
      label: "Unidades en stock",
      value: data.totalStock.toLocaleString("es-AR"),
      icon: <Layers className="h-4 w-4" />,
    },
    // Se omite en vez de mostrar "$0" cuando el rol no puede ver costos.
    ...(data.valorCosto === null
      ? []
      : [{
          label: "Valor a costo",
          value: `${prefijoAprox(data.aproximado)}${formatPrice(data.valorCosto)}`,
          icon: <DollarSign className="h-4 w-4" />,
        }]),
    {
      label: "Valor a venta",
      value: `${prefijoAprox(data.aproximado)}${formatPrice(data.valorVenta)}`,
      icon: <TrendingUp className="h-4 w-4" />,
      color: "text-success-text",
    },
  ]

  return (
    <Card className="p-3">
      <div className="flex items-center justify-between mb-2">
        <div className="text-sm font-medium">
          Métricas de <span className="text-primary">{proveedorNombre}</span>
        </div>
        {(data.itemsSinStock > 0 || data.itemsBajoStock > 0) && (
          <div className="flex items-center gap-1.5 text-xs text-warning-text">
            <AlertTriangle className="h-3.5 w-3.5" />
            {data.itemsSinStock > 0 && <span>{data.itemsSinStock} sin stock</span>}
            {data.itemsSinStock > 0 && data.itemsBajoStock > 0 && <span>·</span>}
            {data.itemsBajoStock > 0 && <span>{data.itemsBajoStock} bajo stock</span>}
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {stats.map((s) => (
          <div key={s.label} className="flex items-center gap-2">
            <div className="text-muted-foreground">{s.icon}</div>
            <div>
              <div className="text-xs text-muted-foreground uppercase tracking-wide">
                {s.label}
              </div>
              <div className={`text-sm font-semibold ${s.color || ""}`}>{s.value}</div>
            </div>
          </div>
        ))}
      </div>
      <AvisoExcluidos n={data.excluidosSinCotizacion} className="mt-2" />
      {data.truncated && (
        <div className="text-xs text-warning-text mt-2">
          Mostrando los primeros 10.000 ítems. Aplicá filtros adicionales para ver el total real.
        </div>
      )}
    </Card>
  )
}
