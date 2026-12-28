"use client"

import { useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  DollarSign,
  Banknote,
  ArrowRightLeft,
  CreditCard,
  Wallet,
  PiggyBank,
  MoreHorizontal,
  AlertTriangle,
  Wrench,
  ShoppingBag,
  FileText,
  TrendingUp,
  TrendingDown,
  Receipt,
  Pencil,
  ChevronDown,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { CambiarMetodoDialog, type MovimientoEditable } from "@/components/caja/cambiar-metodo-dialog"
import { StatCard } from "@/components/dashboard/stat-card"
import { useCurrency } from "@/contexts/currency-context"
import { EmptyState } from "@/components/ui/empty-state"
import Link from "next/link"

const METODO_ICONS: Record<string, any> = {
  EFECTIVO: Banknote,
  TRANSFERENCIA: ArrowRightLeft,
  TARJETA_DEBITO: CreditCard,
  TARJETA_CREDITO: CreditCard,
  MERCADOPAGO: Wallet,
  CUENTA_CORRIENTE: PiggyBank,
  OTRO: MoreHorizontal,
}

const METODO_LABELS: Record<string, string> = {
  EFECTIVO: "Efectivo",
  TRANSFERENCIA: "Transferencia",
  TARJETA_DEBITO: "Tarjeta de débito",
  TARJETA_CREDITO: "Tarjeta de crédito",
  MERCADOPAGO: "MercadoPago",
  CUENTA_CORRIENTE: "Cuenta corriente",
  OTRO: "Otro",
}

const TIPO_LABELS: Record<string, { label: string; icon: any; color: string }> = {
  COBRO_ORDEN: { label: "Cobro de orden", icon: Wrench, color: "text-info-text" },
  PAGO_FACTURA: { label: "Pago de remito", icon: FileText, color: "text-purple-700 dark:text-purple-300" },
  PAGO_VENTA: { label: "Venta", icon: ShoppingBag, color: "text-success-text" },
  DEPOSITO_CUENTA: { label: "Depósito a cuenta", icon: PiggyBank, color: "text-warning-text" },
  INGRESO_MANUAL: { label: "Ingreso manual", icon: TrendingUp, color: "text-success-text" },
  EGRESO_MANUAL: { label: "Egreso manual", icon: TrendingDown, color: "text-destructive-text" },
  ANULACION_VENTA: { label: "Venta anulada", icon: ShoppingBag, color: "text-destructive-text" },
  ANULACION_COBRO: { label: "Cobro anulado", icon: Wrench, color: "text-destructive-text" },
}

interface CajaResumenProps {
  data: {
    totalDia: number
    movimientos: any[]
    porMetodo: Record<string, number>
    porTipo: Record<string, { count: number; total: number; items?: Array<{ referenciaId: string; referenciaNumero?: string | null; monto: number }> }>
    totalIngresos: number
    totalEgresos: number
    totalCostosFinancieros?: number
    ingresoReal?: number
    // null = la consulta fallo en el servidor (no es lo mismo que 0 sin cobrar)
    sinCobrar: { count: number; ordenes: any[] } | null
  } | null
  filtroMetodo: string
  filtroTipo: string
  onFiltroMetodoChange: (v: string) => void
  onFiltroTipoChange: (v: string) => void
  /** Habilita corregir el método de pago de cada movimiento. */
  puedeEditar?: boolean
  onMovimientoActualizado?: () => void
}

export function CajaResumen({
  data,
  filtroMetodo,
  filtroTipo,
  onFiltroMetodoChange,
  onFiltroTipoChange,
  puedeEditar = false,
  onMovimientoActualizado,
}: CajaResumenProps) {
  const { formatPrice, timezone } = useCurrency()
  const [editando, setEditando] = useState<MovimientoEditable | null>(null)
  const [origenAbierto, setOrigenAbierto] = useState(false)

  if (!data) return null

  return (
    <div className="space-y-4">
      {/* Total del día */}
      <StatCard
        title="Total del día"
        value={formatPrice(data.totalDia)}
        description={[
          `${data.movimientos.length} movimiento${data.movimientos.length !== 1 ? "s" : ""}`,
          data.totalEgresos > 0
            ? `Ingresos: ${formatPrice(data.totalIngresos)} · Egresos: ${formatPrice(data.totalEgresos)}`
            : "",
        ]
          .filter(Boolean)
          .join(" · ")}
        icon={Banknote}
        tone="default"
      />
      {data.totalCostosFinancieros != null && data.totalCostosFinancieros > 0 && (
        // Phones: one full-width line instead of a lone half-width box
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded-lg border border-destructive/25 bg-destructive/10 p-2 dark:bg-destructive/15 sm:mt-2 sm:inline-block sm:space-y-0">
          <div className="text-xs text-muted-foreground">
            Costo terminales{" "}
            <span className="text-sm font-medium text-destructive-text sm:block">-{formatPrice(data.totalCostosFinancieros)}</span>
          </div>
          <div className="text-xs text-muted-foreground">
            Ingreso real: <span className="font-semibold text-foreground">{formatPrice(data.ingresoReal ?? data.totalDia)}</span>
          </div>
        </div>
      )}

      {/* Resumen por método de pago */}
      {Object.keys(data.porMetodo).length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-3">
          {Object.entries(data.porMetodo)
            .sort(([, a], [, b]) => b - a)
            .map(([metodo, total]) => {
              const Icon = METODO_ICONS[metodo] || DollarSign
              return (
                <Card key={metodo}>
                  <CardContent className="p-3 sm:p-4">
                    <div className="flex items-center gap-2 mb-1">
                      <Icon className="h-4 w-4 text-muted-foreground" />
                      <span className="text-xs text-muted-foreground">
                        {METODO_LABELS[metodo] || metodo}
                        {metodo === "CUENTA_CORRIENTE" && " (no suma al total)"}
                      </span>
                    </div>
                    <div className={`text-base sm:text-lg font-bold tabular-nums ${total < 0 ? "text-destructive-text" : ""}`}>
                      {formatPrice(total)}
                    </div>
                  </CardContent>
                </Card>
              )
            })}
        </div>
      )}

      {/* Resumen por tipo */}
      {Object.keys(data.porTipo).length > 0 && (
        <Card>
          {/* Phones: folded by default — the totals above already answer "how much" */}
          <CardHeader className="p-4 sm:p-6 sm:pb-3">
            <button
              type="button"
              onClick={() => setOrigenAbierto((v) => !v)}
              aria-expanded={origenAbierto}
              className="flex w-full items-center justify-between text-left sm:pointer-events-none"
            >
              <CardTitle className="text-base">Por origen</CardTitle>
              <ChevronDown
                className={`h-4 w-4 text-muted-foreground transition-transform sm:hidden ${origenAbierto ? "rotate-180" : ""}`}
                aria-hidden
              />
            </button>
          </CardHeader>
          <CardContent className={`p-4 pt-0 sm:p-6 sm:pt-0 ${origenAbierto ? "" : "max-sm:hidden"}`}>
            <div className="space-y-2">
              {Object.entries(data.porTipo).map(([tipo, info]) => {
                const tipoInfo = TIPO_LABELS[tipo] || { label: tipo, icon: DollarSign, color: "text-muted-foreground" }
                const Icon = tipoInfo.icon
                const linkBase = tipo === "COBRO_ORDEN" || tipo === "ANULACION_COBRO" ? "/ordenes/" :
                  tipo === "PAGO_VENTA" || tipo === "ANULACION_VENTA" ? "/ventas/" :
                  tipo === "PAGO_FACTURA" ? "/facturacion/" : null
                return (
                  <div key={tipo} className="p-2 bg-muted/50 rounded space-y-1">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Icon className={`h-4 w-4 ${tipoInfo.color}`} />
                        <span className="text-sm">{tipoInfo.label}</span>
                        <Badge variant="outline" className="text-xs">{info.count}</Badge>
                      </div>
                      <span className={`font-medium ${tipo === "EGRESO_MANUAL" ? "text-destructive-text" : ""}`}>
                        {tipo === "EGRESO_MANUAL" ? "-" : ""}{formatPrice(info.total)}
                      </span>
                    </div>
                    {linkBase && info.items && info.items.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pl-6">
                        {info.items.map((item, idx) => (
                          <Link
                            key={`${item.referenciaId}-${idx}`}
                            href={`${linkBase}${item.referenciaId}`}
                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                          >
                            {item.referenciaNumero || item.referenciaId.slice(0, 8)}
                            <span className="text-muted-foreground">{formatPrice(item.monto)}</span>
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Órdenes sin cobrar */}
      {data.sinCobrar === null && (
        <p className="text-sm text-muted-foreground">
          No se pudo cargar el listado de órdenes sin cobrar. Probá recargar la página.
        </p>
      )}
      {data.sinCobrar && data.sinCobrar.count > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="h-4 w-4 text-warning-text" />
              Órdenes reparadas sin cobrar ({data.sinCobrar.count})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {data.sinCobrar.ordenes.map((o: any) => (
                <Link
                  key={o.id}
                  href={`/ordenes/${o.id}`}
                  className="flex items-center justify-between p-2 bg-muted/50 rounded hover:bg-muted transition-colors"
                >
                  <span className="text-sm font-medium">
                    Orden #{String(o.numeroOrden).padStart(4, "0")}
                  </span>
                  <div className="text-right">
                    <div className="text-sm font-medium text-destructive-text">
                      {formatPrice(o.pendiente)}
                    </div>
                    {o.totalCobrado > 0 && (
                      <div className="text-xs text-muted-foreground">
                        Cobrado: {formatPrice(o.totalCobrado)}
                      </div>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Filtros + Detalle de movimientos */}
      <Card>
        <CardHeader className="p-4 pb-3 sm:p-6 sm:pb-3">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 sm:gap-3">
            <CardTitle className="text-base">Detalle de movimientos</CardTitle>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
              <Select value={filtroMetodo || "all"} onValueChange={(v) => onFiltroMetodoChange(v === "all" ? "" : v)}>
                <SelectTrigger aria-label="Filtrar por método de pago" className="w-full min-w-0 sm:w-[160px] h-8 text-xs">
                  <SelectValue placeholder="Método" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos los métodos</SelectItem>
                  {Object.entries(METODO_LABELS).map(([k, v]) => (
                    <SelectItem key={k} value={k}>{v}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={filtroTipo || "all"} onValueChange={(v) => onFiltroTipoChange(v === "all" ? "" : v)}>
                <SelectTrigger aria-label="Filtrar por tipo de movimiento" className="w-full min-w-0 sm:w-[160px] h-8 text-xs">
                  <SelectValue placeholder="Tipo" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos los tipos</SelectItem>
                  {Object.entries(TIPO_LABELS).map(([k, v]) => (
                    <SelectItem key={k} value={k}>{v.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0">
          {data.movimientos.length === 0 ? (
            <EmptyState
              icon={Receipt}
              title="Sin movimientos"
              description="No hay movimientos en esta fecha"
              variant="search"
            />
          ) : (
            <div className="space-y-1.5 sm:space-y-2">
              {data.movimientos.map((mov: any, i: number) => {
                const tipoInfo = TIPO_LABELS[mov.tipo] || { label: mov.tipo, icon: DollarSign, color: "text-muted-foreground" }
                const Icon = tipoInfo.icon
                const MetodoIcon = METODO_ICONS[mov.metodoPago] || DollarSign
                const movLink = mov.tipo === "COBRO_ORDEN" || mov.tipo === "ANULACION_COBRO" ? `/ordenes/${mov.referenciaId}` :
                  mov.tipo === "PAGO_VENTA" || mov.tipo === "ANULACION_VENTA" ? `/ventas/${mov.referenciaId}` :
                  mov.tipo === "PAGO_FACTURA" ? `/facturacion/${mov.referenciaId}` : null
                const displayName = mov.referenciaNumero
                  ? `${tipoInfo.label} · ${mov.referenciaNumero}`
                  : (mov.referencia || tipoInfo.label)

                return (
                  <div key={mov.id ? `${mov.fuente}-${mov.id}` : i} className="flex items-center justify-between gap-2 p-2.5 sm:p-3 bg-muted/50 rounded-lg">
                    <div className="flex items-start gap-2">
                      <Icon className={`h-4 w-4 mt-0.5 ${tipoInfo.color}`} />
                      <div className="space-y-0.5">
                        <div className="text-sm font-medium">
                          {movLink ? (
                            <Link href={movLink} className="hover:underline text-primary">
                              {displayName}
                            </Link>
                          ) : (
                            displayName
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground flex items-center gap-1">
                          <MetodoIcon className="h-3 w-3" />
                          {METODO_LABELS[mov.metodoPago] || mov.metodoPago}
                          {" · "}
                          {new Date(mov.fecha).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", timeZone: timezone })}
                        </div>
                        {mov.observaciones && (
                          <div className="text-xs text-muted-foreground">{mov.observaciones}</div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <div className="text-right">
                        <div className={`text-sm font-bold ${mov.esEgreso ? "text-destructive-text" : "text-success-text"}`}>
                          {mov.esEgreso ? "-" : "+"}
                          {formatPrice(mov.monto)}
                        </div>
                        {mov.costoFinancieroMonto > 0 && (
                          <div className="text-xs text-destructive-text">
                            Terminal: -{formatPrice(mov.costoFinancieroMonto)}
                            <span className="text-muted-foreground ml-1">({mov.costoFinancieroPorcentaje}%)</span>
                          </div>
                        )}
                      </div>
                      {puedeEditar && mov.id && !mov.esAnulacion && mov.metodoPago !== "CUENTA_CORRIENTE" && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground"
                          title="Corregir pago"
                          aria-label="Corregir pago"
                          onClick={() =>
                            setEditando({
                              id: mov.id,
                              fuente: mov.fuente,
                              metodoPago: mov.metodoPago,
                              monto: mov.monto,
                              descripcion: displayName,
                              costoFinancieroPorcentaje: mov.costoFinancieroPorcentaje ?? null,
                              numeroReferencia: mov.numeroReferencia ?? null,
                              observaciones: mov.observaciones ?? null,
                            })
                          }
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <CambiarMetodoDialog
        movimiento={editando}
        onOpenChange={(open) => !open && setEditando(null)}
        onSuccess={() => onMovimientoActualizado?.()}
      />
    </div>
  )
}
