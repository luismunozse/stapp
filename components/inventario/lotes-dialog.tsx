"use client"

import { useEffect, useId, useMemo, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { StatusPill, type StatusTone } from "@/components/ui/status-pill"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Layers,
  Plus,
  AlertTriangle,
  CalendarClock,
  Star,
} from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"
import { MoneyInput } from "@/components/ui/money-input"

interface Lote {
  id: string
  numero_lote: string
  cantidad_inicial: number
  cantidad_actual: number
  costo_unitario: number | null
  fecha_vencimiento: string | null
  fecha_recepcion: string | null
  estado: "ACTIVO" | "AGOTADO" | "VENCIDO" | "BLOQUEADO"
  deposito_id: string | null
  notas: string | null
}

interface Deposito {
  id: string
  nombre: string
  principal: boolean
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  inventarioId: string
  inventarioNombre: string
  onSuccess?: () => void
}

function estadoBadge(estado: Lote["estado"]) {
  const map: Record<Lote["estado"], { label: string; tone: StatusTone }> = {
    ACTIVO: { label: "Activo", tone: "success" },
    AGOTADO: { label: "Agotado", tone: "muted" },
    VENCIDO: { label: "Vencido", tone: "danger" },
    BLOQUEADO: { label: "Bloqueado", tone: "warning" },
  }
  const m = map[estado]
  return (
    <StatusPill tone={m.tone} size="sm" className="text-xs">
      {m.label}
    </StatusPill>
  )
}

function diasParaVencer(fecha: string | null): number | null {
  if (!fecha) return null
  const d = new Date(fecha)
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  d.setHours(0, 0, 0, 0)
  return Math.round((d.getTime() - now.getTime()) / 86400000)
}

export function LotesDialog({
  open,
  onOpenChange,
  inventarioId,
  inventarioNombre,
  onSuccess,
}: Props) {
  const { formatDate } = useCurrency()
  const id = useId()
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [lotes, setLotes] = useState<Lote[]>([])
  const [depositos, setDepositos] = useState<Deposito[]>([])
  const [error, setError] = useState("")
  const [errorLotes, setErrorLotes] = useState<unknown>(null)
  const [errorDepositos, setErrorDepositos] = useState<unknown>(null)
  const [okMsg, setOkMsg] = useState("")

  // form
  const [numeroLote, setNumeroLote] = useState("")
  const [cantidad, setCantidad] = useState("")
  const [costo, setCosto] = useState<number | null>(null)
  const [costoInvalido, setCostoInvalido] = useState(false)
  const [vencimiento, setVencimiento] = useState("")
  const [depositoId, setDepositoId] = useState<string>("__default__")
  const [notas, setNotas] = useState("")

  const loadLotes = async () => {
    setLoading(true)
    // Por separado: sin los depósitos igual se pueden ver los lotes y cargar en el principal.
    const [resLotes, resDepositos] = await Promise.allSettled([
      leerApi(`/api/inventario/${inventarioId}/lotes`),
      leerApi(`/api/depositos`),
    ])
    if (resLotes.status === "fulfilled") setLotes(resLotes.value.data ?? [])
    if (resDepositos.status === "fulfilled") setDepositos(resDepositos.value.data ?? [])
    setErrorLotes(resLotes.status === "rejected" ? resLotes.reason : null)
    setErrorDepositos(resDepositos.status === "rejected" ? resDepositos.reason : null)
    setLoading(false)
  }

  useEffect(() => {
    if (!open) return
    setLotes([])
    setNumeroLote("")
    setCantidad("")
    setCosto(null)
    setCostoInvalido(false)
    setVencimiento("")
    setDepositoId("__default__")
    setNotas("")
    setOkMsg("")
    setError("")
    loadLotes()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, inventarioId])

  const cantNum = Number(cantidad)
  const cantInvalida = !Number.isFinite(cantNum) || cantNum <= 0 || !Number.isInteger(cantNum)

  const handleSubmit = async () => {
    setError("")
    setOkMsg("")
    if (!numeroLote.trim()) {
      setError("Falta el número de lote")
      return
    }
    if (cantInvalida) {
      setError("La cantidad tiene que ser un número entero mayor a 0")
      return
    }
    if (costoInvalido) {
      setError("Revisá el costo unitario: no se entiende el importe")
      return
    }
    setSubmitting(true)
    try {
      const body = {
        numeroLote: numeroLote.trim(),
        cantidad: cantNum,
        costoUnitario: costo,
        fechaVencimiento: vencimiento || null,
        depositoId: depositoId === "__default__" ? null : depositoId,
        notas: notas.trim() || null,
      }
      const res = await fetch(`/api/inventario/${inventarioId}/lotes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || "Error al guardar lote")
      }
      setOkMsg("Lote registrado correctamente")
      setNumeroLote("")
      setCantidad("")
      setCosto(null)
      setVencimiento("")
      setNotas("")
      onSuccess?.()
      await loadLotes()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al guardar lote")
    } finally {
      setSubmitting(false)
    }
  }

  const totalActivo = useMemo(
    () => lotes.filter((l) => l.estado === "ACTIVO").reduce((acc, l) => acc + l.cantidad_actual, 0),
    [lotes]
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Layers className="h-4 w-4" />
            Lotes / Vencimientos
          </DialogTitle>
          <p className="text-xs text-muted-foreground truncate">{inventarioNombre}</p>
        </DialogHeader>

        <div className="grid md:grid-cols-2 gap-4">
          {/* Form nuevo lote */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Plus className="h-4 w-4 text-muted-foreground" />
              <h3 className="text-sm font-semibold">Nuevo lote / entrada</h3>
            </div>
            <div>
              <Label htmlFor={`${id}-numero`} className="text-xs">Número de lote</Label>
              <Input
                id={`${id}-numero`}
                value={numeroLote}
                onChange={(e) => setNumeroLote(e.target.value)}
                placeholder="L2024-0001"
                className="mt-1"
                maxLength={120}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label htmlFor={`${id}-cantidad`} className="text-xs">Cantidad</Label>
                <Input
                  id={`${id}-cantidad`}
                  type="number"
                  min={1}
                  step={1}
                  value={cantidad}
                  onChange={(e) => setCantidad(e.target.value)}
                  placeholder="0"
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor={`${id}-costo`} className="text-xs">Costo unitario</Label>
                <MoneyInput
                  id={`${id}-costo`}
                  value={costo}
                  onValueChange={(monto, { invalido }) => {
                    setCosto(monto)
                    setCostoInvalido(invalido)
                  }}
                  className="mt-1"
                />
              </div>
            </div>
            <div>
              <Label htmlFor={`${id}-vence`} className="text-xs">Fecha de vencimiento (opcional)</Label>
              <Input
                id={`${id}-vence`}
                type="date"
                value={vencimiento}
                onChange={(e) => setVencimiento(e.target.value)}
                className="mt-1"
              />
            </div>
            <div>
              <Label htmlFor={`${id}-deposito`} className="text-xs">Depósito</Label>
              <Select value={depositoId} onValueChange={setDepositoId}>
                <SelectTrigger id={`${id}-deposito`} className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__default__">Principal (predeterminado)</SelectItem>
                  {depositos.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      <span className="flex items-center gap-1">
                        {d.principal && <Star className="h-3 w-3 text-warning" />}
                        {d.nombre}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errorDepositos != null && (
                <p role="alert" className="mt-1 text-xs text-destructive-text">
                  No pudimos cargar los depósitos: la entrada va al principal.
                </p>
              )}
            </div>
            <div>
              <Label htmlFor={`${id}-notas`} className="text-xs">Notas</Label>
              <Input
                id={`${id}-notas`}
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                placeholder="Orden de compra, proveedor, observaciones..."
                className="mt-1"
                maxLength={500}
              />
            </div>
            {error && <p role="alert" className="text-xs text-destructive-text">{error}</p>}
            {okMsg && <p role="status" className="text-xs text-success-text">{okMsg}</p>}
            <Button onClick={handleSubmit} className="w-full" loading={submitting}>
              Registrar entrada
            </Button>
          </div>

          {/* Lista lotes */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Lotes existentes</h3>
              <Badge variant="secondary" className="text-xs">
                Total activo: {totalActivo}
              </Badge>
            </div>
            {loading ? (
              <div className="flex items-center justify-center py-6">
                <AroCarga className="h-4 w-4 text-muted-foreground" />
              </div>
            ) : errorLotes != null && lotes.length === 0 ? (
              <ErrorDeCarga que="los lotes" error={errorLotes} onReintentar={loadLotes} />
            ) : lotes.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">Sin lotes registrados</p>
            ) : (
              <div className="space-y-1.5 max-h-[400px] overflow-y-auto pr-1">
                {errorLotes != null && <ErrorDeCarga que="los lotes" error={errorLotes} conDatos onReintentar={loadLotes} />}
                {lotes.map((l) => {
                  const dias = diasParaVencer(l.fecha_vencimiento)
                  const urgente = dias !== null && dias <= 30 && l.estado === "ACTIVO"
                  const vencido = dias !== null && dias < 0
                  return (
                    <div
                      key={l.id}
                      className="rounded-md border p-2 text-xs space-y-1 hover:bg-muted/40"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium truncate">{l.numero_lote}</span>
                        {estadoBadge(l.estado)}
                      </div>
                      <div className="flex items-center justify-between text-muted-foreground">
                        <span>
                          {l.cantidad_actual} / {l.cantidad_inicial} u.
                        </span>
                        {l.fecha_vencimiento && (
                          <span
                            className={`flex items-center gap-1 ${
                              vencido
                                ? "text-destructive-text"
                                : urgente
                                ? "text-warning-text"
                                : ""
                            }`}
                          >
                            <CalendarClock className="h-3 w-3" />
                            {formatDate(l.fecha_vencimiento)}
                            {dias !== null && (
                              <span className="ml-1">
                                ({dias < 0 ? `hace ${-dias}d` : `${dias}d`})
                              </span>
                            )}
                          </span>
                        )}
                      </div>
                      {l.notas && (
                        <p className="text-xs text-muted-foreground truncate">{l.notas}</p>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
            {lotes.some((l) => {
              const d = diasParaVencer(l.fecha_vencimiento)
              return d !== null && d < 0 && l.estado === "ACTIVO"
            }) && (
              <div className="flex items-start gap-2 text-xs rounded-md border border-warning/40 bg-warning/10 p-2 text-warning-text">
                <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                <div>Tenés lotes vencidos sin procesar. Ejecutá "Marcar vencidos" desde Inventario / Lotes.</div>
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cerrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
