"use client"

import { useCurrency } from "@/contexts/currency-context"
import type { OrdenServicio } from "@/types"

interface PrecioOrdenProps {
  orden: Pick<OrdenServicio, "presupuesto" | "costoFinal">
  /** En una línea, con la etiqueta adelante (tarjeta del celular). */
  enLinea?: boolean
}

/**
 * Precio de una orden en la lista. Con precio final muestra ese, porque es el que cierra
 * con "Debe"; el presupuesto queda debajo si era otro.
 */
export function PrecioOrden({ orden, enLinea = false }: PrecioOrdenProps) {
  const { formatPrice } = useCurrency()
  const final = Number(orden.costoFinal ?? 0)
  const presupuesto = Number(orden.presupuesto ?? 0)

  if (final <= 0 && presupuesto <= 0) return enLinea ? null : <span className="text-muted-foreground">-</span>

  const etiqueta = final > 0 ? "Precio final" : "Presupuesto"
  const monto = formatPrice(final > 0 ? final : presupuesto)
  if (enLinea) {
    return (
      <span>
        {etiqueta} <span className="font-medium text-foreground tabular-nums">{monto}</span>
      </span>
    )
  }
  return (
    <div className="tabular-nums">
      <div className="font-medium">{monto}</div>
      {final > 0 && <div className="text-xs text-muted-foreground">Precio final</div>}
      {final > 0 && presupuesto > 0 && presupuesto !== final && (
        <div className="text-xs text-muted-foreground">Presupuesto {formatPrice(presupuesto)}</div>
      )}
    </div>
  )
}
