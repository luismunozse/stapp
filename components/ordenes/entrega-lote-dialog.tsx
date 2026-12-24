"use client"

import { useEffect, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { MoneyInput } from "@/components/ui/money-input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { PackageCheck } from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { useModal } from "@/contexts/modal-context"
import { avisoParaLeer } from "@/components/shared/aviso-para-leer"
import { calcularTotalLote, round2, type DescuentoTipo } from "@/lib/lote-utils"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"

// Copiado (no importado) de components/pagos/multi-pago-input.tsx: esa lista
// vive inline en un componente, no en un módulo de lib, así que no hay nada
// exportable para reusar. Se omite CUENTA_CORRIENTE porque el endpoint de
// entrega de lote no la acepta (ver entregarLoteSchema en la API route).
const METODOS_PAGO = [
  { value: "EFECTIVO", label: "Efectivo" },
  { value: "TRANSFERENCIA", label: "Transferencia" },
  { value: "TARJETA_DEBITO", label: "T. Débito" },
  { value: "TARJETA_CREDITO", label: "T. Crédito" },
  { value: "MERCADOPAGO", label: "MercadoPago" },
  { value: "OTRO", label: "Otro" },
] as const

type MetodoPago = (typeof METODOS_PAGO)[number]["value"]

interface EntregaLoteOrden {
  id: string
  numeroOrden: number
  dispositivo: string
  costoFinal: number | null
  presupuesto: number | null
}

interface EntregaLoteDialogProps {
  open: boolean
  onClose: () => void
  onSuccess: () => void
  recepcionId: string
  ordenes: EntregaLoteOrden[]
  descuentoTipo: DescuentoTipo | null
  descuentoValor: number | null
  /** Suma de los costos finales ya persistidos de los equipos que se
   *  retiraron individualmente. Entra en la base del descuento del lote. */
  subtotalEntregados?: number
  /** Neto ya facturado en esos equipos. Se resta de lo que se cobra ahora. */
  yaCobrado?: number
}

/**
 * Costo de un equipo: a 2 decimales y nunca negativo. Se usa tanto para el
 * resumen en pantalla (subtotal/descuento/total) como para el payload del POST,
 * así nunca pueden divergir. Vacío vale 0; lo que no es un monto no llega acá:
 * frena la entrega (`costosInvalidos`).
 */
const normalizeCosto = (costo: number | null | undefined): number => Math.max(0, round2(costo ?? 0))

const costoInicial = (orden: EntregaLoteOrden): number => normalizeCosto(orden.costoFinal ?? orden.presupuesto)

export function EntregaLoteDialog({
  open,
  onClose,
  onSuccess,
  recepcionId,
  ordenes,
  descuentoTipo,
  descuentoValor,
  subtotalEntregados = 0,
  yaCobrado = 0,
}: EntregaLoteDialogProps) {
  const { formatPrice } = useCurrency()
  const { confirm } = useModal()
  const te = useTextosEquipo()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [costos, setCostos] = useState<Record<string, number | null>>({})
  const [costosInvalidos, setCostosInvalidos] = useState<Record<string, boolean>>({})
  const [metodoPago, setMetodoPago] = useState<MetodoPago | "">("")
  const [referencia, setReferencia] = useState("")
  const [observaciones, setObservaciones] = useState("")
  const [idempotencyKey, setIdempotencyKey] = useState("")

  useEffect(() => {
    if (open) {
      const draft: Record<string, number | null> = {}
      for (const orden of ordenes) {
        draft[orden.id] = costoInicial(orden)
      }
      setCostos(draft)
      setCostosInvalidos({})
      setMetodoPago("")
      setReferencia("")
      setObservaciones("")
      setError(null)
      setIdempotencyKey(crypto.randomUUID())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Espejo exacto de la liquidacion del servidor (ver
  // app/api/recepciones/[id]/entregar/route.ts): el descuento se aplica sobre
  // el lote COMPLETO — incluidos los equipos ya retirados individualmente — y
  // recien despues se resta lo que ya se les cobro. Calcular el total solo
  // sobre los pendientes mostraba un numero mayor al que el servidor cobra y
  // el operador terminaba pidiendo plata de mas.
  const subtotalPendientes = ordenes.reduce((sum, orden) => sum + normalizeCosto(costos[orden.id]), 0)
  const subtotal = round2(subtotalPendientes + subtotalEntregados)
  const totalLote = calcularTotalLote(subtotal, descuentoTipo, descuentoValor)
  const descuentoAplicado = round2(subtotal - totalLote)
  const total = Math.max(0, round2(totalLote - yaCobrado))
  // Sin cobros previos, total del lote y total a cobrar son el mismo numero:
  // mostrar las lineas intermedias solo agregaria ruido.
  const hayCobrosPrevios = yaCobrado > 0
  const hayCostoInvalido = ordenes.some((orden) => costosInvalidos[orden.id])

  const handleConfirmar = async () => {
    if (!metodoPago || hayCostoInvalido) return
    setLoading(true)
    setError(null)

    try {
      const res = await fetch(`/api/recepciones/${recepcionId}/entregar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ordenes: ordenes.map((orden) => ({
            id: orden.id,
            costoFinal: normalizeCosto(costos[orden.id]),
          })),
          metodoPago,
          referencia: referencia || null,
          observaciones: observaciones || null,
          idempotencyKey,
        }),
      })

      const data = await res.json().catch(() => ({}))

      if (!res.ok) {
        setError(data.error || "Error al entregar el lote")
        return
      }

      // La entrega pudo completarse con el descuento de stock fallado en una o
      // mas ordenes: el servidor lo devuelve como `warnings` en vez de fallar
      // la operacion. Mostrarlos es lo unico que evita que el desajuste de
      // inventario pase inadvertido (mismo criterio que entrega-dialog.tsx).
      if (Array.isArray(data.warnings)) {
        avisoParaLeer(...(data.warnings as string[]))
      }

      onSuccess()
      onClose()
    } catch (err) {
      console.error("Error:", err)
      setError("Error al entregar el lote")
    } finally {
      setLoading(false)
    }
  }

  const hayDatos =
    hayCostoInvalido ||
    ordenes.some((orden) => normalizeCosto(costos[orden.id]) !== costoInicial(orden)) ||
    !!metodoPago ||
    !!referencia.trim() ||
    !!observaciones.trim()

  const handleClose = async () => {
    if (loading) return
    if (hayDatos) {
      const cerrar = await confirm({
        title: "Cerrar sin entregar",
        description: "El lote queda sin entregar y se pierden los datos que cargaste.",
        confirmText: "Cerrar igual",
        cancelText: "Seguir con la entrega",
        variant: "warning",
      })
      if (!cerrar) return
    }
    onClose()
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PackageCheck className="h-5 w-5" />
            Entregar lote
          </DialogTitle>
          <DialogDescription>
            Confirmá el costo final de cada {te.equipo} y el cobro único del lote.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            {ordenes.map((orden) => (
              <div key={orden.id} className="flex items-center justify-between gap-3 rounded-md border p-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    #{orden.numeroOrden} {orden.dispositivo}
                  </p>
                </div>
                <MoneyInput
                  className="w-28"
                  value={costos[orden.id] ?? null}
                  onValueChange={(monto, { invalido }) => {
                    setCostos((prev) => ({ ...prev, [orden.id]: monto }))
                    setCostosInvalidos((prev) => ({ ...prev, [orden.id]: invalido }))
                  }}
                  disabled={loading}
                  aria-label={`Costo final #${orden.numeroOrden}`}
                />
              </div>
            ))}
          </div>

          <div className="rounded-lg border p-3 space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Subtotal</span>
              <span>{formatPrice(subtotal)}</span>
            </div>
            {descuentoTipo && descuentoValor ? (
              <div className="flex justify-between">
                <span className="text-muted-foreground">
                  Descuento ({descuentoTipo === "porcentaje" ? `${descuentoValor}%` : formatPrice(descuentoValor)})
                </span>
                <span className="text-muted-foreground">-{formatPrice(descuentoAplicado)}</span>
              </div>
            ) : null}
            {hayCobrosPrevios && (
              <>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Total del lote</span>
                  <span className="tabular-nums">{formatPrice(totalLote)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Ya cobrado ({te.equipos} {te.g("entregados", "entregadas")})</span>
                  <span className="tabular-nums text-muted-foreground">-{formatPrice(yaCobrado)}</span>
                </div>
              </>
            )}
            <div className="flex justify-between font-semibold pt-2 border-t">
              <span>Total a cobrar</span>
              <span className="tabular-nums">{formatPrice(total)}</span>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-sm font-medium">Método de pago</Label>
            <div className="grid grid-cols-2 gap-2">
              {METODOS_PAGO.map((m) => (
                <label
                  key={m.value}
                  className="flex items-center gap-2 rounded-md border p-2 text-sm cursor-pointer"
                >
                  <input
                    type="radio"
                    name="metodo-pago-lote"
                    value={m.value}
                    checked={metodoPago === m.value}
                    onChange={() => setMetodoPago(m.value)}
                    disabled={loading}
                  />
                  {m.label}
                </label>
              ))}
            </div>
          </div>

          <div>
            <Label htmlFor="referencia-lote" className="text-sm">
              Referencia (opcional)
            </Label>
            <Input
              id="referencia-lote"
              value={referencia}
              onChange={(e) => setReferencia(e.target.value)}
              disabled={loading}
              className="mt-1"
            />
          </div>

          <div>
            <Label htmlFor="observaciones-lote" className="text-sm">
              Observaciones (opcional)
            </Label>
            <Textarea
              id="observaciones-lote"
              value={observaciones}
              onChange={(e) => setObservaciones(e.target.value)}
              rows={2}
              disabled={loading}
              className="mt-1"
            />
          </div>

          {hayCostoInvalido && (
            <p role="alert" className="text-sm text-destructive-text">
              Hay un costo que no entendemos. Escribilo así: 15.000 o 15.000,50.
            </p>
          )}
          {error && <p role="alert" className="text-sm text-destructive-text">{error}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={handleClose} disabled={loading}>
              Cancelar
            </Button>
            <Button onClick={handleConfirmar} disabled={!metodoPago || hayCostoInvalido} loading={loading}>
              <PackageCheck className="mr-2 h-4 w-4" />
              Confirmar entrega
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
