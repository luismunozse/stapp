"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import { TrendingUp, TrendingDown, Minus } from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { MoneyInput } from "@/components/ui/money-input"
import { round2 } from "@/lib/ventas/totales"
import { formatDateTimeValue } from "@/lib/timezone"
import { AroCarga } from "@/components/ui/spinner"

/** Lo que devuelve GET /api/caja/sesiones/[id]/cerrar. */
interface Arqueo {
  openedAt: string
  saldoInicial: number
  totalIngresosEfectivo: number
  totalEgresosEfectivo: number
  totalCostosFinancieros: number
  esperado: number
  /** Ingresos menos egresos de todos los medios de pago, sin el saldo inicial. */
  totalTurno: number
  /** totalTurno menos el costo de las terminales. */
  ingresoReal: number
}

interface CierreDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  sesionId: string
  onSuccess: () => void
}

/**
 * Arqueo y cierre. El efectivo esperado lo calcula el servidor desde la apertura
 * de la caja, con la misma cuenta que guarda al cerrar: los totales de la
 * pantalla son del día elegido (y de los filtros puestos), que es otro período.
 */
export function CierreDialog({ open, onOpenChange, sesionId, onSuccess }: CierreDialogProps) {
  const { formatPrice, timezone } = useCurrency()
  const [arqueo, setArqueo] = useState<Arqueo | null>(null)
  const [arqueoFallo, setArqueoFallo] = useState(false)
  const [conteoFisico, setConteoFisico] = useState<number | null>(null)
  const [conteoInvalido, setConteoInvalido] = useState(false)
  const [observaciones, setObservaciones] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  // Solo vale la respuesta del último pedido (la ventana se puede cerrar y reabrir).
  const pedidoRef = useRef(0)
  const cargarArqueo = useCallback(async () => {
    const pedido = ++pedidoRef.current
    setArqueo(null)
    setArqueoFallo(false)
    try {
      const res = await fetch(`/api/caja/sesiones/${sesionId}/cerrar`, { cache: "no-store" })
      if (!res.ok) throw new Error(`arqueo ${res.status}`)
      const json = await res.json()
      if (pedido === pedidoRef.current) setArqueo(json)
    } catch (err) {
      console.error("Error cargando el arqueo:", err)
      if (pedido === pedidoRef.current) setArqueoFallo(true)
    }
  }, [sesionId])

  // Redondeo a centavos: el ruido de float (0.1 + 0.2) no puede pintar
  // "Faltante $ 0,00" con la caja cuadrada. Mismo cálculo que el endpoint de cierre.
  const esperado = arqueo?.esperado ?? 0
  const conteo = conteoFisico ?? 0
  const diferencia = round2(conteo - esperado)
  const cuadrada = Math.abs(diferencia) < 0.005

  useEffect(() => {
    if (open) {
      setConteoFisico(null)
      setConteoInvalido(false)
      setObservaciones("")
      setError("")
      cargarArqueo()
    }
  }, [open, cargarArqueo])

  const handleSubmit = async () => {
    setError("")
    if (conteoFisico === null || conteoInvalido || conteo < 0) {
      setError("Ingresá el conteo físico de efectivo")
      return
    }

    setLoading(true)
    try {
      const res = await fetch(`/api/caja/sesiones/${sesionId}/cerrar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conteoFisico: conteo, observaciones: observaciones || undefined }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || "Error al cerrar caja")
      }

      onOpenChange(false)
      onSuccess()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al cerrar caja")
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Cerrar caja - Arqueo</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {/* Resumen de efectivo */}
          {!arqueo ? (
            <div className="flex min-h-36 flex-col items-center justify-center gap-3 rounded-lg bg-muted p-4 text-sm text-muted-foreground">
              {arqueoFallo ? (
                <>
                  <p role="alert" className="text-center">No pudimos calcular el efectivo de la caja.</p>
                  <Button variant="outline" size="sm" onClick={cargarArqueo}>Reintentar</Button>
                </>
              ) : (
                <span role="status" className="flex items-center gap-2">
                  <AroCarga className="h-4 w-4" />
                  Calculando el efectivo...
                </span>
              )}
            </div>
          ) : (
          <div className="space-y-2 p-4 bg-muted rounded-lg">
            <p className="text-xs text-muted-foreground">
              Desde la apertura: {formatDateTimeValue(arqueo.openedAt, timezone)}
            </p>
            <div className="flex justify-between text-sm">
              <span>Saldo inicial</span>
              <span className="font-medium">{formatPrice(arqueo.saldoInicial)}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-success-text">+ Ingresos efectivo</span>
              <span className="font-medium text-success-text">{formatPrice(arqueo.totalIngresosEfectivo)}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-destructive-text">- Egresos efectivo</span>
              <span className="font-medium text-destructive-text">{formatPrice(arqueo.totalEgresosEfectivo)}</span>
            </div>
            <div className="border-t pt-2 flex justify-between font-bold">
              <span>Efectivo esperado</span>
              <span>{formatPrice(esperado)}</span>
            </div>
            {arqueo.totalCostosFinancieros > 0 && (
              <div className="border-t pt-2 mt-2">
                <div className="flex justify-between text-sm">
                  <span>Total del turno (todos los medios)</span>
                  <span className="font-medium">{formatPrice(arqueo.totalTurno)}</span>
                </div>
                <div className="flex justify-between text-sm mt-1">
                  <span className="text-destructive-text">Costo terminales (tarjetas)</span>
                  <span className="font-medium text-destructive-text">-{formatPrice(arqueo.totalCostosFinancieros)}</span>
                </div>
                <div className="flex justify-between text-sm mt-1">
                  <span className="font-medium">Ingreso real del turno</span>
                  <span className="font-bold">{formatPrice(arqueo.ingresoReal)}</span>
                </div>
              </div>
            )}
          </div>
          )}

          {/* Conteo físico */}
          <div>
            <label htmlFor="conteo-fisico" className="text-sm font-medium">Conteo físico de efectivo</label>
            <MoneyInput
              id="conteo-fisico"
              value={conteoFisico}
              onValueChange={(v, { invalido }) => {
                setConteoFisico(v)
                setConteoInvalido(invalido)
              }}
              className="mt-1"
              autoFocus
            />
          </div>

          {/* Diferencia */}
          {arqueo && conteoFisico !== null && (
            <div
              className={`flex items-center justify-between p-3 rounded-lg border-2 ${
                cuadrada
                  ? "border-success/30 bg-success-50 dark:bg-success/15"
                  : diferencia > 0
                  ? "border-warning/30 bg-warning-50 dark:bg-warning/10"
                  : "border-destructive/30 bg-destructive/10 dark:bg-destructive/15"
              }`}
            >
              <div className="flex items-center gap-2">
                {cuadrada ? (
                  <Minus className="h-4 w-4 text-success-text" />
                ) : diferencia > 0 ? (
                  <TrendingUp className="h-4 w-4 text-warning-text" />
                ) : (
                  <TrendingDown className="h-4 w-4 text-destructive-text" />
                )}
                <span className="text-sm font-medium">
                  {cuadrada
                    ? "Caja cuadrada"
                    : diferencia > 0
                    ? "Sobrante"
                    : "Faltante"}
                </span>
              </div>
              <span
                className={`font-bold ${
                  cuadrada
                    ? "text-success-text"
                    : diferencia > 0
                    ? "text-warning-text"
                    : "text-destructive-text"
                }`}
              >
                {formatPrice(Math.abs(diferencia))}
              </span>
            </div>
          )}

          {/* Observaciones */}
          <div>
            <label htmlFor="cierre-observaciones" className="text-sm font-medium">Observaciones (opcional)</label>
            <Textarea
              id="cierre-observaciones"
              placeholder="Notas sobre el cierre de caja..."
              value={observaciones}
              onChange={(e) => setObservaciones(e.target.value)}
              className="mt-1"
              rows={3}
            />
          </div>

          {error && <p className="text-sm text-destructive-text">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
            Cancelar
          </Button>
          <Button onClick={handleSubmit} loading={loading} disabled={!arqueo}>
            Cerrar caja
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
