"use client"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { LockOpen, Lock } from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { formatTimeValue } from "@/lib/timezone"
import { AroCarga } from "@/components/ui/spinner"

export interface SesionInfo {
  id: string
  sucursal?: string | null
  saldoInicial: number
  openedAt: string
  usuarioApertura?: { id: string; nombre: string } | null
}

interface CajaSessionBannerProps {
  sesion: SesionInfo | null
  /** Con varias cajas abiertas, cada franja dice de qué sucursal es. */
  nombrarSucursal?: boolean
  loading?: boolean
  onAbrir: () => void
  onCerrar: () => void
}

export function CajaSessionBanner({ sesion, nombrarSucursal = false, loading, onAbrir, onCerrar }: CajaSessionBannerProps) {
  const { formatPrice, timezone } = useCurrency()

  if (loading) {
    return (
      <div className="flex items-center justify-center p-3 rounded-lg bg-muted">
        <AroCarga className="h-4 w-4 mr-2" />
        <span className="text-sm">Cargando estado de caja...</span>
      </div>
    )
  }

  if (!sesion) {
    return (
      <div className="flex flex-row items-center justify-between gap-3 p-3 sm:p-4 rounded-lg border-2 border-warning/40 dark:border-warning/30 bg-warning-50 dark:bg-warning/10">
        <div className="flex min-w-0 items-center gap-3">
          <div className="hidden sm:block p-2 rounded-full bg-warning-100 dark:bg-warning/20">
            <Lock className="h-5 w-5 text-warning-text" />
          </div>
          <div>
            <span className="font-semibold text-warning-text">Caja cerrada</span>
            <p className="hidden sm:block text-xs text-warning-text">Abrí la caja para registrar movimientos del día</p>
          </div>
        </div>
        <Button onClick={onAbrir} size="sm" className="shrink-0 sm:h-10 sm:px-4">
          <LockOpen className="mr-2 h-4 w-4" />
          Abrir caja
        </Button>
      </div>
    )
  }

  // Formatear en la zona horaria de la organización (no la del entorno, que en
  // SSR/Vercel es UTC y mostraba la hora +3h). Ver lib/timezone.ts.
  const horaApertura = formatTimeValue(sesion.openedAt, timezone)

  return (
    <div className="flex flex-row items-center justify-between gap-3 p-3 sm:p-4 rounded-lg border-2 border-success/30 bg-success-50 dark:bg-success/15 dark:border-success/20">
      <div className="flex min-w-0 items-center gap-3">
        <LockOpen className="h-5 w-5 shrink-0 text-success-text" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium">
              {nombrarSucursal && sesion.sucursal ? `Caja abierta en ${sesion.sucursal}` : "Caja abierta"}
            </span>
            <Badge variant="outline" className="text-success-text border-success-200">
              Desde {horaApertura}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Saldo inicial: {formatPrice(sesion.saldoInicial)}
            {sesion.usuarioApertura && ` · ${sesion.usuarioApertura.nombre}`}
          </p>
        </div>
      </div>
      <Button variant="outline" onClick={onCerrar} size="sm" className="shrink-0 sm:h-10 sm:px-4">
        <Lock className="mr-2 h-4 w-4" />
        Cerrar caja
      </Button>
    </div>
  )
}
