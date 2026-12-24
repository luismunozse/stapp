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
import { StatusPill } from "@/components/ui/status-pill"
import { serieEstado } from "@/components/inventario/serie-estado"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  ScanLine,
  Plus,
  Hash,
  Star,
  ShieldCheck,
} from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"
import { MoneyInput } from "@/components/ui/money-input"

interface Serie {
  id: string
  numero_serie: string
  lote_id: string | null
  estado:
    | "DISPONIBLE"
    | "RESERVADO"
    | "VENDIDO"
    | "GARANTIA_ACTIVA"
    | "DEVUELTO"
    | "BLOQUEADO"
  fecha_recepcion: string | null
  fecha_venta: string | null
  fecha_garantia_vence: string | null
  notas: string | null
}

interface Lote {
  id: string
  numero_lote: string
  estado: string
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


export function SeriesDialog({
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
  const [series, setSeries] = useState<Serie[]>([])
  const [lotes, setLotes] = useState<Lote[]>([])
  const [depositos, setDepositos] = useState<Deposito[]>([])
  const [search, setSearch] = useState("")
  const [estadoFilter, setEstadoFilter] = useState<string>("__all__")
  const [error, setError] = useState("")
  const [errorSeries, setErrorSeries] = useState<unknown>(null)
  const [errorLotes, setErrorLotes] = useState<unknown>(null)
  const [errorDepositos, setErrorDepositos] = useState<unknown>(null)
  const [okMsg, setOkMsg] = useState("")

  // form
  const [mode, setMode] = useState<"bulk" | "scan">("bulk")
  const [bulkText, setBulkText] = useState("")
  const [scanInput, setScanInput] = useState("")
  const [scanQueue, setScanQueue] = useState<string[]>([])
  const [loteId, setLoteId] = useState<string>("__none__")
  const [costo, setCosto] = useState<number | null>(null)
  const [costoInvalido, setCostoInvalido] = useState(false)
  const [garantiaDias, setGarantiaDias] = useState("")
  const [depositoId, setDepositoId] = useState<string>("__default__")

  const loadAll = async () => {
    setLoading(true)
    const params = new URLSearchParams()
    if (search.trim()) params.set("q", search.trim())
    if (estadoFilter !== "__all__") params.set("estado", estadoFilter)
    // Por separado: sin los lotes o los depósitos igual se pueden ver y cargar series.
    const [resSeries, resLotes, resDepositos] = await Promise.allSettled([
      leerApi(`/api/inventario/${inventarioId}/series?${params.toString()}`),
      leerApi(`/api/inventario/${inventarioId}/lotes?estado=ACTIVO`),
      leerApi(`/api/depositos`),
    ])
    if (resSeries.status === "fulfilled") setSeries(resSeries.value.data ?? [])
    if (resLotes.status === "fulfilled") setLotes(resLotes.value.data ?? [])
    if (resDepositos.status === "fulfilled") setDepositos(resDepositos.value.data ?? [])
    setErrorSeries(resSeries.status === "rejected" ? resSeries.reason : null)
    setErrorLotes(resLotes.status === "rejected" ? resLotes.reason : null)
    setErrorDepositos(resDepositos.status === "rejected" ? resDepositos.reason : null)
    setLoading(false)
  }

  useEffect(() => {
    if (!open) return
    setSeries([])
    setBulkText("")
    setScanInput("")
    setScanQueue([])
    setLoteId("__none__")
    setCosto(null)
    setCostoInvalido(false)
    setGarantiaDias("")
    setDepositoId("__default__")
    setError("")
    setOkMsg("")
    setSearch("")
    setEstadoFilter("__all__")
    loadAll()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, inventarioId])

  useEffect(() => {
    if (!open) return
    const t = setTimeout(loadAll, 250)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, estadoFilter])

  const parseBulk = (text: string): string[] => {
    return Array.from(
      new Set(
        text
          .split(/[\n,;\t]/)
          .map((s) => s.trim())
          .filter(Boolean)
      )
    )
  }

  const candidatos = useMemo(() => {
    if (mode === "bulk") return parseBulk(bulkText)
    return scanQueue
  }, [mode, bulkText, scanQueue])

  const addScan = () => {
    const v = scanInput.trim()
    if (!v) return
    setScanQueue((prev) => (prev.includes(v) ? prev : [...prev, v]))
    setScanInput("")
  }

  const removeScan = (s: string) =>
    setScanQueue((prev) => prev.filter((x) => x !== s))

  const handleSubmit = async () => {
    setError("")
    setOkMsg("")
    if (candidatos.length === 0) {
      setError("Ingresá al menos 1 número de serie")
      return
    }
    if (costoInvalido) {
      setError("Revisá el costo unitario: no se entiende el importe")
      return
    }
    setSubmitting(true)
    try {
      const body = {
        numerosSerie: candidatos,
        loteId: loteId === "__none__" ? null : loteId,
        costoUnitario: costo,
        depositoId: depositoId === "__default__" ? null : depositoId,
        garantiaDias: garantiaDias.trim() ? Number(garantiaDias) : null,
      }
      const res = await fetch(`/api/inventario/${inventarioId}/series`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Error al guardar series")
      setOkMsg(json.cantidad === 1 ? "Se registró 1 serie" : `Se registraron ${json.cantidad} series`)
      setBulkText("")
      setScanQueue([])
      onSuccess?.()
      await loadAll()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al guardar series")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100vw-1rem)] sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Hash className="h-4 w-4" />
            Números de serie
          </DialogTitle>
          <p className="text-xs text-muted-foreground truncate">{inventarioNombre}</p>
        </DialogHeader>

        <div className="grid md:grid-cols-2 gap-4">
          {/* Form ingreso */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Plus className="h-4 w-4 text-muted-foreground" />
              <h3 className="text-sm font-semibold">Ingresar series</h3>
            </div>

            <div className="flex gap-1">
              <Button
                size="sm"
                variant={mode === "bulk" ? "default" : "outline"}
                onClick={() => setMode("bulk")}
                className="h-7 text-xs flex-1"
              >
                Carga masiva
              </Button>
              <Button
                size="sm"
                variant={mode === "scan" ? "default" : "outline"}
                onClick={() => setMode("scan")}
                className="h-7 text-xs flex-1"
              >
                <ScanLine className="h-3 w-3 mr-1" />
                Escanear
              </Button>
            </div>

            {mode === "bulk" ? (
              <div>
                <Label htmlFor={`${id}-numeros`} className="text-xs">
                  Uno por línea, o separados por coma
                </Label>
                <Textarea
                  id={`${id}-numeros`}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={"SN001\nSN002\nSN003"}
                  className="mt-1 font-mono text-xs min-h-[120px]"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Detectados: {candidatos.length}
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <Label htmlFor={`${id}-escanear`} className="text-xs">Escaneá, o escribí y tocá Enter</Label>
                <Input
                  id={`${id}-escanear`}
                  autoFocus
                  value={scanInput}
                  onChange={(e) => setScanInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault()
                      addScan()
                    }
                  }}
                  placeholder="SN001"
                  className="font-mono text-xs"
                />
                <div className="border rounded-md p-2 min-h-[80px] max-h-[140px] overflow-y-auto flex flex-wrap gap-1">
                  {scanQueue.length === 0 ? (
                    <p className="text-xs text-muted-foreground">Todavía no escaneaste ninguna</p>
                  ) : (
                    scanQueue.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className="rounded-full border bg-secondary px-2 py-1 text-xs font-semibold text-secondary-foreground hover:bg-secondary/80"
                        onClick={() => removeScan(s)}
                        aria-label={`Quitar ${s}`}
                      >
                        {s} <span aria-hidden>×</span>
                      </button>
                    ))
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {scanQueue.length} {scanQueue.length === 1 ? "lista" : "listas"} para registrar
                </p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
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
              <div>
                <Label htmlFor={`${id}-garantia`} className="text-xs">Garantía (días)</Label>
                <Input
                  id={`${id}-garantia`}
                  type="number"
                  min={0}
                  max={3650}
                  step={1}
                  value={garantiaDias}
                  onChange={(e) => setGarantiaDias(e.target.value)}
                  placeholder="365"
                  className="mt-1"
                />
              </div>
            </div>

            <div>
              <Label htmlFor={`${id}-lote`} className="text-xs">Lote (opcional)</Label>
              <Select value={loteId} onValueChange={setLoteId}>
                <SelectTrigger id={`${id}-lote`} className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Sin lote</SelectItem>
                  {lotes.map((l) => (
                    <SelectItem key={l.id} value={l.id}>
                      {l.numero_lote}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errorLotes != null && (
                <p role="alert" className="mt-1 text-xs text-destructive-text">No pudimos cargar los lotes.</p>
              )}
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
                  No pudimos cargar los depósitos: las series van al principal.
                </p>
              )}
            </div>

            {error && <p role="alert" className="text-xs text-destructive-text">{error}</p>}
            {okMsg && <p role="status" className="text-xs text-success-text">{okMsg}</p>}

            <Button
              onClick={handleSubmit}
              disabled={candidatos.length === 0}
              className="w-full"
              loading={submitting}
            >
              Registrar {candidatos.length > 0 ? `(${candidatos.length})` : ""}
            </Button>
          </div>

          {/* Lista series */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Series existentes</h3>
              <Badge variant="secondary" className="text-xs">
                {series.length}
              </Badge>
            </div>
            <div className="flex gap-1">
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar número de serie..."
                aria-label="Buscar número de serie"
                className="h-8 text-xs"
              />
              <Select value={estadoFilter} onValueChange={setEstadoFilter}>
                <SelectTrigger className="h-8 text-xs w-[130px]" aria-label="Estado">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">Todos</SelectItem>
                  <SelectItem value="DISPONIBLE">Disponible</SelectItem>
                  <SelectItem value="RESERVADO">Reservado</SelectItem>
                  <SelectItem value="VENDIDO">Vendido</SelectItem>
                  <SelectItem value="GARANTIA_ACTIVA">Garantía</SelectItem>
                  <SelectItem value="DEVUELTO">Devuelto</SelectItem>
                  <SelectItem value="BLOQUEADO">Bloqueado</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {loading ? (
              <div className="flex items-center justify-center py-6">
                <AroCarga className="h-4 w-4 text-muted-foreground" />
              </div>
            ) : errorSeries != null && series.length === 0 ? (
              <ErrorDeCarga que="las series" error={errorSeries} onReintentar={loadAll} />
            ) : series.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">
                Sin series cargadas
              </p>
            ) : (
              <div className="space-y-1.5 max-h-[420px] overflow-y-auto pr-1">
                {errorSeries != null && <ErrorDeCarga que="las series" error={errorSeries} conDatos onReintentar={loadAll} />}
                {series.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-md border p-2 text-xs space-y-1 hover:bg-muted/40"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs truncate">{s.numero_serie}</span>
                      <StatusPill tone={serieEstado(s.estado).tone} size="sm" className="text-xs">
                        {serieEstado(s.estado).label}
                      </StatusPill>
                    </div>
                    {(s.fecha_venta || s.fecha_garantia_vence) && (
                      <div className="text-xs text-muted-foreground flex items-center gap-3">
                        {s.fecha_venta && (
                          <span>
                            Vendida: {formatDate(s.fecha_venta)}
                          </span>
                        )}
                        {s.fecha_garantia_vence && (
                          <span className="flex items-center gap-1">
                            <ShieldCheck className="h-3 w-3" />
                            {formatDate(s.fecha_garantia_vence)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ))}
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
