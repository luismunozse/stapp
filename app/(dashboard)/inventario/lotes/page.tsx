"use client"

import { useState, useMemo } from "react"
import useSWR from "swr"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Layers,
  CalendarClock,
  AlertTriangle,
  Trash2,
  RefreshCw,
} from "lucide-react"
import { PageShell } from "@/components/ui/page-shell"
import { useCurrency } from "@/contexts/currency-context"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"
import { useModal } from "@/contexts/modal-context"

interface LoteVencer {
  lote_id: string
  inventario_id: string
  codigo: string | null
  nombre: string
  numero_lote: string
  cantidad_actual: number
  fecha_vencimiento: string | null
  dias_restantes: number | null
  deposito_id: string | null
  deposito_nombre: string | null
  estado: "ACTIVO" | "AGOTADO" | "VENCIDO" | "BLOQUEADO"
}

const ESTADO_LOTE: Record<LoteVencer["estado"], string> = {
  ACTIVO: "Activo",
  AGOTADO: "Agotado",
  VENCIDO: "Vencido",
  BLOQUEADO: "Bloqueado",
}

export default function LotesPage() {
  const { formatDate } = useCurrency()
  const [dias, setDias] = useState<string>("30")
  const [marking, setMarking] = useState(false)
  const [error, setError] = useState("")
  const [okMsg, setOkMsg] = useState("")

  const { confirm } = useModal()
  const { data, error: errorCarga, isLoading, mutate } = useSWR<{ data: LoteVencer[] }>(
    `/api/inventario/lotes/proximos-vencer?dias=${dias}`,
    leerApi
  )

  const lotes = data?.data ?? []

  const stats = useMemo(() => {
    const vencidos = lotes.filter((l) => (l.dias_restantes ?? 1) < 0).length
    const urgentes = lotes.filter(
      (l) => (l.dias_restantes ?? 999) >= 0 && (l.dias_restantes ?? 999) <= 7
    ).length
    const proximos = lotes.length
    return { vencidos, urgentes, proximos }
  }, [lotes])

  const handleMarcarVencidos = async () => {
    const ok = await confirm({
      title: "Dar de baja los lotes vencidos",
      description: `${stats.vencidos === 1 ? "Se marca 1 lote como vencido y sus unidades se descuentan" : `Se marcan ${stats.vencidos} lotes como vencidos y sus unidades se descuentan`} del stock.`,
      confirmText: "Dar de baja",
      variant: "danger",
    })
    if (!ok) return
    setError("")
    setOkMsg("")
    setMarking(true)
    try {
      const res = await fetch("/api/inventario/lotes/marcar-vencidos", { method: "POST" })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "No pudimos marcar los lotes vencidos")
      setOkMsg(
        json.count === 1
          ? "Se marcó 1 lote como vencido y se descontó del stock."
          : `Se marcaron ${json.count} lotes como vencidos y se descontaron del stock.`
      )
      mutate()
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos marcar los lotes vencidos")
    } finally {
      setMarking(false)
    }
  }

  return (
    <PageShell
      title="Lotes y vencimientos"
      description="Lotes activos próximos a vencer y vencidos pendientes de baja"
      icon={Layers}
      backHref="/inventario"
      actions={
        <>
          <Select value={dias} onValueChange={setDias}>
            <SelectTrigger className="w-[140px]" aria-label="Vencen en">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="7">Próx. 7 días</SelectItem>
              <SelectItem value="15">Próx. 15 días</SelectItem>
              <SelectItem value="30">Próx. 30 días</SelectItem>
              <SelectItem value="60">Próx. 60 días</SelectItem>
              <SelectItem value="90">Próx. 90 días</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={() => mutate()} disabled={isLoading}>
            <RefreshCw className={`h-4 w-4 mr-1 ${isLoading ? "animate-spin" : ""}`} />
            Recargar
          </Button>
          <Button
            variant="destructive"
            onClick={handleMarcarVencidos}
            disabled={marking || stats.vencidos === 0}
          >
            {marking ? (
              <AroCarga className="h-4 w-4 mr-1" />
            ) : (
              <Trash2 className="h-4 w-4 mr-1" />
            )}
            Marcar vencidos ({stats.vencidos})
          </Button>
        </>
      }
    >
      {error && (
        <div role="alert" className="flex items-start gap-2 text-sm rounded-md border border-destructive/30 bg-destructive/5 text-destructive-text p-3">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          {error}
        </div>
      )}
      {okMsg && (
        <div role="status" className="text-sm rounded-md border border-success/40 bg-success/10 text-success-text p-3">
          {okMsg}
        </div>
      )}

      {errorCarga && data && <ErrorDeCarga que="los lotes" error={errorCarga} conDatos onReintentar={() => mutate()} />}
      {/* Sin datos, un 0 en "Vencidos" sería mentira. */}
      {data && <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">En el rango</p>
            <p className="text-2xl font-bold">{stats.proximos}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Vencen en 7 días o menos</p>
            <p className="text-2xl font-bold text-warning-text">{stats.urgentes}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Vencidos sin procesar</p>
            <p className="text-2xl font-bold text-destructive-text">{stats.vencidos}</p>
          </CardContent>
        </Card>
      </div>}

      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="flex items-center justify-center py-12">
              <AroCarga className="h-6 w-6 text-muted-foreground" />
            </div>
          ) : !data ? (
            <ErrorDeCarga que="los lotes" error={errorCarga} onReintentar={() => mutate()} />
          ) : lotes.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted-foreground">
              No hay lotes próximos a vencer en este rango.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-xs uppercase">
                  <tr>
                    <th className="text-left p-3">Ítem</th>
                    <th className="text-left p-3">Lote</th>
                    <th className="text-right p-3">Cantidad</th>
                    <th className="text-left p-3">Depósito</th>
                    <th className="text-left p-3">Vence</th>
                    <th className="text-left p-3">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {lotes.map((l) => {
                    const dr = l.dias_restantes ?? 0
                    const vencido = dr < 0
                    const urgente = dr >= 0 && dr <= 7
                    return (
                      <tr key={l.lote_id} className="border-t hover:bg-muted/40">
                        <td className="p-3">
                          <span className="font-medium">{l.nombre}</span>
                          {l.codigo && (
                            <div className="text-xs text-muted-foreground">{l.codigo}</div>
                          )}
                        </td>
                        <td className="p-3 font-mono text-xs">{l.numero_lote}</td>
                        <td className="p-3 text-right">{l.cantidad_actual}</td>
                        <td className="p-3 text-xs text-muted-foreground">
                          {l.deposito_nombre ?? "—"}
                        </td>
                        <td className="p-3">
                          {l.fecha_vencimiento ? (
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
                              <span className="text-xs ml-1">
                                ({dr === 0 ? "hoy" : dr < 0 ? `hace ${-dr} ${dr === -1 ? "día" : "días"}` : `en ${dr} ${dr === 1 ? "día" : "días"}`})
                              </span>
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="p-3">
                          <Badge
                            variant="outline"
                            className={`text-xs ${
                              l.estado === "VENCIDO"
                                ? "border-destructive/60 text-destructive-text"
                                : l.estado === "BLOQUEADO"
                                ? "border-warning/60 text-warning-text"
                                : "border-success/60 text-success-text"
                            }`}
                          >
                            {ESTADO_LOTE[l.estado] ?? l.estado}
                          </Badge>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </PageShell>
  )
}
