"use client"

/**
 * Multimoneda S6 en la orden: la cotización que usará una línea nueva en divisa y el aviso con la
 * conversión ("US$ 10 → $ 17.000"). Una sola cotización por orden: si ya hay líneas en divisa,
 * la de la orden; si no, la de hoy (la que la primera línea va a fijar).
 */
import { ArrowLeftRight, AlertTriangle } from "lucide-react"
import { useMoneda } from "@/hooks/use-moneda"
import { useCurrency } from "@/contexts/currency-context"
import { convertirALocal, unidadRedondeo, type MonedaExtranjera } from "@/lib/currency/convert"
import { formatDivisa } from "@/lib/currency/formato-divisa"
import { mensajeNoVendible, type MotivoNoVendible } from "@/lib/currency/venta-divisa"

export interface CotizacionLineaNueva {
  /** La función está habilitada en la organización. */
  habilitada: boolean
  monedaExtranjera: MonedaExtranjera | null
  /** Cotización a usar, o null si no hay. */
  tipoCambio: number | null
  /** true = la del documento (orden o presupuesto); false = la de hoy. */
  deLaOrden: boolean
  unidad: number
}

export function useCotizacionLineaNueva(tipoCambioOrden: number | null | undefined, hayLineasDivisa: boolean): CotizacionLineaNueva {
  const { config, tipoCambio } = useMoneda()
  const habilitada = config?.habilitada === true
  const unidad = config ? unidadRedondeo(config.redondeoConversion, config.monedaLocal) : 0
  const deLaOrden = hayLineasDivisa && typeof tipoCambioOrden === "number" && tipoCambioOrden > 0
  const tc = deLaOrden ? (tipoCambioOrden as number) : tipoCambio?.disponible ? tipoCambio.valor : null
  return {
    habilitada,
    monedaExtranjera: config?.monedaExtranjera ?? null,
    tipoCambio: habilitada ? tc : null,
    deLaOrden,
    unidad,
  }
}

/** Por qué un ítem en `moneda` no puede entrar en la orden, o null si puede. */
export function motivoBloqueoDivisa(moneda: MonedaExtranjera | null | undefined, c: CotizacionLineaNueva): MotivoNoVendible | null {
  if (!moneda) return null
  if (!c.habilitada) return "DESHABILITADA"
  if (moneda !== c.monedaExtranjera) return "OTRA_DIVISA"
  if (c.tipoCambio == null) return "SIN_COTIZACION"
  return null
}

interface AvisoConversionProps {
  moneda: MonedaExtranjera
  /** Precio unitario en la divisa. */
  precioOrigen: number | null
  nombre: string
  cotizacion: CotizacionLineaNueva
}

/** "US$ 10 → $ 17.000 · cotización de la orden $ 1.700", o el motivo por el que no se puede. */
export function AvisoConversion({ moneda, precioOrigen, nombre, cotizacion }: AvisoConversionProps) {
  const { formatPrice } = useCurrency()
  const motivo = motivoBloqueoDivisa(moneda, cotizacion)
  if (motivo) {
    return (
      <p role="alert" className="flex items-start gap-1.5 rounded-md border border-warning/30 bg-warning-50 px-2.5 py-1.5 text-xs text-warning-700 dark:bg-warning/10 dark:text-warning-500">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>{mensajeNoVendible(motivo, nombre, moneda)}</span>
      </p>
    )
  }
  const tc = cotizacion.tipoCambio as number
  return (
    <p className="flex items-start gap-1.5 rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
      <ArrowLeftRight className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>
        {precioOrigen != null && precioOrigen >= 0 ? (
          <>
            {formatDivisa(precioOrigen, moneda)} → <strong className="text-foreground">{formatPrice(convertirALocal(precioOrigen, tc, cotizacion.unidad))}</strong>
            {" · "}
          </>
        ) : null}
        {cotizacion.deLaOrden ? "cotización de la orden" : "cotización de hoy"} {formatPrice(tc)}
      </span>
    </p>
  )
}

/** Detalle chico de una línea en divisa: "US$ 10 × $ 1.700". */
export function DetalleLineaDivisa({ moneda, precioOrigen, tipoCambio }: { moneda: MonedaExtranjera | null | undefined; precioOrigen: number | null | undefined; tipoCambio: number | null | undefined }) {
  const { formatPrice } = useCurrency()
  if (!moneda || precioOrigen == null) return null
  return (
    <span className="text-xs text-muted-foreground">
      {formatDivisa(precioOrigen, moneda)}
      {tipoCambio ? ` × ${formatPrice(tipoCambio)}` : ""}
    </span>
  )
}
