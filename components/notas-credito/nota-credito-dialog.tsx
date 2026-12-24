"use client"

import { useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { MoneyInput } from "@/components/ui/money-input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "sonner"
import { useModal } from "@/contexts/modal-context"
import { useNotasCreditoOrden } from "./notas-credito-orden"
import { disponibleParaNotaCredito } from "@/lib/notas-credito/tope"
import { formatMontoInput } from "@/lib/parse-money"
import { AroCarga } from "@/components/ui/spinner"
import { AvisoFallo } from "@/components/ventas/aviso-fallo"

interface NotaCreditoDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  ordenId: string
  /** Lo cobrado de la orden; el máximo descuenta las NC activas previas. */
  totalCobrado: number
  onSuccess?: () => void
}

const MOTIVOS = [
  { value: "DEVOLUCION", label: "Devolución de producto" },
  { value: "AJUSTE_PRECIO", label: "Ajuste de precio" },
  { value: "GARANTIA", label: "Garantía / reposición" },
  { value: "ERROR_FACTURACION", label: "Error de remito" },
  { value: "DESCUENTO_RETRO", label: "Descuento retroactivo" },
  { value: "OTRO", label: "Otro" },
] as const

const METODOS = [
  { value: "EFECTIVO", label: "Efectivo" },
  { value: "TRANSFERENCIA", label: "Transferencia" },
  { value: "TARJETA", label: "Tarjeta" },
  { value: "MERCADOPAGO", label: "MercadoPago" },
  { value: "CUENTA_CORRIENTE", label: "Cuenta corriente" },
  { value: "NOTA_CREDITO_INTERNA", label: "NC interna (no devuelve dinero)" },
  { value: "OTRO", label: "Otro" },
] as const

export function NotaCreditoDialog({
  open,
  onOpenChange,
  ordenId,
  totalCobrado,
  onSuccess,
}: NotaCreditoDialogProps) {
  const { showError } = useModal()
  const { data: previas, error: falloPrevias, mutate: refrescarPrevias } = useNotasCreditoOrden(ordenId)
  const cargando = previas === undefined
  const montoMaximo = disponibleParaNotaCredito(totalCobrado, previas ?? [])
  // Una clave por intento: un reintento (doble clic, error de red tras crearla)
  // devuelve la NC ya creada en vez de emitir otra. Se renueva tras emitirla.
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID())
  const [motivo, setMotivo] = useState<string>("DEVOLUCION")
  const [monto, setMonto] = useState<number | null>(null)
  const [metodo, setMetodo] = useState<string>("EFECTIVO")
  const [notas, setNotas] = useState("")
  const [pending, setPending] = useState(false)

  const montoNum = monto ?? 0

  const reset = () => {
    setMotivo("DEVOLUCION")
    setMonto(null)
    setMetodo("EFECTIVO")
    setNotas("")
    setIdempotencyKey(crypto.randomUUID())
  }

  const handleSubmit = async () => {
    if (montoNum <= 0) {
      await showError("El monto debe ser mayor a 0")
      return
    }
    // Sin tolerancia: el servidor rechaza cualquier centavo por encima.
    if (Math.round(montoNum * 100) / 100 > montoMaximo) {
      await showError(`El monto supera el máximo ($${formatMontoInput(montoMaximo)})`)
      return
    }
    setPending(true)
    try {
      const res = await fetch("/api/notas-credito", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ordenId,
          motivo,
          monto: montoNum,
          metodoDevolucion: metodo,
          notas: notas || null,
          idempotencyKey,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        // 409: otra NC se emitió mientras tanto; el máximo se vuelve a calcular.
        if (res.status === 409) void refrescarPrevias()
        await showError(json.error || "Error al crear nota de crédito")
        return
      }
      toast.success(`NC ${json.numero} creada`)
      onOpenChange(false)
      reset()
      onSuccess?.()
    } catch {
      await showError("Error de red")
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Nueva nota de crédito</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {falloPrevias && cargando ? (
            <AvisoFallo onReintentar={() => void refrescarPrevias()}>
              No pudimos leer las notas de crédito anteriores, y sin eso no sabemos cuánto queda por devolver.
            </AvisoFallo>
          ) : <div className="text-xs text-muted-foreground">
            Resta del ingreso devengado. Máximo: ${formatMontoInput(montoMaximo)}
            {previas && previas.some((nc) => !nc.anulada) ? " (descontadas las notas de crédito previas)" : null}
          </div>}
          <div>
            <Label htmlFor="nc-motivo" className="text-xs">Motivo</Label>
            <Select value={motivo} onValueChange={setMotivo} disabled={pending}>
              <SelectTrigger id="nc-motivo"><SelectValue /></SelectTrigger>
              <SelectContent>
                {MOTIVOS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="nc-monto" className="text-xs">Monto</Label>
            <MoneyInput id="nc-monto" value={monto} onValueChange={setMonto} disabled={pending} />
          </div>
          <div>
            <Label htmlFor="nc-metodo" className="text-xs">Método de devolución</Label>
            <Select value={metodo} onValueChange={setMetodo} disabled={pending}>
              <SelectTrigger id="nc-metodo"><SelectValue /></SelectTrigger>
              <SelectContent>
                {METODOS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="nc-notas" className="text-xs">Notas (opcional)</Label>
            <Textarea
              id="nc-notas"
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              disabled={pending}
              maxLength={500}
              rows={2}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancelar</Button>
          <Button onClick={handleSubmit} disabled={pending || cargando}>
            {pending ? <AroCarga className="h-4 w-4 mr-1" /> : null}
            Emitir NC
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
