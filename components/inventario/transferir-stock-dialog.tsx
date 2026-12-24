"use client"

import { useCallback, useEffect, useId, useMemo, useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { ArrowRight, AlertTriangle, Warehouse, Star } from "lucide-react"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"

interface DepositoStock {
  depositoId: string
  depositoNombre: string
  principal: boolean
  activo: boolean
  /** El servidor acepta este deposito como origen para el usuario actual. */
  puedeOrigen: boolean
  stock: number
  stockReservado: number
  disponible: number
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  inventarioId: string
  inventarioNombre: string
  onSuccess?: () => void
}

export function TransferirStockDialog({
  open,
  onOpenChange,
  inventarioId,
  inventarioNombre,
  onSuccess,
}: Props) {
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [data, setData] = useState<DepositoStock[]>([])
  const [discrepancia, setDiscrepancia] = useState(0)
  const [stockTotal, setStockTotal] = useState(0)
  const [origen, setOrigen] = useState<string>("")
  const [destino, setDestino] = useState<string>("")
  const [cantidad, setCantidad] = useState<string>("")
  const [motivo, setMotivo] = useState<string>("")
  const [error, setError] = useState<string>("")
  const [errorCarga, setErrorCarga] = useState<unknown>(null)
  const id = useId()

  const cargar = useCallback(() => {
    setLoading(true)
    setErrorCarga(null)
    leerApi(`/api/inventario/${inventarioId}/depositos`)
      .then((res) => {
        const rows: DepositoStock[] = res.data || []
        setData(rows)
        setDiscrepancia(res.discrepancia ?? 0)
        setStockTotal(res.item?.stockTotal ?? 0)
        // Default origen = primer depósito con stock > 0
        const conStock = rows.find((d) => d.activo && d.puedeOrigen && d.disponible > 0)
        if (conStock) setOrigen(conStock.depositoId)
      })
      .catch((err) => {
        setData([])
        setErrorCarga(err)
      })
      .finally(() => setLoading(false))
  }, [inventarioId])

  useEffect(() => {
    if (!open) return
    setError("")
    setOrigen("")
    setDestino("")
    setCantidad("")
    setMotivo("")
    cargar()
  }, [open, cargar])

  const origenRow = useMemo(() => data.find((d) => d.depositoId === origen), [data, origen])
  const destinoRow = useMemo(() => data.find((d) => d.depositoId === destino), [data, destino])
  const destinosDisponibles = useMemo(
    () => data.filter((d) => d.activo && d.depositoId !== origen),
    [data, origen]
  )
  const cantNum = Number(cantidad)
  const cantInvalida = !Number.isFinite(cantNum) || cantNum <= 0 || !Number.isInteger(cantNum)
  const excedeOrigen = origenRow ? cantNum > origenRow.disponible : false

  const handleSubmit = async () => {
    setError("")
    if (!origen || !destino) {
      setError("Seleccioná origen y destino")
      return
    }
    if (origen === destino) {
      setError("El origen y el destino tienen que ser distintos")
      return
    }
    if (cantInvalida) {
      setError("La cantidad tiene que ser un número entero mayor a 0")
      return
    }
    if (excedeOrigen) {
      setError(`No alcanza el stock del origen: hay ${origenRow?.disponible} disponibles`)
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch(`/api/inventario/${inventarioId}/transferir`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          depositoOrigenId: origen,
          depositoDestinoId: destino,
          cantidad: cantNum,
          motivo: motivo.trim() || null,
        }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || "Error al transferir")
      }
      onSuccess?.()
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al transferir")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Warehouse className="h-4 w-4" />
            Transferir stock
          </DialogTitle>
          <p className="text-xs text-muted-foreground truncate">{inventarioNombre}</p>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-8">
            <AroCarga className="h-5 w-5 text-muted-foreground" />
          </div>
        ) : errorCarga != null ? (
          <ErrorDeCarga que="los depósitos" error={errorCarga} onReintentar={cargar} />
        ) : data.length < 2 ? (
          <div className="text-sm text-muted-foreground py-4 text-center">
            Necesitás al menos 2 depósitos activos para transferir.{" "}
            <a href="/configuracion/depositos" className="underline text-primary">
              Gestionar depósitos
            </a>
          </div>
        ) : !data.some((d) => d.activo && d.puedeOrigen) ? (
          <div className="text-sm text-muted-foreground py-4 text-center">
            Tu sucursal no tiene depósitos con este producto para transferir.
          </div>
        ) : (
          <div className="space-y-3 py-2">
            {discrepancia !== 0 && (
              <div className="flex items-start gap-2 text-xs rounded-md border border-warning/40 bg-warning/10 p-2 text-warning-text">
                <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                <div>
                  Stock total ({stockTotal}) no coincide con suma por depósito (
                  {stockTotal - discrepancia}). Diferencia: {discrepancia}.
                  Las transferencias funcionan; el desbalance se corrige al asignar movimientos por depósito.
                </div>
              </div>
            )}

            <div>
              <Label htmlFor={`${id}-origen`} className="text-xs">Origen</Label>
              <Select value={origen} onValueChange={setOrigen}>
                <SelectTrigger id={`${id}-origen`} className="mt-1">
                  <SelectValue placeholder="Seleccionar depósito origen" />
                </SelectTrigger>
                <SelectContent>
                  {data.filter((d) => d.activo && d.puedeOrigen).map((d) => (
                    <SelectItem key={d.depositoId} value={d.depositoId}>
                      <div className="flex items-center gap-2">
                        {d.principal && <Star className="h-3 w-3 text-warning" />}
                        <span>{d.depositoNombre}</span>
                        <Badge variant="secondary" className="text-xs">
                          {d.disponible} disp.
                        </Badge>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {origenRow && (
                <p className="text-xs text-muted-foreground mt-1">
                  Stock {origenRow.stock} · Reservado {origenRow.stockReservado} · Disponible {origenRow.disponible}
                </p>
              )}
            </div>

            <div className="flex justify-center">
              <ArrowRight className="h-4 w-4 text-muted-foreground" />
            </div>

            <div>
              <Label htmlFor={`${id}-destino`} className="text-xs">Destino</Label>
              <Select value={destino} onValueChange={setDestino}>
                <SelectTrigger id={`${id}-destino`} className="mt-1">
                  <SelectValue placeholder="Seleccionar depósito destino" />
                </SelectTrigger>
                <SelectContent>
                  {destinosDisponibles.length === 0 ? (
                    <div className="px-2 py-1.5 text-xs text-muted-foreground">
                      Sin destinos disponibles
                    </div>
                  ) : (
                    destinosDisponibles.map((d) => (
                      <SelectItem key={d.depositoId} value={d.depositoId}>
                        <div className="flex items-center gap-2">
                          {d.principal && <Star className="h-3 w-3 text-warning" />}
                          <span>{d.depositoNombre}</span>
                          <Badge variant="outline" className="text-xs">
                            +{d.stock}
                          </Badge>
                        </div>
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
              {destinoRow && (
                <p className="text-xs text-muted-foreground mt-1">
                  Stock actual {destinoRow.stock}
                </p>
              )}
            </div>

            <div>
              <Label htmlFor={`${id}-cantidad`} className="text-xs">Cantidad</Label>
              <Input
                id={`${id}-cantidad`}
                type="number"
                min={1}
                step={1}
                max={origenRow?.disponible ?? undefined}
                value={cantidad}
                onChange={(e) => setCantidad(e.target.value)}
                placeholder="0"
                className="mt-1"
              />
              {excedeOrigen && (
                <p className="text-xs text-destructive-text mt-1">
                  No alcanza: hay {origenRow?.disponible} disponibles en el origen
                </p>
              )}
            </div>

            <div>
              <Label htmlFor={`${id}-motivo`} className="text-xs">Motivo (opcional)</Label>
              <Input
                id={`${id}-motivo`}
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder="Reposición, redistribución, etc."
                className="mt-1"
                maxLength={500}
              />
            </div>

            {error && <p role="alert" className="text-sm text-destructive-text">{error}</p>}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            Cancelar
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={loading ||
              data.length < 2 ||
              !origen ||
              !destino ||
              cantInvalida ||
              excedeOrigen}
            loading={submitting}
          >
            Transferir
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
