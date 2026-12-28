"use client"

import { useEffect, useMemo, useState } from "react"
import useSWR from "swr"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { StatCard } from "@/components/dashboard/stat-card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import {
  Percent,
  CheckCircle2,
  DollarSign,
  Download,
  TrendingUp,
  Wallet,
  Hash,
  Calendar as CalIcon,
  ExternalLink,
  RotateCcw,
} from "lucide-react"
import { toast } from "sonner"
import { useCurrency } from "@/contexts/currency-context"
import { useModal } from "@/contexts/modal-context"
import { cn } from "@/lib/utils"
import { EmptyState } from "@/components/ui/empty-state"
import { FieldSectionLabel } from "@/components/ui/field-section-label"
import { AnularPagoDialog } from "@/components/comisiones/anular-pago-dialog"
import {
  COMMISSION_ROLE_LABEL,
  commissionKindLabel,
  type CommissionBaseKind,
  type CommissionKind,
  type CommissionRole,
} from "@/lib/commissions/types"
import { round2 } from "@/lib/precios"
import { orderBaseBreakdown } from "@/lib/commissions/breakdown"
import { AroCarga } from "@/components/ui/spinner"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"
import { cuantos } from "@/lib/ordenes/cuantos"

interface Item {
  clave: string
  ordenId: string | null
  rol: CommissionRole
  tipo: CommissionKind
  pagoId: string | null
  tecnicoId: string
  tecnicoNombre: string
  codigoOrden: string | null
  numeroOrden: number
  dispositivo: string
  estado: string
  fechaCompletado: string | null
  costoFinal: number
  costoRepuestos: number
  ganancia: number
  // What the base was taken from (optional: older payloads omit them).
  montoOrden?: number | null
  baseTipo?: CommissionBaseKind | null
  porcentajeComision: number
  montoComision: number
  comisionPagada: boolean
  fechaPagoComision: string | null
}

interface ApiResp {
  items: Item[]
  resumen: Array<{
    tecnicoId: string
    tecnicoNombre: string
    totalOrdenes: number
    totalGanancia: number
    totalComision: number
    totalPendiente: number
  }>
}

function breakdownOf(i: Item) {
  return orderBaseBreakdown({
    tipo: i.tipo,
    pagado: i.comisionPagada,
    baseTipo: i.baseTipo,
    documentoTotal: i.costoFinal,
    documentoMonto: i.montoOrden,
    documentoCostoRepuestos: i.costoRepuestos,
  })
}

// A payout or a list counts orders, not rows: the technician and reception rows of one order are one order.
const countOrders = (rows: Item[]) => new Set(rows.map((i) => i.ordenId ?? i.clave)).size

const fetcher = async (url: string) => {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.json()
}

function toISODate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

type Preset = "semana" | "semana_pasada" | "mes" | "mes_pasado" | "30d" | "custom"

function rangePreset(p: Preset): { desde: string; hasta: string } {
  const hoy = new Date()
  hoy.setHours(0, 0, 0, 0)
  if (p === "semana" || p === "semana_pasada") {
    const dia = hoy.getDay()
    const diffLunes = dia === 0 ? -6 : 1 - dia
    const lunes = new Date(hoy)
    lunes.setDate(hoy.getDate() + diffLunes)
    if (p === "semana_pasada") lunes.setDate(lunes.getDate() - 7)
    const domingo = new Date(lunes)
    domingo.setDate(lunes.getDate() + 6)
    return { desde: toISODate(lunes), hasta: toISODate(domingo) }
  }
  if (p === "mes") {
    const inicio = new Date(hoy.getFullYear(), hoy.getMonth(), 1)
    const fin = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0)
    return { desde: toISODate(inicio), hasta: toISODate(fin) }
  }
  if (p === "mes_pasado") {
    const inicio = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)
    const fin = new Date(hoy.getFullYear(), hoy.getMonth(), 0)
    return { desde: toISODate(inicio), hasta: toISODate(fin) }
  }
  // 30d
  const desde = new Date(hoy)
  desde.setDate(hoy.getDate() - 29)
  return { desde: toISODate(desde), hasta: toISODate(hoy) }
}

interface Props {
  tecnicoId: string
  tecnicoNombre: string
  porcentajeDefault?: number
  readOnly?: boolean
}

export function TecnicoComisiones({ tecnicoId, tecnicoNombre, porcentajeDefault, readOnly = false }: Props) {
  const { formatPrice, formatDate } = useCurrency()
  const te = useTextosEquipo()
  const { confirm } = useModal()

  const [preset, setPreset] = useState<Preset>("mes")
  const initial = useMemo(() => rangePreset("mes"), [])
  const [desde, setDesde] = useState(initial.desde)
  const [hasta, setHasta] = useState(initial.hasta)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [paying, setPaying] = useState(false)
  const [anular, setAnular] = useState<{ pagoId: string | null; fecha: string | null } | null>(null)

  const qs = new URLSearchParams({ tecnicoId, rol: "todos" })
  if (desde) qs.set("desde", desde)
  if (hasta) qs.set("hasta", hasta + "T23:59:59")

  const { data, isLoading, error, mutate } = useSWR<ApiResp>(
    `/api/comisiones?${qs.toString()}`,
    fetcher,
    { revalidateOnFocus: false }
  )

  useEffect(() => {
    setSelected(new Set())
  }, [desde, hasta])

  const items = data?.items || []
  const pendientes = items.filter((i) => !i.comisionPagada)
  const pagadas = items.filter((i) => i.comisionPagada)

  const totalComision = items.reduce((acc, i) => acc + i.montoComision, 0)
  const totalPendiente = pendientes.reduce((acc, i) => acc + i.montoComision, 0)
  const totalPagado = pagadas.reduce((acc, i) => acc + i.montoComision, 0)
  // Base and averages describe repaired orders: only technician originals
  // count, so reception rows (their own base) and adjustments do not mix in.
  const tecnicoOriginales = items.filter((i) => i.rol === "TECNICO" && i.tipo === "ORIGINAL")
  const totalBase = tecnicoOriginales.reduce((acc, i) => acc + i.ganancia, 0)
  const ticketPromedio = tecnicoOriginales.length
    ? totalBase / tecnicoOriginales.length
    : 0
  const comisionPromedio = tecnicoOriginales.length
    ? tecnicoOriginales.reduce((acc, i) => acc + i.montoComision, 0) / tecnicoOriginales.length
    : 0

  // A zero-amount row can be listed but never paid.
  const pagable = (i: Item) => !i.comisionPagada && i.montoComision !== 0
  const pendientesIds = pendientes.filter(pagable).map((i) => i.clave)
  const allSelected =
    pendientesIds.length > 0 && pendientesIds.every((id) => selected.has(id))

  const toggleAll = () => {
    if (allSelected) setSelected(new Set())
    else setSelected(new Set(pendientesIds))
  }
  const toggleOne = (id: string) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelected(next)
  }

  const selectedItems = items.filter((i) => selected.has(i.clave) && pagable(i))

  const selectLabel = (i: Item) => {
    const kind = commissionKindLabel(i.tipo, "ORDEN")
    const doc = i.codigoOrden || (i.numeroOrden != null ? `#${i.numeroOrden}` : "")
    return `Seleccionar comisión ${doc}${kind ? (doc ? ` (${kind})` : kind) : ""}`.trim()
  }

  const totalSeleccionado = round2(selectedItems.reduce((acc, i) => acc + i.montoComision, 0))

  const applyPreset = (p: Preset) => {
    setPreset(p)
    if (p !== "custom") {
      const r = rangePreset(p)
      setDesde(r.desde)
      setHasta(r.hasta)
    }
  }

  const handlePagar = async () => {
    if (selectedItems.length === 0) return
    const ok = await confirm({
      title: "Liquidar comisiones",
      description:
        totalSeleccionado < 0
          ? `El total es negativo (${formatPrice(totalSeleccionado)}): se registra como descuento a favor del taller. ¿Confirmás?`
          : `¿Marcar ${cuantos(selectedItems.length, "comisión como pagada", "comisiones como pagadas")} a ${tecnicoNombre}? Total: ${formatPrice(totalSeleccionado)}`,
      confirmText: "Confirmar pago",
      variant: "info",
    })
    if (!ok) return
    setPaying(true)
    try {
      const res = await fetch("/api/comisiones/pagar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          beneficiarioId: tecnicoId,
          filas: selectedItems.map((r) => ({ clave: r.clave, monto: r.montoComision })),
        }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        toast.error(body?.error ?? "No se pudo liquidar")
        mutate()
        return
      }
      toast.success("Comisiones liquidadas")
      setSelected(new Set())
      mutate()
    } catch {
      toast.error("No se pudo liquidar")
    } finally {
      setPaying(false)
    }
  }

  const handleAnulado = () => {
    setSelected(new Set())
    mutate()
  }

  const exportCSV = () => {
    const headers = [
      "Orden", "Rol", te.Equipo, "Fecha completado",
      "Costo final", "Desc./NC", "Repuestos", "Base",
      "% Comisión", "Comisión", "Estado pago", "Fecha pago",
    ]
    const rows = items.map((i) => {
      // Only unpaid rows with a known base kind have a breakdown: the rest keep the frozen base alone.
      const lines = breakdownOf(i)
      const amountOf = (key: string) => lines.find((l) => l.key === key)?.amount ?? ""
      return [
      i.codigoOrden || `#${i.numeroOrden}`,
      COMMISSION_ROLE_LABEL[i.rol] ?? i.rol,
      i.dispositivo,
      i.fechaCompletado || "",
      amountOf("costoFinal"), amountOf("descuentos"), amountOf("repuestos"), i.ganancia,
      i.porcentajeComision, i.montoComision,
      i.comisionPagada ? "Pagada" : "Pendiente",
      i.fechaPagoComision || "",
      ]
    })
    const csv = [headers, ...rows]
      .map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))
      .join("\n")
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `comisiones_${tecnicoNombre}_${desde}_${hasta}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  // Payment history: paid rows grouped by payout, labelled with the payout day
  const pagosAgrupados = useMemo(() => {
    const map = new Map<string, { pagoId: string; fecha: string; total: number; ordenes: Item[] }>()
    for (const i of pagadas) {
      if (!i.pagoId || !i.fechaPagoComision) continue
      const cur = map.get(i.pagoId) || {
        pagoId: i.pagoId,
        fecha: i.fechaPagoComision.slice(0, 10),
        total: 0,
        ordenes: [],
      }
      cur.total += i.montoComision
      cur.ordenes.push(i)
      map.set(i.pagoId, cur)
    }
    return Array.from(map.values())
      .map((p) => ({ ...p, total: round2(p.total) }))
      .sort((a, b) => (a.fecha < b.fecha ? 1 : -1))
  }, [pagadas])

  const presetBtn = (p: Preset, label: string) => (
    <button
      key={p}
      onClick={() => applyPreset(p)}
      className={cn(
        "px-3 py-1.5 rounded-md text-xs font-medium border transition-colors",
        preset === p
          ? "bg-primary text-primary-foreground border-primary"
          : "bg-background hover:bg-muted border-input"
      )}
    >
      {label}
    </button>
  )

  return (
    <div className="space-y-4">
      {/* Filtros y acciones */}
      <div className="flex flex-wrap items-end gap-3 justify-between">
        <div className="flex flex-wrap gap-2">
          {presetBtn("semana", "Esta semana")}
          {presetBtn("semana_pasada", "Semana pasada")}
          {presetBtn("mes", "Este mes")}
          {presetBtn("mes_pasado", "Mes pasado")}
          {presetBtn("30d", "Últimos 30 días")}
          {presetBtn("custom", "Personalizado")}
        </div>
        <div className="flex flex-wrap gap-2 items-end max-sm:w-full">
          <div className="space-y-1 max-sm:min-w-[8.5rem] max-sm:flex-1">
            <Label htmlFor="comisiones-desde" className="text-xs text-muted-foreground">Desde</Label>
            <Input
              id="comisiones-desde"
              type="date"
              value={desde}
              onChange={(e) => { setDesde(e.target.value); setPreset("custom") }}
              className="h-9 w-full sm:w-[150px]"
            />
          </div>
          <div className="space-y-1 max-sm:min-w-[8.5rem] max-sm:flex-1">
            <Label htmlFor="comisiones-hasta" className="text-xs text-muted-foreground">Hasta</Label>
            <Input
              id="comisiones-hasta"
              type="date"
              value={hasta}
              onChange={(e) => { setHasta(e.target.value); setPreset("custom") }}
              className="h-9 w-full sm:w-[150px]"
            />
          </div>
          <Button variant="outline" size="sm" onClick={exportCSV} disabled={items.length === 0}>
            <Download className="h-4 w-4 mr-1.5" />
            CSV
          </Button>
        </div>
      </div>

      {/* KPIs */}
      {!error && (
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon={Wallet}
          title="Comisión pendiente"
          value={formatPrice(totalPendiente)}
          description={cuantos(countOrders(pendientes), "orden", "órdenes")}
          tone="default"
        />
        <StatCard
          icon={CheckCircle2}
          title="Comisión pagada"
          value={formatPrice(totalPagado)}
          description={cuantos(countOrders(pagadas), "orden", "órdenes")}
          tone="success"
        />
        <StatCard
          icon={TrendingUp}
          title="Base total (como técnico)"
          value={formatPrice(totalBase)}
          description={`Ticket prom. (como técnico) ${formatPrice(ticketPromedio)}`}
          tone="default"
        />
        <StatCard
          icon={Percent}
          title="Comisión promedio (como técnico)"
          value={formatPrice(comisionPromedio)}
          description={`% base: ${Number(porcentajeDefault ?? 0).toFixed(2)}%`}
          tone="default"
        />
      </div>
      )}

      {/* Barra de acción para selección */}
      {!readOnly && selectedItems.length > 0 && (
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 p-3 rounded-md bg-info-50 border border-info/30">
          <div className="text-sm text-info-700">
            <strong>{selectedItems.length}</strong> {selectedItems.length === 1 ? "seleccionada" : "seleccionadas"} · Total a pagar:{" "}
            <strong>{formatPrice(totalSeleccionado)}</strong>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setSelected(new Set())}>
              Limpiar
            </Button>
            <Button size="sm" onClick={handlePagar} disabled={paying}>
              {paying ? (
                <AroCarga className="h-4 w-4 mr-1.5" />
              ) : (
                <DollarSign className="h-4 w-4 mr-1.5" />
              )}
              Liquidar seleccionadas
            </Button>
          </div>
        </div>
      )}

      {/* Tabla de órdenes */}
      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="py-12 text-center text-muted-foreground flex items-center justify-center gap-2">
              <AroCarga className="h-4 w-4" /> Cargando comisiones…
            </div>
          ) : error ? (
            <div role="alert" className="py-12 text-center text-sm text-destructive-text">
              No se pudieron cargar las comisiones.
            </div>
          ) : items.length === 0 ? (
            <EmptyState icon={Hash} title="Sin órdenes" variant="search" />
          ) : (
            <>
              {/* Barra de selección todas pendientes */}
              {!readOnly && pendientesIds.length > 0 && (
                <div className="flex items-center gap-2 px-4 py-2 border-b bg-muted/30">
                  <input
                    aria-label="Seleccionar todas las pendientes"
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={allSelected}
                    onChange={toggleAll}
                  />
                  <span className="text-xs text-muted-foreground">
                    Seleccionar {cuantos(pendientesIds.length, "pendiente", "pendientes")} ({formatPrice(totalPendiente)})
                  </span>
                </div>
              )}

              <div className="divide-y">
                {items.map((i) => (
                  <div
                    key={i.clave}
                    className={cn(
                      "flex items-center gap-3 px-4 py-3 hover:bg-muted/30 transition-colors",
                      i.comisionPagada && "opacity-70"
                    )}
                  >
                    <div className="w-5 shrink-0">
                      {!readOnly && !i.comisionPagada && (
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-primary"
                          aria-label={selectLabel(i)}
                          checked={selected.has(i.clave)}
                          onChange={() => toggleOne(i.clave)}
                          disabled={!pagable(i)}
                        />
                      )}
                    </div>

                    <div className="flex-1 min-w-0 grid grid-cols-12 gap-2 items-center">
                      {/* Orden + dispositivo */}
                      <div className="col-span-12 sm:col-span-4 min-w-0">
                        <div className="flex items-center gap-1.5">
                          {i.ordenId ? (
                            <Link
                              href={`/ordenes/${i.ordenId}`}
                              className="inline-flex items-center gap-1 font-medium text-sm text-primary hover:underline"
                            >
                              {i.codigoOrden || `#${i.numeroOrden}`}
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                          ) : (
                            <span className="text-sm text-muted-foreground">—</span>
                          )}
                          {i.rol === "RECEPCION" && (
                            <Badge variant="outline" className="text-xs shrink-0">
                              {COMMISSION_ROLE_LABEL.RECEPCION}
                            </Badge>
                          )}
                          {commissionKindLabel(i.tipo, "ORDEN") && (
                            <Badge variant="secondary" className="text-xs shrink-0">
                              {commissionKindLabel(i.tipo, "ORDEN")}
                            </Badge>
                          )}
                        </div>
                        <div className="text-sm truncate">{i.dispositivo}</div>
                        <div className="flex items-center gap-1 text-xs text-muted-foreground">
                          <CalIcon className="h-3 w-3" />
                          {i.fechaCompletado ? formatDate(i.fechaCompletado) : "-"}
                        </div>
                      </div>

                      {/* Números */}
                      <div className="col-span-8 sm:col-span-5 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                        {breakdownOf(i).map((linea) => (
                          <div key={linea.key}>
                            <div className="text-muted-foreground">{linea.shortLabel}</div>
                            <div className={linea.subtracts ? "text-muted-foreground" : "font-medium"}>
                              {linea.subtracts ? "-" : ""}
                              {formatPrice(linea.amount)}
                            </div>
                          </div>
                        ))}
                        <div>
                          <div className="text-muted-foreground">Base</div>
                          <div className="font-medium">{formatPrice(i.ganancia)}</div>
                        </div>
                      </div>

                      {/* Comisión + estado */}
                      <div className="col-span-4 sm:col-span-3 flex flex-col items-end gap-1">
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className="text-xs">
                            <Percent className="h-3 w-3 mr-0.5" />
                            {i.porcentajeComision.toFixed(2)}
                          </Badge>
                          <span className="font-semibold text-sm text-primary">
                            {formatPrice(i.montoComision)}
                          </span>
                        </div>
                        {i.comisionPagada ? (
                          readOnly ? (
                            <span
                              className="inline-flex items-center gap-1 text-xs text-success-text"
                              title={
                                i.fechaPagoComision ? `Pagada ${formatDate(i.fechaPagoComision)}` : ""
                              }
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              Pagada
                            </span>
                          ) : (
                            <button
                              onClick={() => setAnular({ pagoId: i.pagoId, fecha: i.fechaPagoComision })}
                              className="inline-flex items-center gap-1 text-xs text-success-text hover:underline"
                              title={i.fechaPagoComision ? `Pagada ${formatDate(i.fechaPagoComision)}` : ""}
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              Pagada
                              <RotateCcw className="h-2.5 w-2.5 ml-0.5" />
                            </button>
                          )
                        ) : (
                          <Badge variant="warning" className="text-xs">
                            Pendiente
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Historial de pagos */}
      {pagosAgrupados.length > 0 && (
        <div>
          <FieldSectionLabel icon={CheckCircle2} className="mb-2">
            Historial de liquidaciones
          </FieldSectionLabel>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {pagosAgrupados.map((p) => (
              <Card key={p.pagoId}>
                <CardContent className="p-3">
                  <div className="flex justify-between items-start">
                    <div>
                      <div className="text-xs text-muted-foreground">{formatDate(p.fecha)}</div>
                      <div className="font-semibold text-lg">{formatPrice(p.total)}</div>
                    </div>
                    <Badge variant="outline" className="text-xs">
                      {cuantos(countOrders(p.ordenes), "orden", "órdenes")}
                    </Badge>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      <AnularPagoDialog
        open={anular !== null}
        onOpenChange={(o) => {
          if (!o) setAnular(null)
        }}
        pagoId={anular?.pagoId ?? null}
        fechaPago={anular?.fecha ?? null}
        endpoint="/api/comisiones/pagar"
        onAnulado={handleAnulado}
      />
    </div>
  )
}

