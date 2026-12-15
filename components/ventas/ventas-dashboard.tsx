"use client"

import { useMemo, useState } from "react"
import useSWR from "swr"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { SectionHeader } from "@/components/ui/section-header"
import {
  ShoppingCart,
  Calendar,
  Receipt,
  TrendingUp,
  ChevronDown,
  ChevronUp,
  Banknote,
  ArrowRightLeft,
  CreditCard,
  Wallet,
  MoreHorizontal,
  Percent,
  XCircle,
  TrendingDown,
  Minus,
} from "lucide-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { DatePicker } from "@/components/ui/date-picker"
import { cn } from "@/lib/utils"
import { ETIQUETAS_PERIODO, PERIODOS_RESUMEN, variacion, type PeriodoResumen } from "@/lib/ventas/periodo-resumen"
import { useCurrency } from "@/contexts/currency-context"
import { useIsMobileViewport } from "@/hooks/use-is-mobile-viewport"

const fetcher = (url: string) => fetch(url).then(res => res.json())

const METODO_LABELS: Record<string, string> = {
  EFECTIVO: "Efectivo",
  TRANSFERENCIA: "Transferencia",
  TARJETA: "Tarjeta",
  TARJETA_DEBITO: "T. Débito",
  TARJETA_CREDITO: "T. Crédito",
  MERCADOPAGO: "MercadoPago",
  OTRO: "Otro",
}

const METODO_ICONS: Record<string, any> = {
  EFECTIVO: Banknote,
  TRANSFERENCIA: ArrowRightLeft,
  TARJETA: CreditCard,
  TARJETA_DEBITO: CreditCard,
  TARJETA_CREDITO: CreditCard,
  MERCADOPAGO: Wallet,
  OTRO: MoreHorizontal,
}

/** "2026-12-01" → "1/12" (sin pasar por Date: no se corre de día por la zona). */
function fechaCorta(dia: string | undefined): string {
  if (!dia) return ""
  const [, m, d] = dia.split("-")
  return `${Number(d)}/${Number(m)}`
}

function rangoTexto(desde?: string, hasta?: string): string {
  if (!desde) return ""
  return desde === hasta ? fechaCorta(desde) : `${fechaCorta(desde)} al ${fechaCorta(hasta)}`
}

/** Variación contra el período anterior: ▲ 12% / ▼ 8% / sin cambio. */
function Variacion({ actual, anterior, titulo }: { actual: number; anterior: number; titulo: string }) {
  const v = variacion(actual, anterior)
  if (v === null) return null
  const igual = Math.abs(v) < 0.5
  const Icon = igual ? Minus : v > 0 ? TrendingUp : TrendingDown
  return (
    <span
      title={titulo}
      className={cn(
        "inline-flex items-center gap-0.5 text-xs font-medium tabular-nums",
        igual ? "text-muted-foreground" : v > 0 ? "text-success-text" : "text-destructive-text"
      )}
    >
      <Icon className="h-3 w-3" aria-hidden />
      {igual ? "=" : `${v > 0 ? "+" : ""}${v.toLocaleString("es-AR", { maximumFractionDigits: v > -10 && v < 10 ? 1 : 0 })}%`}
    </span>
  )
}

export function VentasDashboard() {
  const { formatPrice } = useCurrency()
  const isMobile = useIsMobileViewport()
  // null = untouched: the breakdown starts open on desktop and folded on phones,
  // where it pushed the sales list several screens down.
  const [expandedElegido, setExpanded] = useState<boolean | null>(null)
  const expanded = expandedElegido ?? !isMobile
  const [periodo, setPeriodo] = useState<PeriodoResumen>("mes")
  const [rangoDesde, setRangoDesde] = useState("")
  const [rangoHasta, setRangoHasta] = useState("")
  const url = useMemo(() => {
    const p = new URLSearchParams({ periodo })
    // Hasta tener las dos fechas la API responde el mes en curso, y el
    // encabezado lo dice ("Este mes · …").
    if (periodo === "rango" && rangoDesde && rangoHasta) {
      p.set("desde", rangoDesde)
      p.set("hasta", rangoHasta)
    }
    return `/api/reportes/ventas-analytics?${p.toString()}`
  }, [periodo, rangoDesde, rangoHasta])
  const { data, isLoading } = useSWR(url, fetcher, {
    revalidateOnFocus: false,
    dedupingInterval: 30000,
    keepPreviousData: true,
  })

  const selectorPeriodo = (
    <Select value={periodo} onValueChange={(v) => setPeriodo(v as PeriodoResumen)}>
      <SelectTrigger className="h-8 w-[150px] text-xs sm:w-[170px]" aria-label="Período del resumen">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {PERIODOS_RESUMEN.map((p) => (
          <SelectItem key={p} value={p}>
            {ETIQUETAS_PERIODO[p]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )

  const fechasRango = periodo === "rango" && (
    <div className="flex flex-wrap items-end gap-2">
      <div className="w-40">
        <label htmlFor="resumen-desde" className="mb-1 block text-xs font-medium text-muted-foreground">Desde</label>
        <DatePicker id="resumen-desde" value={rangoDesde} max={rangoHasta || undefined} onChange={(d) => setRangoDesde(d || "")} />
      </div>
      <div className="w-40">
        <label htmlFor="resumen-hasta" className="mb-1 block text-xs font-medium text-muted-foreground">Hasta</label>
        <DatePicker id="resumen-hasta" value={rangoHasta} min={rangoDesde || undefined} onChange={(d) => setRangoHasta(d || "")} />
      </div>
      {(!rangoDesde || !rangoHasta) && (
        <p className="pb-2 text-xs text-muted-foreground">Elegí las dos fechas (hasta un año).</p>
      )}
    </div>
  )

  if (isLoading && !data) {
    return (
      <div className="space-y-3 sm:space-y-4">
        <SectionHeader title="Resumen de ventas" actions={selectorPeriodo} />
        {fechasRango}
        <div className="grid gap-2 sm:gap-3 grid-cols-2 lg:grid-cols-4">
          {[...Array(4)].map((_, i) => (
            <Card key={i}>
              <CardContent className="p-3 sm:p-4">
                <div className="h-4 bg-muted animate-pulse rounded w-1/2 mb-2" />
                <div className="h-6 bg-muted animate-pulse rounded w-3/4" />
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    )
  }

  if (!data || data.error) return null

  const anterior = data.anterior
  const comparaCon: string = data.periodo?.comparaCon ?? ""
  const tituloVariacion = anterior ? `${comparaCon} (${rangoTexto(anterior.desde, anterior.hasta)})` : comparaCon
  const etiquetaPeriodo: string = (data.periodo?.etiqueta ?? "Este mes").toLowerCase()
  const sinVentas = data.ventasMes.count === 0 && data.tasaAnulacion.total === 0

  const encabezado = (
    <>
      <SectionHeader
        title="Resumen de ventas"
        description={data.periodo ? `${data.periodo.etiqueta} · ${rangoTexto(data.periodo.desde, data.periodo.hasta)}` : undefined}
        actions={
          <div className="flex items-center gap-1">
            {selectorPeriodo}
            {!sinVentas && (
              <Button variant="ghost" size="sm" onClick={() => setExpanded(!expanded)}>
                {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                <span className="max-sm:sr-only">{expanded ? "Ocultar" : "Mostrar"}</span>
              </Button>
            )}
          </div>
        }
      />
      {fechasRango}
    </>
  )

  // Sin ventas en el período: una línea, no media pantalla de ceros.
  if (sinVentas) {
    return (
      <div className="space-y-3 sm:space-y-4">
        {encabezado}
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm sm:p-4">
            <span className="text-muted-foreground">
              Sin ventas en {etiquetaPeriodo === "personalizado" ? "esas fechas" : etiquetaPeriodo}.
              {anterior && anterior.count > 0 && (
                <> En el período anterior: {anterior.count} venta{anterior.count !== 1 ? "s" : ""} por {formatPrice(anterior.total)}.</>
              )}
            </span>
            {periodo !== "30d" && periodo !== "rango" && (
              <Button variant="outline" size="sm" onClick={() => setPeriodo("30d")}>
                Ver últimos 30 días
              </Button>
            )}
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-3 sm:space-y-4">
      {encabezado}

      {/* KPI Cards - Always visible */}
      <div className="grid gap-2 sm:gap-3 grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-3 sm:p-4">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-medium text-muted-foreground">Vendido</span>
              <ShoppingCart className="h-4 w-4 text-primary" />
            </div>
            <div className="text-lg font-bold sm:text-xl">{formatPrice(data.ventasMes.total)}</div>
            {anterior && <Variacion actual={data.ventasMes.total} anterior={anterior.total} titulo={tituloVariacion} />}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-3 sm:p-4">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-medium text-muted-foreground">Ventas</span>
              <Calendar className="h-4 w-4 text-info-text" />
            </div>
            <div className="text-lg font-bold sm:text-xl">{data.ventasMes.count}</div>
            {anterior && <Variacion actual={data.ventasMes.count} anterior={anterior.count} titulo={tituloVariacion} />}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-3 sm:p-4">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-medium text-muted-foreground">Ticket promedio</span>
              <Receipt className="h-4 w-4 text-purple-500" />
            </div>
            <div className="text-lg font-bold sm:text-xl">{formatPrice(data.ticketPromedio)}</div>
            {anterior && <Variacion actual={data.ticketPromedio} anterior={anterior.ticketPromedio} titulo={tituloVariacion} />}
          </CardContent>
        </Card>

        {/* margenBruto llega en null para los roles sin acceso a costos: se
            oculta la tarjeta entera en vez de pintar "$0" o "0.0%", que se leen
            como un margen real de cero y no como un permiso faltante. */}
        {data.margenBruto.porcentaje !== null && (
          <Card>
            <CardContent className="p-3 sm:p-4">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-medium text-muted-foreground">Margen bruto</span>
                <TrendingUp className="h-4 w-4 text-success-text" />
              </div>
              <div className={`text-lg font-bold sm:text-xl ${data.margenBruto.porcentaje >= 0 ? "text-success-text" : "text-destructive-text"}`}>
                {data.margenBruto.porcentaje.toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
              </div>
              <p className="text-xs text-muted-foreground">{formatPrice(data.margenBruto.margen)}</p>
            </CardContent>
          </Card>
        )}
      </div>

      {anterior && (anterior.count > 0) && (
        <p className="-mt-1 text-xs text-muted-foreground">
          Variaciones {comparaCon} ({rangoTexto(anterior.desde, anterior.hasta)}: {anterior.count} venta{anterior.count !== 1 ? "s" : ""}, {formatPrice(anterior.total)}).
        </p>
      )}

      {expanded && (
        <>
          {/* Second Row: Top Products + Top Sellers */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Card className="min-w-0">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium">Top 5 Productos</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                {data.topProductos.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Sin ventas en el período</p>
                ) : (
                  <div className="space-y-2">
                    {data.topProductos.map((p: any, i: number) => (
                      <div key={i} className="flex items-center justify-between text-sm">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={`text-xs font-bold w-5 text-center ${
                            i === 0 ? "text-warning-text" : i === 1 ? "text-muted-foreground" : i === 2 ? "text-warning-700" : "text-muted-foreground"
                          }`}>
                            {i + 1}
                          </span>
                          <span className="truncate">{p.descripcion}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 sm:gap-3">
                          {/* Phones: plain "64 u." leaves the product name room to breathe */}
                          <span className="text-xs text-muted-foreground tabular-nums sm:hidden">{p.cantidad} u.</span>
                          <Badge variant="secondary" className="text-xs max-sm:hidden">{p.cantidad} uds</Badge>
                          <span className="font-medium text-right text-xs sm:text-sm">{formatPrice(p.totalVentas)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card className="min-w-0">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium">Top 5 Vendedores</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                {data.topVendedores.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Sin ventas en el período</p>
                ) : (
                  <div className="space-y-2">
                    {data.topVendedores.map((v: any, i: number) => (
                      <div key={i} className="flex items-center justify-between text-sm">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={`text-xs font-bold w-5 text-center ${
                            i === 0 ? "text-warning-text" : i === 1 ? "text-muted-foreground" : i === 2 ? "text-warning-700" : "text-muted-foreground"
                          }`}>
                            {i + 1}
                          </span>
                          <span className="truncate">{v.nombre}</span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <Badge variant="secondary" className="text-xs">{v.count} ventas</Badge>
                          <span className="font-medium text-right text-xs sm:text-sm">{formatPrice(v.total)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Third Row: Payment Methods + Discounts + Cancellation */}
          <div className="grid gap-3 sm:gap-4 grid-cols-1 sm:grid-cols-2 md:grid-cols-3">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium">Métodos de pago</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                {data.ventasPorMetodoPago.length === 0 && (
                  <p className="text-sm text-muted-foreground">Sin ventas completadas en el período</p>
                )}
                <div className="space-y-2">
                  {data.ventasPorMetodoPago.map((m: any) => {
                    const Icon = METODO_ICONS[m.metodo] || MoreHorizontal
                    return (
                      <div key={m.metodo} className="flex items-center justify-between text-sm">
                        <div className="flex items-center gap-2">
                          <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                          <span>{METODO_LABELS[m.metodo] || m.metodo}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className="text-xs">{m.count}</Badge>
                          <span className="font-medium">{formatPrice(m.total)}</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium flex items-center gap-1.5">
                  <Percent className="h-3.5 w-3.5" />
                  Descuentos
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-0 space-y-3">
                <div>
                  <div className="text-xs text-muted-foreground">Total descontado</div>
                  <div className="text-lg font-bold text-destructive-text">{formatPrice(data.descuentosOtorgados.totalDescuentos)}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Ventas con descuento</div>
                  <div className="text-lg font-bold">{data.descuentosOtorgados.cantidadConDescuento}</div>
                </div>
                <div>
                  {/* La API devuelve el monto promedio por venta, no un porcentaje */}
                  <div className="text-xs text-muted-foreground">Descuento promedio por venta</div>
                  <div className="text-lg font-bold">{formatPrice(data.descuentosOtorgados.promedioDescuento)}</div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium flex items-center gap-1.5">
                  <XCircle className="h-3.5 w-3.5" />
                  Tasa de anulación
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                <div className={`text-3xl font-bold ${
                  data.tasaAnulacion.porcentaje > 10 ? "text-destructive-text" :
                  data.tasaAnulacion.porcentaje > 5 ? "text-warning-text" : "text-success-text"
                }`}>
                  {data.tasaAnulacion.porcentaje.toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
                </div>
                <p className="text-sm text-muted-foreground mt-1">
                  {data.tasaAnulacion.anuladas} anulada{data.tasaAnulacion.anuladas !== 1 ? "s" : ""} de {data.tasaAnulacion.total} ventas
                </p>
                <div className="mt-3 text-xs text-muted-foreground">
                  {data.tasaAnulacion.porcentaje <= 5 && "Excelente - tasa saludable"}
                  {data.tasaAnulacion.porcentaje > 5 && data.tasaAnulacion.porcentaje <= 10 && "Atención - revisar motivos"}
                  {data.tasaAnulacion.porcentaje > 10 && "Alerta - tasa alta, investigar causas"}
                </div>
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
