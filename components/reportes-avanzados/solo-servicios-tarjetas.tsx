"use client"

import { AlertTriangle, DollarSign, Package, Wrench } from "lucide-react"
import { StatCard } from "@/components/dashboard/stat-card"
import { useCurrency } from "@/contexts/currency-context"

export interface SoloServiciosData {
  servicios: number
  repuestosCobrados: number
  porMes: { mes: string; mesCompleto: string; servicios: number; repuestos: number }[]
  /** Costo y ganancia: el servidor los manda solo a un ADMIN. */
  gananciaRepuestos?: number
  costoRepuestos?: number
  repuestosSinCosto?: number
}

interface SoloServiciosTarjetasProps {
  data: SoloServiciosData
  totalIngresos: number
  periodo: string
}

/** Tarjetas del resumen cuando el taller cuenta como ingreso solo los servicios (migración 457). */
export function SoloServiciosTarjetas({ data, totalIngresos, periodo }: SoloServiciosTarjetasProps) {
  const { formatPrice } = useCurrency()
  const sinCosto = data.repuestosSinCosto ?? 0
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard
          title="Ingresos por servicios"
          value={formatPrice(data.servicios)}
          description={`Mano de obra · ${periodo.toLowerCase()}`}
          icon={Wrench}
          tone="success"
        />
        {data.gananciaRepuestos !== undefined ? (
          <StatCard
            title="Ganancia en repuestos"
            value={formatPrice(data.gananciaRepuestos)}
            description={`Repuestos cobrados: ${formatPrice(data.repuestosCobrados)}`}
            icon={Package}
            tone="info"
          />
        ) : (
          <StatCard
            title="Repuestos cobrados"
            value={formatPrice(data.repuestosCobrados)}
            description="No cuentan como ingreso"
            icon={Package}
            tone="info"
          />
        )}
        <StatCard
          title="Total con repuestos"
          value={formatPrice(totalIngresos)}
          description="Servicios y repuestos cobrados"
          icon={DollarSign}
          tone="default"
        />
      </div>
      {sinCosto > 0 && (
        <p role="status" className="flex items-start gap-1.5 rounded-md border border-warning/30 bg-warning-50 px-3 py-2 text-sm text-warning-700 dark:bg-warning/10 dark:text-warning-500">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {sinCosto === 1
              ? "Hay 1 repuesto cobrado sin costo cargado: no se cuenta como ganancia."
              : `Hay ${sinCosto} repuestos cobrados sin costo cargado: no se cuentan como ganancia.`}
          </span>
        </p>
      )}
    </div>
  )
}
