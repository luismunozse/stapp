"use client"

import { useState } from "react"
import useSWR from "swr"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { PaymentStatusBadge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { EmptyState } from "@/components/ui/empty-state"
import { DollarSign, CheckCircle2 } from "lucide-react"
import { CobrarMultipleDialog } from "@/components/ordenes/cobrar-multiple-dialog"
import { useCurrency } from "@/contexts/currency-context"
import { usePuedeCobrar } from "@/hooks/use-puede-cobrar"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"

interface OrdenPendiente {
  id: string
  numeroOrden: number
  codigoOrden?: string
  dispositivo: string
  pendiente: number
  estadoCobro: string
}

interface Props {
  clienteId: string
  clienteNombre: string
  onCobrado?: () => void
}

export function ClienteOrdenesPendientes({ clienteId, clienteNombre, onCobrado }: Props) {
  const { formatPrice } = useCurrency()
  const puedeCobrar = usePuedeCobrar()
  const [showCobrar, setShowCobrar] = useState(false)
  const { data, error, mutate } = useSWR<OrdenPendiente[]>(
    `/api/clientes/${clienteId}/ordenes-pendientes`, leerApi, { revalidateOnFocus: false }
  )

  const ordenes = data || []
  const totalPendiente = ordenes.reduce((acc, o) => acc + (o.pendiente || 0), 0)

  return (
    <Card>
      {/* Phones: title on its own line and a full-width button — side by side
          the title broke into three lines */}
      <CardHeader className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between">
        <CardTitle className="text-base">Órdenes pendientes de cobro</CardTitle>
        {ordenes.length > 0 && puedeCobrar && (
          <Button size="sm" onClick={() => setShowCobrar(true)} className="gap-1.5">
            <DollarSign className="h-4 w-4" /> Cobrar todo ({formatPrice(totalPendiente)})
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {error && !data ? (
          <ErrorDeCarga que="las órdenes pendientes" error={error} onReintentar={() => mutate()} />
        ) : !data ? (
          <div className="space-y-2" role="status" aria-label="Cargando las órdenes pendientes">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : ordenes.length === 0 ? (
          <EmptyState icon={CheckCircle2} title="Sin deuda pendiente" variant="default" />
        ) : (
          <div className="space-y-2">
            {ordenes.map((o) => (
              <div key={o.id} className="flex items-center justify-between p-3 bg-muted/50 rounded-lg">
                <div className="min-w-0">
                  <div className="font-medium text-sm">#{o.numeroOrden} · {o.dispositivo}</div>
                  <PaymentStatusBadge status={o.estadoCobro} showIcon={false} className="text-xs mt-0.5" />
                </div>
                <div className="font-semibold tabular-nums text-destructive-text">{formatPrice(o.pendiente)}</div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      {showCobrar && (
        <CobrarMultipleDialog
          open={showCobrar}
          onOpenChange={(o) => !o && setShowCobrar(false)}
          clienteId={clienteId}
          clienteNombre={clienteNombre}
          onSuccess={() => { setShowCobrar(false); mutate(); onCobrado?.() }}
        />
      )}
    </Card>
  )
}
