"use client"

import { useState, useEffect } from "react"
import { useSession } from "next-auth/react"
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/ui/responsive-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { DollarSign, ChevronDown, ChevronUp } from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { useModal } from "@/contexts/modal-context"
import { toast } from "sonner"
import { vibrarConfirmacion } from "@/lib/vibrar"
import { useOffline } from "@/contexts/offline-context"
import { STORES } from "@/lib/offline/constants"
import { MultiPagoInput, createPagoLine, type PagoLineItem } from "@/components/pagos/multi-pago-input"
import { CobrosOrdenLista, type CobroOrden } from "@/components/ordenes/cobros-orden-lista"
import { CambiarMetodoDialog } from "@/components/caja/cambiar-metodo-dialog"
import { parseMoneyInput } from "@/lib/parse-money"
import { pendienteOrden } from "@/lib/ordenes/pendiente"
import { AvisoNoCargo } from "@/components/ordenes/aviso-no-cargo"
import { ErrorDeApi, leerApi } from "@/lib/pedir-api"

interface CobrarOrdenDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  orden: {
    id: string
    numeroOrden: number
    codigoOrden?: string
    costoFinal: number
    totalCobrado: number
    estadoCobro: string
    descuentoCobro: number
    /** Lo que bajaron la deuda las notas de crédito activas (no anuladas). */
    aplicadoNotasCredito?: number
    clienteId?: string | null
    clienteNombre?: string
    /** Estado de la orden: los cobros de una orden entregada no se anulan. */
    estado?: string
  }
  onSuccess: () => void
}

const sinPermiso = (error: unknown) => error instanceof ErrorDeApi && error.status === 403

export function CobrarOrdenDialog({
  open,
  onOpenChange,
  orden,
  onSuccess,
}: CobrarOrdenDialogProps) {
  const { formatPrice, formatDate } = useCurrency()
  const { showError, showInfo, showSuccess } = useModal()
  const { offlineFetch } = useOffline()
  const [loading, setLoading] = useState(false)
  const [observaciones, setObservaciones] = useState("")
  // El descuento es decisión del ADMIN; el servidor lo rechaza para el resto.
  const { data: session } = useSession()
  const esAdmin = session?.user?.role === "ADMIN"
  const puedeDescontar = esAdmin
  // Anular es del ADMIN y solo antes de entregar (el servidor aplica lo mismo).
  const ordenEntregada = orden.estado === "ENTREGADO" || orden.estado === "ENTREGADO_SIN_REPARACION"
  const puedeAnular = esAdmin && !ordenEntregada
  const [descuento, setDescuento] = useState("")
  const [saldoCuenta, setSaldoCuenta] = useState(0)
  const [noCargo, setNoCargo] = useState({ saldo: false, cuotas: false, cobros: false })
  const [cobrosHistorial, setCobrosHistorial] = useState<CobroOrden[]>([])
  // Corregir un cobro (método, referencia, comentario): misma regla que en Caja,
  // y se puede aunque la orden ya esté entregada. El servidor decide igual.
  const [cobroACorregir, setCobroACorregir] = useState<CobroOrden | null>(null)
  const [cuotasPendientes, setCuotasPendientes] = useState<any[]>([])
  const [showHistorial, setShowHistorial] = useState(false)
  const [loadingHistorial, setLoadingHistorial] = useState(false)

  const [mostrarDescuento, setMostrarDescuento] = useState(false)

  const descuentoNum = parseMoneyInput(descuento) || 0
  // Lo que bajaron la deuda las notas de crédito activas también deja de
  // estar pendiente: misma cuenta que pendiente_orden() en la base.
  const aplicadoNC = orden.aplicadoNotasCredito ?? 0
  const pendienteCon = (descuentoExtra: number) =>
    Math.max(0, pendienteOrden({
      costoFinal: orden.costoFinal,
      descuentoCobro: orden.descuentoCobro + descuentoExtra,
      totalCobrado: orden.totalCobrado,
      aplicadoNotasCredito: aplicadoNC,
    }))
  const pendiente = pendienteCon(descuentoNum)
  const yaCobradoTotal = pendienteCon(0) <= 0

  const [pagosLines, setPagosLines] = useState<PagoLineItem[]>([createPagoLine(pendiente)])

  // Reset cuando cambia la orden o se abre
  useEffect(() => {
    if (open) {
      setPagosLines([createPagoLine(pendienteCon(0))])
      setDescuento("")
      setMostrarDescuento(false)
      setObservaciones("")
      fetchHistorial()
      fetchSaldoCuenta()
      fetchCuotas()
    }
    // totalCobrado: al anular un cobro con el diálogo abierto vuelve a haber
    // pendiente, y la línea de pago tiene que arrancar con ese monto.
  }, [open, orden.id, orden.totalCobrado, aplicadoNC])

  // Update pago amount when discount changes
  useEffect(() => {
    if (pagosLines.length === 1) {
      setPagosLines([{ ...pagosLines[0], monto: pendiente }])
    }
  }, [descuento])

  const fetchSaldoCuenta = async () => {
    if (!orden.clienteId) return
    try {
      const data = await leerApi(`/api/clientes/${orden.clienteId}/cuenta-corriente`)
      setSaldoCuenta(data.saldo || 0)
      setNoCargo((n) => ({ ...n, saldo: false }))
    } catch (error) {
      setSaldoCuenta(0)
      setNoCargo((n) => ({ ...n, saldo: !sinPermiso(error) }))
    }
  }

  const fetchCuotas = async () => {
    try {
      const data = await leerApi(`/api/ordenes/${orden.id}/cuotas`)
      setCuotasPendientes(data.filter((c: any) => !c.pagada))
      setNoCargo((n) => ({ ...n, cuotas: false }))
    } catch (error) {
      setNoCargo((n) => ({ ...n, cuotas: !sinPermiso(error) }))
    }
  }

  const fetchHistorial = async () => {
    setLoadingHistorial(true)
    try {
      setCobrosHistorial(await leerApi(`/api/ordenes/${orden.id}/cobros`))
      setNoCargo((n) => ({ ...n, cobros: false }))
    } catch {
      setNoCargo((n) => ({ ...n, cobros: true }))
    } finally { setLoadingHistorial(false) }
  }

  const handleAnular = async (cobroId: string, motivo: string): Promise<boolean> => {
    try {
      const params = new URLSearchParams({ cobroId })
      if (motivo) params.set("motivo", motivo)
      const res = await fetch(`/api/ordenes/${orden.id}/cobros?${params.toString()}`, { method: "DELETE" })
      if (!res.ok) {
        const error = await res.json().catch(() => ({}))
        await showError(error.error || "Error al anular el cobro")
        return false
      }
      await fetchHistorial()
      onSuccess()
      await showSuccess("Cobro anulado")
      return true
    } catch (err) {
      console.error("Error:", err)
      await showError("Error al anular el cobro")
      return false
    }
  }

  const handleCobrar = async () => {
    const totalPagos = pagosLines.reduce((sum, p) => sum + (p.monto || 0), 0)
    if (totalPagos <= 0) {
      await showError("Registrá al menos un pago")
      return
    }
    if (totalPagos > pendiente + 0.01) {
      await showError(`El total de pagos excede el pendiente (${formatPrice(pendiente)})`)
      return
    }

    const pagoCC = pagosLines.find(p => p.metodo === "CUENTA_CORRIENTE")
    if (pagoCC && pagoCC.monto > saldoCuenta) {
      await showError(`Saldo insuficiente en cuenta corriente (${formatPrice(saldoCuenta)})`)
      return
    }

    setLoading(true)
    try {
      const cobrosBody = {
        pagos: pagosLines.map(p => ({
          monto: p.monto,
          metodo: p.metodo,
          referencia: p.referencia || null,
          cuotas: p.cuotas,
          recargo: p.recargo,
          montoOriginal: p.montoOriginal,
          costoFinanciero: p.costoFinanciero,
        })),
        observaciones: observaciones || undefined,
        descuento: puedeDescontar && descuentoNum > 0 ? descuentoNum : undefined,
      }

      const res = await offlineFetch(`/api/ordenes/${orden.id}/cobros`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cobrosBody),
      }, { store: STORES.COBROS, description: `Cobro orden #${orden.numeroOrden}` })

      if (res.status === 202) {
        await showInfo("Cobro guardado sin conexión. Se va a sincronizar automáticamente.")
        onSuccess()
        onOpenChange(false)
        return
      }

      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "Error al registrar cobro")
        return
      }

      toast.success("Cobro registrado")
      vibrarConfirmacion()
      onSuccess()
      onOpenChange(false)
    } catch (err) {
      console.error("Error:", err)
      await showError("Error al registrar cobro")
    } finally {
      setLoading(false)
    }
  }

  const vigentes = cobrosHistorial.filter((c) => !c.anulado)
  const anulados = cobrosHistorial.filter((c) => c.anulado)

  const ordenLabel = orden.codigoOrden || `#${String(orden.numeroOrden).padStart(4, "0")}`

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent className="sm:max-w-lg">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle className="flex items-center gap-2">
            <DollarSign className="h-5 w-5" />
            {yaCobradoTotal ? "Cobros de la orden" : "Cobrar orden"} {ordenLabel}
            {orden.clienteNombre && (
              <span className="text-sm font-normal text-muted-foreground">
                - {orden.clienteNombre}
              </span>
            )}
          </ResponsiveDialogTitle>
        </ResponsiveDialogHeader>

        {/* Resumen financiero */}
        <div className="p-3 bg-muted rounded-lg space-y-2">
          <div className="grid grid-cols-3 gap-2 text-sm">
            <div>
              <span className="text-muted-foreground text-xs">Costo final</span>
              <div className="font-semibold">{formatPrice(orden.costoFinal)}</div>
            </div>
            <div>
              <span className="text-muted-foreground text-xs">Cobrado</span>
              <div className="font-semibold tabular-nums text-success-text">{formatPrice(orden.totalCobrado)}</div>
            </div>
            <div>
              <span className="text-muted-foreground text-xs">Pendiente</span>
              <div className="font-semibold tabular-nums text-destructive-text">{formatPrice(pendiente)}</div>
            </div>
          </div>
          {(orden.descuentoCobro > 0 || descuentoNum > 0) && (
            <div className="text-xs text-muted-foreground border-t pt-1">
              Descuento aplicado: {formatPrice(orden.descuentoCobro + descuentoNum)}
            </div>
          )}
          {aplicadoNC > 0 && (
            <div className="text-xs text-muted-foreground border-t pt-1">
              Notas de crédito aplicadas: {formatPrice(aplicadoNC)}
            </div>
          )}
        </div>

        {yaCobradoTotal ? (
          <div className="text-center py-1">
            <Badge variant="success" className="text-sm px-3 py-1">
              Cobrado en su totalidad
            </Badge>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Saldo de cuenta corriente visible */}
            {!!orden.clienteId && saldoCuenta > 0 && (
              <div className="flex items-center justify-between p-2 rounded-md border border-info-200 bg-info-50 text-xs">
                <span className="text-info-text">Saldo en cuenta corriente:</span>
                <span className="font-semibold tabular-nums text-info-text">{formatPrice(saldoCuenta)}</span>
              </div>
            )}

            {!!orden.clienteId && noCargo.saldo && (
              <AvisoNoCargo que="el saldo a favor del cliente" onReintentar={() => void fetchSaldoCuenta()} />
            )}

            {/* Pagos */}
            <MultiPagoInput
              montoPendiente={pendiente}
              pagos={pagosLines}
              onChange={setPagosLines}
              saldoCuenta={saldoCuenta}
              showCuentaCorriente={!!orden.clienteId && saldoCuenta > 0}
            />

            {/* Descuento al cobrar (oculto detrás de un toggle para evitar tipeos accidentales) */}
            {!puedeDescontar ? null : !mostrarDescuento ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full text-xs text-muted-foreground"
                onClick={() => setMostrarDescuento(true)}
              >
                + Aplicar descuento
              </Button>
            ) : (
              <div>
                <Label htmlFor="cobro-descuento" className="text-xs">Descuento al cobrar (opcional)</Label>
                <Input
                  id="cobro-descuento"
                  type="text"
                  inputMode="decimal"
                  value={descuento}
                  onChange={(e) => setDescuento(e.target.value)}
                  placeholder="0.00"
                  autoFocus
                />
                {descuentoNum > 0 && (
                  <p className="text-xs text-muted-foreground mt-1">
                    Nuevo pendiente: {formatPrice(pendiente)}
                  </p>
                )}
              </div>
            )}

            {/* Observaciones */}
            <div>
              <Label htmlFor="cobro-observaciones" className="text-xs">Observaciones</Label>
              <Textarea
                id="cobro-observaciones"
                value={observaciones}
                onChange={(e) => setObservaciones(e.target.value)}
                placeholder="Notas del cobro..."
                rows={2}
              />
            </div>
          </div>
        )}

        {/* Cuotas pendientes */}
        {noCargo.cuotas && cuotasPendientes.length === 0 && (
          <AvisoNoCargo que="las cuotas pendientes" onReintentar={() => void fetchCuotas()} />
        )}
        {cuotasPendientes.length > 0 && (
          <div className="p-3 rounded-lg bg-warning-50 border border-warning-200">
            <p className="text-xs font-semibold text-warning-text mb-2">
              Cuotas pendientes ({cuotasPendientes.length})
            </p>
            <div className="space-y-1.5">
              {cuotasPendientes.map((c: any) => (
                <div key={c.id} className="flex justify-between text-xs">
                  <span className="text-warning-text">
                    Cuota {c.numeroCuota}/{c.totalCuotas} — vence {formatDate(c.fechaVencimiento)}
                  </span>
                  <span className="font-medium tabular-nums text-warning-text">
                    {formatPrice(c.monto)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Historial de cobros: con la orden ya cobrada es el contenido del
            diálogo y va abierto; mientras se cobra queda plegado para no tapar el formulario. */}
        {noCargo.cobros && cobrosHistorial.length === 0 ? (
          <AvisoNoCargo que="los cobros de esta orden" onReintentar={() => void fetchHistorial()} />
        ) : yaCobradoTotal ? (
          <div className="space-y-2">
            <p className="text-sm font-medium">
              {vigentes.length === 1 ? "1 cobro" : `${vigentes.length} cobros`}
              {anulados.length > 0 && (
                <span className="font-normal text-muted-foreground">
                  {" "}· {anulados.length} anulado{anulados.length !== 1 ? "s" : ""}
                </span>
              )}
            </p>
            {loadingHistorial && cobrosHistorial.length === 0 ? (
              <div className="space-y-2">
                <div className="h-16 animate-pulse rounded-lg bg-muted" />
                <div className="h-16 animate-pulse rounded-lg bg-muted" />
              </div>
            ) : cobrosHistorial.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">
                Esta orden no tiene cobros directos registrados. Si se pagó con una factura, el detalle está en la factura.
              </p>
            ) : (
              <CobrosOrdenLista
                cobros={cobrosHistorial}
                puedeAnular={puedeAnular}
                onAnular={handleAnular}
                onCorregir={esAdmin ? setCobroACorregir : undefined}
              />
            )}
            {esAdmin && ordenEntregada && vigentes.length > 0 && (
              <p className="text-xs text-muted-foreground">
                La orden ya fue entregada: sus cobros no se pueden anular.
              </p>
            )}
          </div>
        ) : cobrosHistorial.length > 0 && (
          <div>
            <Button
              variant="ghost"
              className="w-full justify-between"
              onClick={() => setShowHistorial(!showHistorial)}
            >
              <span className="text-sm">
                Historial de cobros ({vigentes.length})
                {anulados.length > 0 && (
                  <span className="text-muted-foreground ml-1">
                    ({anulados.length} anulado{anulados.length !== 1 ? "s" : ""})
                  </span>
                )}
              </span>
              {showHistorial ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </Button>
            {showHistorial && (
              <div className="mt-2">
                <CobrosOrdenLista
                cobros={cobrosHistorial}
                puedeAnular={puedeAnular}
                onAnular={handleAnular}
                onCorregir={esAdmin ? setCobroACorregir : undefined}
              />
              </div>
            )}
          </div>
        )}
        {/* CTA sticky: siempre alcanzable con el pulgar, sin tener que scrollear
            por encima de cuotas/historial */}
        {!yaCobradoTotal && (
          <div className="sticky bottom-0 -mx-5 border-t bg-card px-5 py-3 sm:-mx-6 sm:px-6">
            <Button
              className="w-full"
              onClick={handleCobrar}
              disabled={pendiente <= 0}
              loading={loading}
            >
              {`Cobrar ${formatPrice(pagosLines.reduce((s, p) => s + (p.monto || 0), 0))}`}
            </Button>
          </div>
        )}
        <CambiarMetodoDialog
          movimiento={
            cobroACorregir && {
              id: cobroACorregir.id,
              fuente: "cobros_orden",
              metodoPago: cobroACorregir.metodoPago,
              monto: cobroACorregir.monto,
              descripcion: `Cobro de orden · ${ordenLabel}`,
              costoFinancieroPorcentaje: cobroACorregir.costoFinancieroPorcentaje ?? null,
              numeroReferencia: cobroACorregir.referencia ?? null,
              observaciones: cobroACorregir.observaciones ?? null,
            }
          }
          onOpenChange={(abierto) => { if (!abierto) setCobroACorregir(null) }}
          onSuccess={() => { fetchHistorial(); onSuccess() }}
        />
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  )
}
