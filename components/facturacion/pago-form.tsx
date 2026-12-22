"use client"

import { useState, useEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { X, DollarSign } from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { useOffline } from "@/contexts/offline-context"
import { STORES } from "@/lib/offline/constants"
import { MultiPagoInput, createPagoLine, type PagoLineItem } from "@/components/pagos/multi-pago-input"
import { useModal } from "@/contexts/modal-context"
import { toast } from "sonner"
import { vibrarConfirmacion } from "@/lib/vibrar"

interface PagoFormProps {
  facturaId: string
  total: number
  montoAbonado: number
  clienteId?: string | null
  onClose: () => void
  onSuccess: () => void
}

export function PagoForm({
  facturaId,
  total,
  montoAbonado,
  clienteId,
  onClose,
  onSuccess,
}: PagoFormProps) {
  const [loading, setLoading] = useState(false)
  const { formatPrice } = useCurrency()
  const { offlineFetch } = useOffline()
  const { showError, showInfo } = useModal()
  const pendiente = total - montoAbonado
  const [pagosLines, setPagosLines] = useState<PagoLineItem[]>([createPagoLine(pendiente)])
  const [observaciones, setObservaciones] = useState("")
  const [saldoCuenta, setSaldoCuenta] = useState(0)

  // Stable idempotency key per payment attempt — created once when the form opens.
  // Must NOT be regenerated on retry of the same attempt; reset after a successful submit.
  const idempotencyKeyRef = useRef<string>(crypto.randomUUID())

  // Fetch saldo cuenta corriente si hay cliente
  useEffect(() => {
    if (!clienteId) return
    const fetchSaldo = async () => {
      try {
        const res = await fetch(`/api/clientes/${clienteId}/cuenta-corriente`)
        if (res.ok) {
          const data = await res.json()
          setSaldoCuenta(data.saldo || 0)
        }
      } catch {
        setSaldoCuenta(0)
      }
    }
    fetchSaldo()
  }, [clienteId])

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    const totalPagos = pagosLines.reduce((sum, p) => sum + (p.monto || 0), 0)
    if (totalPagos <= 0) {
      await showError("Registrá al menos un pago")
      return
    }
    if (totalPagos > pendiente + 0.01) {
      await showError(`El total de pagos (${formatPrice(totalPagos)}) excede el pendiente (${formatPrice(pendiente)})`)
      return
    }

    // Validar cuenta corriente
    const pagoCC = pagosLines.find(p => p.metodo === "CUENTA_CORRIENTE")
    if (pagoCC && pagoCC.monto > saldoCuenta) {
      await showError(`El monto de cuenta corriente excede el saldo disponible (${formatPrice(saldoCuenta)})`)
      return
    }

    setLoading(true)
    try {
      const payload = {
        facturaId,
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
        clienteId: clienteId || undefined,
        // Stable per-attempt key — the offline layer and migration 243 barrier
        // deduplicate retries using this key.
        idempotencyKey: idempotencyKeyRef.current,
      }

      const res = await offlineFetch("/api/pagos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }, { store: STORES.PAYMENTS, description: `Pago remito` })

      if (res.status === 202) {
        await showInfo("Pago guardado offline. Se sincronizará automáticamente.")
        onSuccess()
        return
      }

      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "Error al registrar pago")
        return
      }

      // Reset key so that a subsequent different payment gets a fresh idempotency key
      idempotencyKeyRef.current = crypto.randomUUID()
      toast.success("Pago registrado")
      vibrarConfirmacion()
      onSuccess()
    } catch (error) {
      console.error("Error:", error)
      await showError("Error al registrar pago")
    } finally {
      setLoading(false)
    }
  }

  return (
    <Card className="mb-4">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-lg">
            <DollarSign className="h-5 w-5" />
            Registrar pago
          </CardTitle>
          <IconButton label="Cerrar" variant="ghost" onClick={onClose}>
            <X className="h-4 w-4" />
          </IconButton>
        </div>
      </CardHeader>
      <CardContent>
        {/* Resumen financiero */}
        <div className="mb-5 p-3 bg-muted rounded-lg">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm">
            <div>
              <span className="text-muted-foreground">Total</span>
              <div className="font-semibold">{formatPrice(total)}</div>
            </div>
            <div>
              <span className="text-muted-foreground">Abonado</span>
              <div className="font-semibold text-green-600">
                {formatPrice(montoAbonado)}
              </div>
            </div>
            <div>
              <span className="text-muted-foreground">Pendiente</span>
              <div className="font-semibold text-red-600">
                {formatPrice(pendiente)}
              </div>
            </div>
          </div>
        </div>

        <form onSubmit={onSubmit} className="space-y-4">
          <MultiPagoInput
            montoPendiente={pendiente}
            pagos={pagosLines}
            onChange={setPagosLines}
            saldoCuenta={saldoCuenta}
            showCuentaCorriente={!!clienteId && saldoCuenta > 0}
          />

          {/* Observaciones */}
          <div>
            <Label htmlFor="observaciones">Observaciones</Label>
            <Textarea
              id="observaciones"
              value={observaciones}
              onChange={(e) => setObservaciones(e.target.value)}
              placeholder="Notas adicionales..."
              rows={2}
            />
          </div>

          {/* Acciones */}
          <div className="flex gap-2 justify-end pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? "Registrando..." : "Registrar pago"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
