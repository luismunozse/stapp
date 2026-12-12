"use client"

import useSWR from "swr"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Package, DollarSign, TrendingUp, AlertCircle, AlertTriangle, Wallet } from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { AvisoExcluidos, prefijoAprox } from "@/components/inventario/aviso-valuacion"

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

const fetcher = (url: string) => fetch(url).then((res) => res.json())

export function InventarioStats({ onFilterSinStock, onFilterBajoStock, onFilterCostoRevisar, refreshKey = 0 }: InventarioStatsProps) {
  const { formatPrice } = useCurrency()
  const { data, isLoading } = useSWR<InventarioStatsData>(
    `/api/inventario/stats?_r=${refreshKey}`,
    fetcher,
    { revalidateOnFocus: false, dedupingInterval: 5000 }
  )

  // El servidor devuelve null en las métricas de costo cuando el rol no puede
  // verlas. Se ocultan las cards en vez de pintar "$0", que se leería como un
  // inventario sin valor. Mientras carga todavía no se sabe: se mantienen.
  const costosOcultos = !!data && data.valorCosto === null
  // Con costos sin cargar o de relleno el valor a costo sale de menos: se avisa
  // en la misma card y un click lleva a la revisión.
  const porRevisar = data?.costoPorRevisar ?? 0

  const cards = [
    {
      title: "SKUs activos",
      value: isLoading ? "—" : data?.totalSkus.toLocaleString() ?? "0",
      icon: Package,
      bgClass: "bg-blue-100 dark:bg-blue-950",
      colorClass: "text-blue-600 dark:text-blue-400",
      description: "Items en catálogo",
      onClick: undefined as (() => void) | undefined,
    },
    ...(costosOcultos ? [] : [{
      title: "Valor a costo",
      value: isLoading ? "—" : `${prefijoAprox(data?.aproximado)}${formatPrice(data?.valorCosto ?? 0)}`,
      icon: DollarSign,
      bgClass: "bg-emerald-100 dark:bg-emerald-950",
      colorClass: "text-emerald-600 dark:text-emerald-400",
      description: porRevisar > 0
        ? `${porRevisar} ${porRevisar === 1 ? "costo" : "costos"} por revisar`
        : "Inversión inmovilizada",
      descriptionClass: porRevisar > 0 ? "text-amber-600 dark:text-amber-400" : undefined,
      onClick: porRevisar > 0 ? onFilterCostoRevisar : undefined,
    }]),
    {
      title: "Valor a venta",
      value: isLoading ? "—" : `${prefijoAprox(data?.aproximado)}${formatPrice(data?.valorVenta ?? 0)}`,
      icon: TrendingUp,
      bgClass: "bg-violet-100 dark:bg-violet-950",
      colorClass: "text-violet-600 dark:text-violet-400",
      description: "Potencial de venta",
      onClick: undefined as (() => void) | undefined,
    },
    {
      title: "Sin stock",
      value: isLoading ? "—" : (data?.sinStock ?? 0).toString(),
      icon: AlertCircle,
      bgClass: "bg-red-100 dark:bg-red-950",
      colorClass: "text-red-600 dark:text-red-400",
      description: "Items en cero",
      onClick: onFilterSinStock,
    },
    {
      title: "Bajo stock",
      value: isLoading ? "—" : (data?.bajoStock ?? 0).toString(),
      icon: AlertTriangle,
      bgClass: "bg-amber-100 dark:bg-amber-950",
      colorClass: "text-amber-600 dark:text-amber-400",
      description: "Bajo del mínimo",
      onClick: onFilterBajoStock,
    },
    ...(costosOcultos ? [] : [{
      title: "Valor en riesgo",
      value: isLoading ? "—" : `${prefijoAprox(data?.aproximado)}${formatPrice(data?.valorEnRiesgo ?? 0)}`,
      icon: Wallet,
      bgClass: "bg-orange-100 dark:bg-orange-950",
      colorClass: "text-orange-600 dark:text-orange-400",
      description: "Costo de reposición",
      onClick: undefined as (() => void) | undefined,
    }]),
  ]

  return (
    <div className="space-y-1">
    {/* Phones: one horizontally scrollable row of compact tiles instead of three stacked rows. */}
    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 scroll-px-4 snap-x scrollbar-hide sm:mx-0 sm:grid sm:gap-3 sm:overflow-visible sm:px-0 sm:grid-cols-3 lg:grid-cols-6">
      {cards.map((card) => {
        const Icon = card.icon
        const clickable = !!card.onClick
        return (
          <Card
            key={card.title}
            className={`max-sm:min-w-[8.5rem] max-sm:shrink-0 max-sm:snap-start transition-shadow hover:shadow-md ${clickable ? "cursor-pointer hover:border-primary/50" : ""}`}
            onClick={card.onClick}
          >
            <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3 pb-1 max-sm:px-2.5 max-sm:pt-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">
                {card.title}
              </CardTitle>
              <div className={`p-1.5 rounded-lg max-sm:p-1 ${card.bgClass}`}>
                <Icon className={`h-3.5 w-3.5 ${card.colorClass}`} />
              </div>
            </CardHeader>
            <CardContent className="p-3 pt-0 max-sm:px-2.5 max-sm:pb-2">
              <div className="text-base sm:text-lg font-bold text-foreground truncate">
                {card.value}
              </div>
              <p className={`text-xs mt-0.5 max-sm:hidden ${"descriptionClass" in card && card.descriptionClass ? card.descriptionClass : "text-muted-foreground"}`}>
                {card.description}
              </p>
            </CardContent>
          </Card>
        )
      })}
    </div>
    <AvisoExcluidos n={data?.excluidosSinCotizacion} />
    </div>
  )
}
