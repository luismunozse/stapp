"use client"

import { Button } from "@/components/ui/button"
import { useCurrency } from "@/contexts/currency-context"
import { formatDivisa } from "@/lib/currency/formato-divisa"
import { aplicarDescuento } from "@/lib/precios"

interface AvisoPrecioMayoristaProps {
  /** % del cliente (0 = no es mayorista: no muestra nada). */
  pct: number
  lista: number | null
  precio: number | null
  moneda?: "USD" | "EUR" | null
}

/** Explica por qué el precio de la línea no es el de lista. Si se lo cambió a mano, no dice nada. */
export function AvisoPrecioMayorista({ pct, lista, precio, moneda }: AvisoPrecioMayoristaProps) {
  const { formatPrice } = useCurrency()
  if (pct <= 0 || !lista || precio !== aplicarDescuento(lista, pct)) return null
  return (
    <p className="mt-1 text-xs text-muted-foreground">
      Con el {pct}% de este cliente mayorista. Precio de lista: {moneda ? formatDivisa(lista, moneda) : formatPrice(lista)}.
    </p>
  )
}

/** Presupuesto escrito a mano al que ya se le aplicó el descuento del cliente. */
export interface PresupuestoConDescuento {
  monto: number
  pct: number
}

interface SugerenciaMayoristaProps {
  pct: number
  monto: number | null | undefined
  aplicado: PresupuestoConDescuento | null
  onUsar: (nuevo: PresupuestoConDescuento) => void
}

/** Un precio escrito a mano no cambia solo: ofrece el que le corresponde al cliente mayorista. */
export function SugerenciaMayorista({ pct, monto, aplicado, onUsar }: SugerenciaMayoristaProps) {
  const { formatPrice } = useCurrency()
  if (pct <= 0 || !monto || !(monto > 0)) return null
  if (aplicado && aplicado.monto === monto && aplicado.pct === pct) {
    return <p className="mt-1 text-xs text-muted-foreground">Ya tiene el {pct}% de este cliente mayorista.</p>
  }
  const conDescuento = aplicarDescuento(monto, pct)
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <span>Cliente mayorista, con {pct}%: {formatPrice(conDescuento)}</span>
      <Button
        type="button"
        variant="link"
        size="sm"
        className="h-11 px-1 text-xs lg:h-6"
        aria-label={`Usar ${formatPrice(conDescuento)} como presupuesto`}
        onClick={() => onUsar({ monto: conDescuento, pct })}
      >
        Usar
      </Button>
    </p>
  )
}
