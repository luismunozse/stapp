"use client"

import { useEffect, useState } from "react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { porcentajeDeGanancia, precioConGanancia } from "@/lib/ordenes/ganancia-repuesto"

interface PrecioVentaRepuestoProps {
  id: string
  etiqueta?: string
  ayuda?: string
  /** Precio tal como se está escribiendo. */
  venta: string
  onVentaChange: (venta: string) => void
  /** Costo unitario en la misma moneda que el precio. null = no se conoce o el rol no lo puede ver. */
  costo: number | null
  disabled?: boolean
}

/**
 * Precio de venta de un repuesto y su ganancia sobre el costo, atados: se
 * escribe uno y se calcula el otro. Si se eligió el porcentaje y después cambia
 * el costo, el precio lo sigue. Sin costo, queda solo el precio.
 */
export function PrecioVentaRepuesto({ id, etiqueta = "Precio de venta", ayuda, venta, onVentaChange, costo, disabled }: PrecioVentaRepuestoProps) {
  // null = manda el precio y el porcentaje se calcula.
  const [porcentaje, setPorcentaje] = useState<string | null>(null)
  const conCosto = costo !== null && costo > 0
  const calculado = venta.trim() ? porcentajeDeGanancia(costo, parseFloat(venta)) : null

  const aplicar = (texto: string) => {
    const n = parseFloat(texto)
    if (conCosto && Number.isFinite(n)) onVentaChange(String(precioConGanancia(costo, n)))
  }

  useEffect(() => {
    if (porcentaje !== null) aplicar(porcentaje)
    // Solo cuando cambia el costo: escribir el porcentaje ya aplica por su cuenta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [costo])

  return (
    <>
      <div>
        <Label htmlFor={id} className="text-xs">{etiqueta}</Label>
        <Input
          id={id}
          type="number"
          min="0"
          step="0.01"
          placeholder="0.00"
          value={venta}
          disabled={disabled}
          onChange={(e) => {
            setPorcentaje(null)
            onVentaChange(e.target.value)
          }}
        />
        {ayuda && <p className="mt-1 text-xs text-muted-foreground">{ayuda}</p>}
      </div>
      {conCosto && (
        <div>
          <Label htmlFor={`${id}-ganancia`} className="text-xs">Ganancia sobre el costo (%)</Label>
          <Input
            id={`${id}-ganancia`}
            type="number"
            step="0.1"
            placeholder="0"
            value={porcentaje ?? (calculado === null ? "" : String(calculado))}
            disabled={disabled}
            onChange={(e) => {
              setPorcentaje(e.target.value)
              aplicar(e.target.value)
            }}
          />
        </div>
      )}
    </>
  )
}
