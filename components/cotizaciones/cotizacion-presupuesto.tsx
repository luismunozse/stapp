"use client"

/**
 * Multimoneda S7: la cotización de un presupuesto con líneas en divisa y "Cambiar cotización"
 * (REQ-5.3). No muestra nada si el presupuesto está todo en moneda local.
 */
import { ArrowLeftRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useCurrency } from "@/contexts/currency-context"
import { CambiarCotizacionDialog } from "@/components/ordenes/cotizacion-orden"
import { cotizacionDePresupuesto, puedeRecotizar } from "@/lib/currency/presupuesto-divisa"

type Presupuesto = Parameters<typeof puedeRecotizar>[0]

interface CotizacionPresupuestoProps {
  presupuesto: Presupuesto
  /** El usuario puede modificar este presupuesto. */
  editable: boolean
  onCambiar: () => void
}

export function CotizacionPresupuesto({ presupuesto, editable, onCambiar }: CotizacionPresupuestoProps) {
  const { formatPrice } = useCurrency()
  const cotizacion = cotizacionDePresupuesto(presupuesto)
  if (!cotizacion) return null

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
      <span>
        Cotización: <strong className="text-foreground">{cotizacion.moneda} {formatPrice(cotizacion.tipoCambio)}</strong>
      </span>
      {editable && puedeRecotizar(presupuesto) && (
        <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={onCambiar}>
          Cambiar cotización
        </Button>
      )}
    </div>
  )
}

interface CambiarCotizacionPresupuestoProps {
  presupuestoId: string
  onClose: () => void
  onCambiada: () => void | Promise<void>
}

export function CambiarCotizacionPresupuesto({ presupuestoId, onClose, onCambiada }: CambiarCotizacionPresupuestoProps) {
  return (
    <CambiarCotizacionDialog
      url={`/api/cotizaciones/${presupuestoId}/cotizacion-cambio`}
      descripcion="Se recalculan las líneas en divisa desde su precio original y, con ellas, el total. Si ya lo compartiste, el cliente va a ver el total nuevo en el mismo link."
      onClose={onClose}
      onCambiada={onCambiada}
    />
  )
}
