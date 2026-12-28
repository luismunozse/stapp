"use client"

import { useState } from "react"
import useSWR from "swr"
import { Package, DollarSign, TrendingUp, AlertCircle, AlertTriangle, Wallet, ChevronDown, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { useCurrency } from "@/contexts/currency-context"
import { AvisoExcluidos, prefijoAprox } from "@/components/inventario/aviso-valuacion"
import { AvisoNoCargo } from "@/components/inventario/aviso-no-cargo"
import { leerApi } from "@/lib/pedir-api"
import { cn } from "@/lib/utils"

interface InventarioStatsData {
  totalSkus: number
  /** null cuando el rol no puede ver costos de compra (hasInventarioAccess). */
  valorCosto: number | null
  valorVenta: number
  sinStock: number
  bajoStock: number
  /** null cuando el rol no puede ver costos de compra: es costo de reposición. */
  valorEnRiesgo: number | null
  /** Algún total incluye ítems en divisa convertidos a local. */
  aproximado?: boolean
  excluidosSinCotizacion?: number
  /** Ítems sin costo o con costo de relleno; null si el rol no ve costos. */
  costoPorRevisar?: number | null
}

interface InventarioStatsProps {
  // Permite que el padre reciba clicks en cada card y aplique filtros
  onFilterSinStock?: () => void
  onFilterBajoStock?: () => void
  onFilterCostoRevisar?: () => void
  // Trigger de refresh cuando cambia el inventario (mismo refreshKey de la lista)
  refreshKey?: number
}

interface Indicador {
  title: string
  value: string
  icon: LucideIcon
  tono?: string
  description: string
  descriptionClass?: string
  onClick?: () => void
}

export function InventarioStats({ onFilterSinStock, onFilterBajoStock, onFilterCostoRevisar, refreshKey = 0 }: InventarioStatsProps) {
  const { formatPrice } = useCurrency()
  const [todosEnMovil, setTodosEnMovil] = useState(false)
  const { data, error, isLoading, mutate } = useSWR<InventarioStatsData>(
    `/api/inventario/stats?_r=${refreshKey}`,
    leerApi,
    { revalidateOnFocus: false, dedupingInterval: 5000, keepPreviousData: true }
  )

  if (error && !data && !isLoading) {
    return <AvisoNoCargo que="los indicadores del inventario" onReintentar={() => mutate()} />
  }

  // El servidor devuelve null en las métricas de costo cuando el rol no puede
  // verlas. Se ocultan las cards en vez de pintar "$0", que se leería como un
  // inventario sin valor. Mientras carga todavía no se sabe: se mantienen.
  const costosOcultos = !!data && data.valorCosto === null
  // Con costos sin cargar o de relleno el valor a costo sale de menos: se avisa
  // en la misma card y un click lleva a la revisión.
  const porRevisar = data?.costoPorRevisar ?? 0
  const cantidad = (n: number | undefined) => (data ? (n ?? 0).toLocaleString("es-AR") : "—")
  const importe = (n: number | null | undefined) => (data ? `${prefijoAprox(data.aproximado)}${formatPrice(n ?? 0)}` : "—")

  const valorAVenta: Indicador = {
    title: "Valor a venta",
    value: importe(data?.valorVenta),
    icon: TrendingUp,
    description: "Potencial de venta",
  }

  // Los que piden hacer algo van primero y son los únicos a la vista en el celular.
  const principales: Indicador[] = [
    {
      title: "Sin stock",
      value: cantidad(data?.sinStock),
      icon: AlertCircle,
      tono: data?.sinStock ? "text-destructive-text" : undefined,
      description: "Ítems en cero",
      onClick: onFilterSinStock,
    },
    {
      title: "Bajo stock",
      value: cantidad(data?.bajoStock),
      icon: AlertTriangle,
      tono: data?.bajoStock ? "text-warning-text" : undefined,
      description: "Bajo del mínimo",
      onClick: onFilterBajoStock,
    },
    costosOcultos
      ? valorAVenta
      : {
          title: "Valor a costo",
          value: importe(data?.valorCosto),
          icon: DollarSign,
          description: porRevisar > 0
            ? `${porRevisar} ${porRevisar === 1 ? "costo" : "costos"} por revisar`
            : "Inversión inmovilizada",
          descriptionClass: porRevisar > 0 ? "text-warning-text" : undefined,
          onClick: porRevisar > 0 ? onFilterCostoRevisar : undefined,
        },
  ]
  const resto: Indicador[] = [
    ...(costosOcultos ? [] : [
      valorAVenta,
      { title: "Valor en riesgo", value: importe(data?.valorEnRiesgo), icon: Wallet, description: "Costo de reposición" },
    ]),
    { title: "Ítems activos", value: cantidad(data?.totalSkus), icon: Package, description: "En el inventario" },
  ]

  return (
    <div className="space-y-1.5 sm:space-y-2">
      {error && data && <ErrorDeCarga que="los indicadores" error={error} conDatos onReintentar={() => mutate()} />}
      {/* En el celular el valor necesita más ancho que las dos cantidades. */}
      <div className={cn("grid grid-cols-[1fr_1fr_1.6fr] gap-2 sm:grid-cols-3 sm:gap-3", costosOcultos ? "lg:grid-cols-4" : "lg:grid-cols-6")}>
        {principales.map((i) => <TarjetaIndicador key={i.title} {...i} />)}
        {resto.map((i) => (
          <TarjetaIndicador key={i.title} {...i} className={cn("max-sm:col-span-3", !todosEnMovil && "max-sm:hidden")} />
        ))}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="w-full gap-1.5 text-xs text-muted-foreground sm:hidden"
        aria-expanded={todosEnMovil}
        onClick={() => setTodosEnMovil((v) => !v)}
      >
        {todosEnMovil ? "Menos indicadores" : "Más indicadores"}
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", todosEnMovil && "rotate-180")} />
      </Button>
      <AvisoExcluidos n={data?.excluidosSinCotizacion} />
    </div>
  )
}

function TarjetaIndicador({ title, value, icon: Icon, tono, description, descriptionClass, onClick, className }: Indicador & { className?: string }) {
  const contenido = (
    <>
      <span className="flex items-center justify-between gap-1">
        <span className="truncate text-xs font-medium text-muted-foreground">{title}</span>
        <Icon className={cn("h-3.5 w-3.5 shrink-0", tono ?? "text-muted-foreground")} aria-hidden />
      </span>
      <span className={cn("mt-1 block truncate text-sm font-bold tabular-nums sm:text-lg", tono ?? "text-foreground")}>{value}</span>
      <span className={cn("mt-0.5 block text-xs", descriptionClass ?? "text-muted-foreground max-sm:hidden")}>{description}</span>
    </>
  )
  const clase = cn("rounded-lg border bg-card p-2.5 text-left text-card-foreground shadow-sm sm:p-3", className)
  if (!onClick) return <div className={clase}>{contenido}</div>
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(clase, "transition-[box-shadow,border-color] hover:border-primary/50 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
    >
      {contenido}
    </button>
  )
}
