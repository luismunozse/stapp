"use client"

import { useState, useEffect, useCallback } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import useSWR from "swr"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { StatusPill, type StatusTone } from "@/components/ui/status-pill"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import {
  Plus,
  ClipboardCheck,
  CheckCircle2,
  XCircle,
  Clock,
  PlayCircle,
} from "lucide-react"
import { PageShell } from "@/components/ui/page-shell"
import { useCurrency } from "@/contexts/currency-context"
import { ejemplosTextos } from "@/lib/rubros/ejemplos-textos"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"

interface Conteo {
  id: string
  nombre: string
  estado: "EN_PROGRESO" | "FINALIZADO" | "CANCELADO"
  depositoId: string | null
  depositoNombre: string | null
  tipo: "COMPLETO" | "PARCIAL" | "CICLICO"
  totalItems: number
  itemsContados: number
  itemsDiferencia: number
  itemsAjustados: number
  aplicarAjustes: boolean
  iniciadoAt: string
  finalizadoAt: string | null
  createdAt: string
}

interface Deposito {
  id: string
  nombre: string
  principal: boolean
}

const TIPO_CONTEO: Record<Conteo["tipo"], string> = {
  COMPLETO: "Completo",
  PARCIAL: "Parcial",
  CICLICO: "Cíclico",
}

const CONTEO_ESTADO: Record<Conteo["estado"], { label: string; tone: StatusTone; icon: typeof PlayCircle }> = {
  EN_PROGRESO: { label: "En progreso", tone: "info", icon: PlayCircle },
  FINALIZADO: { label: "Finalizado", tone: "success", icon: CheckCircle2 },
  CANCELADO: { label: "Cancelado", tone: "muted", icon: XCircle },
}

function estadoBadge(estado: Conteo["estado"]) {
  const e = CONTEO_ESTADO[estado]
  if (!e) return null
  return (
    <StatusPill tone={e.tone} icon={e.icon}>
      {e.label}
    </StatusPill>
  )
}

export default function ConteosPage() {
  const router = useRouter()
  const { timezone, rubro } = useCurrency()
  const te = useTextosEquipo()
  const { data: conteosRes, error: errorConteos, isLoading, mutate } = useSWR<{ data: Conteo[] }>("/api/conteos", leerApi)
  const { data: depositosRes, error: errorDepositos } = useSWR<{ data: Deposito[] }>("/api/depositos", leerApi)
  const conteos = conteosRes?.data || []
  const depositos = depositosRes?.data || []

  const [dialogOpen, setDialogOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState("")

  // form
  const [nombre, setNombre] = useState("")
  const [depositoId, setDepositoId] = useState<string>("__all__")
  const [tipo, setTipo] = useState<"COMPLETO" | "PARCIAL" | "CICLICO">("PARCIAL")
  const [categoria, setCategoria] = useState("")
  const [tipoDispositivo, setTipoDispositivo] = useState("")
  const [soloConStock, setSoloConStock] = useState(true)
  const [aplicarAjustes, setAplicarAjustes] = useState(true)
  const [notas, setNotas] = useState("")

  const resetForm = useCallback(() => {
    const today = new Date().toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", timeZone: timezone })
    setNombre(`Conteo ${today}`)
    setDepositoId("__all__")
    setTipo("PARCIAL")
    setCategoria("")
    setTipoDispositivo("")
    setSoloConStock(true)
    setAplicarAjustes(true)
    setNotas("")
    setError("")
  }, [])

  useEffect(() => {
    if (dialogOpen) resetForm()
  }, [dialogOpen, resetForm])

  const handleCreate = async () => {
    setError("")
    if (!nombre.trim()) {
      setError("Ponele un nombre al conteo")
      return
    }
    setCreating(true)
    try {
      const res = await fetch("/api/conteos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nombre: nombre.trim(),
          depositoId: depositoId === "__all__" ? null : depositoId,
          tipo,
          aplicarAjustes,
          notas: notas.trim() || null,
          filtros: {
            categoria: categoria.trim() || null,
            tipoDispositivo: tipoDispositivo.trim() || null,
            soloConStock,
          },
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Error al crear conteo")
      setDialogOpen(false)
      mutate()
      router.push(`/inventario/conteos/${json.conteoId}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al crear conteo")
    } finally {
      setCreating(false)
    }
  }

  return (
    <PageShell
      title="Conteos físicos"
      description="Contá lo que hay y comparalo con el sistema. Al finalizar se ajustan las diferencias."
      icon={ClipboardCheck}
      backHref="/inventario"
      actions={
        <Button onClick={() => setDialogOpen(true)}>
          <Plus className="h-4 w-4 mr-1" /> Nuevo conteo
        </Button>
      }
    >
      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <AroCarga className="h-6 w-6 text-muted-foreground" />
        </div>
      ) : !conteosRes ? (
        <ErrorDeCarga que="los conteos" error={errorConteos} onReintentar={() => mutate()} />
      ) : conteos.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            Sin conteos todavía. Creá uno para empezar.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {errorConteos && <ErrorDeCarga que="los conteos" error={errorConteos} conDatos onReintentar={() => mutate()} />}
          {conteos.map((c) => {
            const pct = c.totalItems > 0 ? Math.round((c.itemsContados / c.totalItems) * 100) : 0
            return (
              <Link key={c.id} href={`/inventario/conteos/${c.id}`}>
                <Card className="hover:bg-muted/40 transition-colors cursor-pointer">
                  <CardContent className="p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold truncate">{c.nombre}</span>
                        {estadoBadge(c.estado)}
                        <Badge variant="secondary" className="text-xs">{TIPO_CONTEO[c.tipo] ?? c.tipo}</Badge>
                        {c.depositoNombre && (
                          <Badge variant="outline" className="text-xs">{c.depositoNombre}</Badge>
                        )}
                        {!c.aplicarAjustes && (
                          <Badge variant="outline" className="text-xs border-warning/60 text-warning-text">
                            Solo reporte
                          </Badge>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground mt-1 flex items-center gap-3">
                        <span className="flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {new Date(c.iniciadoAt).toLocaleString("es-AR", {
                            day: "2-digit",
                            month: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                            timeZone: timezone,
                          })}
                        </span>
                        <span>
                          {c.itemsContados}/{c.totalItems} contados ({pct}%)
                        </span>
                        {c.itemsDiferencia > 0 && (
                          <span className="text-warning-text">
                            {c.itemsDiferencia} con diferencia
                          </span>
                        )}
                        {c.estado === "FINALIZADO" && c.itemsAjustados > 0 && (
                          <span className="text-success-text">
                            {c.itemsAjustados} ajustes aplicados
                          </span>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            )
          })}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Nuevo conteo físico</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label htmlFor="conteo-nombre">Nombre</Label>
              <Input
                id="conteo-nombre"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="Conteo enero, Auditoría sucursal..."
                className="mt-1"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="conteo-tipo">Tipo</Label>
                <Select value={tipo} onValueChange={(v) => setTipo(v as any)}>
                  <SelectTrigger id="conteo-tipo" className="mt-1"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="COMPLETO">Completo</SelectItem>
                    <SelectItem value="PARCIAL">Parcial</SelectItem>
                    <SelectItem value="CICLICO">Cíclico</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="conteo-deposito">Depósito</Label>
                <Select value={depositoId} onValueChange={setDepositoId}>
                  <SelectTrigger id="conteo-deposito" className="mt-1"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">Todos (global)</SelectItem>
                    {depositos.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.nombre}{d.principal ? " (principal)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {errorDepositos && !depositosRes && (
                  <p role="alert" className="mt-1 text-xs text-destructive-text">No pudimos cargar los depósitos.</p>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="conteo-categoria">Categoría (opcional)</Label>
                <Input
                  id="conteo-categoria"
                  value={categoria}
                  onChange={(e) => setCategoria(e.target.value)}
                  placeholder="Filtrar por categoría"
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="conteo-equipo">Tipo de {te.equipo} (opcional)</Label>
                <Input
                  id="conteo-equipo"
                  value={tipoDispositivo}
                  onChange={(e) => setTipoDispositivo(e.target.value.toUpperCase())}
                  placeholder={ejemplosTextos(rubro).tipos}
                  className="mt-1"
                />
              </div>
            </div>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <div className="text-sm font-medium">Solo ítems con stock</div>
                <div className="text-xs text-muted-foreground">
                  Deja afuera los que están en 0. Sirve para un conteo rápido.
                </div>
              </div>
              <Switch aria-label="Solo ítems con stock" checked={soloConStock} onCheckedChange={setSoloConStock} />
            </div>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <div className="text-sm font-medium">Aplicar ajustes al finalizar</div>
                <div className="text-xs text-muted-foreground">
                  Si lo desactivás, el conteo queda como reporte sin tocar el stock real.
                </div>
              </div>
              <Switch aria-label="Aplicar ajustes al finalizar" checked={aplicarAjustes} onCheckedChange={setAplicarAjustes} />
            </div>
            <div>
              <Label htmlFor="conteo-notas">Notas (opcional)</Label>
              <Input
                id="conteo-notas"
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                placeholder="Motivo, contexto..."
                className="mt-1"
              />
            </div>
            {error && <p role="alert" className="text-sm text-destructive-text">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={creating}>
              Cancelar
            </Button>
            <Button onClick={handleCreate} disabled={creating}>
              {creating && <AroCarga className="h-4 w-4 mr-1" />}
              Iniciar conteo
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}
