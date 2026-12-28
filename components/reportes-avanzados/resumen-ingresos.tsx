"use client"

import { useState, useEffect, useRef } from "react"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { DollarSign, Wrench, ShoppingBag, Smartphone } from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { StatCard } from "@/components/dashboard/stat-card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
  PieChart,
  Pie,
  Cell,
} from "recharts"
import { ChartTooltipContent } from "@/components/ui/chart-tooltip"
import { chartSeriesColor } from "@/lib/chart-colors"
import { formatCompactCurrency } from "@/lib/utils"
import { SoloServiciosTarjetas, type SoloServiciosData } from "./solo-servicios-tarjetas"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"
import { cuantos } from "@/lib/ordenes/cuantos"

interface ResumenData {
  resumen: {
    totalIngresos: number
    totalServicios: number
    totalVentas: number
    /** Notas de crédito de órdenes y devoluciones de ventas, ya restadas del total. */
    totalNotasCredito?: number
    cantidadServicios: number
    cantidadVentas: number
  }
  porMes: {
    mes: string
    mesCompleto: string
    servicios: number
    ventas: number
    total: number
  }[]
  porMetodoPago: {
    mesKey: string
    mes: string
    mesCompleto: string
    total: number
    metodos: { metodo: string; monto: number }[]
  }[]
  porDispositivo: {
    tipo: string
    total: number
    cantidad: number
  }[]
  periodo: {
    desde: string
    hasta: string
    meses: number
  }
  /** Solo si la organización cuenta como ingreso los servicios (migración 457). */
  soloServicios?: SoloServiciosData
}

const METODO_PAGO_LABELS: Record<string, string> = {
  EFECTIVO: "Efectivo",
  TRANSFERENCIA: "Transferencia",
  TARJETA: "Tarjeta",
  TARJETA_DEBITO: "T. Débito",
  TARJETA_CREDITO: "T. Crédito",
  MERCADOPAGO: "MercadoPago",
  CUENTA_CORRIENTE: "Cuenta corriente",
  SIN_ESPECIFICAR: "Sin especificar",
  PENDIENTE_COBRO: "Pendiente de cobro",
  OTRO: "Otro",
}

const metodoLabel = (m: string) => METODO_PAGO_LABELS[m] || m

interface ResumenIngresosProps {
  /** Rango opcional. Sin rango, usa la ventana de los últimos 6 meses. */
  desde?: string
  hasta?: string
}

export function ResumenIngresos({ desde, hasta }: ResumenIngresosProps = {}) {
  const { formatPrice, currency } = useCurrency()
  const te = useTextosEquipo()
  const [data, setData] = useState<ResumenData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  // Al cambiar de filtro, una respuesta vieja que llega tarde se descarta.
  const pedidoRef = useRef(0)
  const [mesSeleccionado, setMesSeleccionado] = useState<string | null>(null)

  useEffect(() => {
    fetchData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desde, hasta])

  const fetchData = async () => {
    const pedido = ++pedidoRef.current
    try {
      setLoading(true)
      setError(null)
      const query = desde && hasta ? `desde=${desde}&hasta=${hasta}` : "meses=6"
      const result = await leerApi(`/api/reportes/resumen-ingresos?${query}`)
      if (pedido !== pedidoRef.current) return
      setData(result)
      // Default: mes más reciente con ingresos, o el último del período
      const meses = (result.porMetodoPago || []) as ResumenData["porMetodoPago"]
      const conIngresos = [...meses].reverse().find((m) => m.total > 0)
      setMesSeleccionado((conIngresos || meses[meses.length - 1])?.mesKey ?? null)
    } catch (err) {
      if (pedido === pedidoRef.current) setError(err)
    } finally {
      if (pedido === pedidoRef.current) setLoading(false)
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
          {[...Array(4)].map((_, i) => (
            <Card key={`skeleton-${i}`}>
              <CardHeader className="pb-2">
                <Skeleton className="h-4 w-24" />
              </CardHeader>
              <CardContent>
                <Skeleton className="h-8 w-32 mb-2" />
                <Skeleton className="h-3 w-20" />
              </CardContent>
            </Card>
          ))}
        </div>
        <Card>
          <CardContent className="py-8">
            <Skeleton className="h-[300px] w-full" />
          </CardContent>
        </Card>
      </div>
    )
  }

  if (error || !data) {
    return (
      <Card>
        <CardContent className="py-4">
          <ErrorDeCarga que="los ingresos" error={error} onReintentar={() => void fetchData()} />
        </CardContent>
      </Card>
    )
  }

  const porcentajeServicios = data.resumen.totalIngresos > 0
    ? Math.round((data.resumen.totalServicios / data.resumen.totalIngresos) * 100)
    : 0

  const fuenteData = [
    { name: "Reparaciones", value: data.resumen.totalServicios },
    { name: "Ventas", value: data.resumen.totalVentas },
  ].filter(d => d.value > 0)

  const solo = data.soloServicios
  const descripcionPeriodo = desde && hasta ? "En el período seleccionado" : `Últimos ${data.periodo.meses} meses`
  const series = solo
    ? [
        { clave: "servicios", nombre: "Servicios" },
        { clave: "repuestos", nombre: "Repuestos" },
      ]
    : [
        { clave: "servicios", nombre: "Reparaciones" },
        { clave: "ventas", nombre: "Ventas" },
      ]
  const nombreSerie = (clave: string) => series.find((s) => s.clave === clave)?.nombre ?? clave

  return (
    <div className="space-y-6">
      {/* Summary Cards */}
      {solo ? (
        <SoloServiciosTarjetas data={solo} totalIngresos={data.resumen.totalIngresos} periodo={descripcionPeriodo} />
      ) : (
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          title="Total de ingresos"
          value={formatPrice(data.resumen.totalIngresos)}
          description={descripcionPeriodo}
          icon={DollarSign}
          tone="default"
        />
        <StatCard
          title="Reparaciones"
          value={formatPrice(data.resumen.totalServicios)}
          description={`${data.resumen.cantidadServicios} remitos · ${porcentajeServicios}%`}
          icon={Wrench}
          tone="info"
        />
        <StatCard
          title="Ventas"
          value={formatPrice(data.resumen.totalVentas)}
          description={`${cuantos(data.resumen.cantidadVentas, "venta", "ventas")} · ${100 - porcentajeServicios}%`}
          icon={ShoppingBag}
          tone="success"
        />
        <StatCard
          title={te.Equipos}
          value={String(data.porDispositivo.length)}
          description="Tipos atendidos"
          icon={Smartphone}
          tone="default"
        />
      </div>
      )}
      {(data.resumen.totalNotasCredito ?? 0) > 0 && (
        <p className="text-xs text-muted-foreground">
          El total ya descuenta {formatPrice(data.resumen.totalNotasCredito!)} en notas de crédito y devoluciones del período.
        </p>
      )}

      {/* Monthly Chart - Stacked by source */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base sm:text-lg">Ingresos por mes</CardTitle>
          <CardDescription className="text-xs sm:text-sm">
            {solo ? "Desglose por servicios y repuestos cobrados" : "Desglose por reparaciones y ventas de productos"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="h-[250px] sm:h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={solo ? solo.porMes : data.porMes}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="mes" fontSize={12} />
                <YAxis
                  fontSize={12}
                  tickFormatter={(value: number) => formatCompactCurrency(value, currency)}
                />
                <Tooltip
                  content={<ChartTooltipContent />}
                  formatter={(value: number, name: string) => [
                    formatPrice(value),
                    nombreSerie(name),
                  ]}
                  labelFormatter={(label: any, payload: any) => {
                    const item = payload?.[0]?.payload
                    return item?.mesCompleto || label
                  }}
                />
                <Legend
                  formatter={(value) => nombreSerie(String(value))}
                  wrapperStyle={{ fontSize: 12 }}
                />
                {series.map((s, i) => (
                  <Bar
                    key={s.clave}
                    dataKey={s.clave}
                    stackId="a"
                    fill={chartSeriesColor(i)}
                    radius={i === series.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* Desglose por método de pago (filtrable por mes) */}
      {data.porMetodoPago.length > 0 && (() => {
        const mesData =
          data.porMetodoPago.find((m) => m.mesKey === mesSeleccionado) ??
          data.porMetodoPago[data.porMetodoPago.length - 1]
        const metodosPie = mesData.metodos.filter((m) => m.monto > 0)
        return (
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-base sm:text-lg">Ingresos por método de pago</CardTitle>
                <CardDescription className="text-xs sm:text-sm">
                  Cómo cobraste en el mes seleccionado{solo ? ", con los repuestos incluidos" : ""}
                </CardDescription>
              </div>
              <Select
                value={mesSeleccionado ?? mesData.mesKey}
                onValueChange={setMesSeleccionado}
              >
                <SelectTrigger aria-label="Mes" className="w-full sm:w-[200px]">
                  <SelectValue placeholder="Elegí un mes" />
                </SelectTrigger>
                <SelectContent>
                  {[...data.porMetodoPago].reverse().map((m) => (
                    <SelectItem key={m.mesKey} value={m.mesKey}>
                      <span className="capitalize">{m.mesCompleto}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CardHeader>
            <CardContent>
              {mesData.total === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  Sin ingresos registrados en este mes
                </p>
              ) : (
                <div className="grid gap-6 lg:grid-cols-2">
                  {/* Tabla con montos y % */}
                  <div className="overflow-hidden rounded-lg border">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                          <th className="px-3 py-2 font-medium">Método</th>
                          <th className="px-3 py-2 text-right font-medium">Monto</th>
                          <th className="px-3 py-2 text-right font-medium">%</th>
                        </tr>
                      </thead>
                      <tbody>
                        {mesData.metodos.map((m, i) => (
                          <tr key={m.metodo} className="border-b last:border-0">
                            <td className="px-3 py-2">
                              <span className="inline-flex items-center gap-2">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: chartSeriesColor(i) }}
                                />
                                {metodoLabel(m.metodo)}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {formatPrice(m.monto)}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                              {Math.round((m.monto / mesData.total) * 100)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t bg-muted/50 font-semibold">
                          <td className="px-3 py-2">Total</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {formatPrice(mesData.total)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                            100%
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>

                  {/* Pie por método */}
                  {metodosPie.length > 0 && (
                    <div className="h-[220px] sm:h-[260px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={metodosPie}
                            cx="50%"
                            cy="50%"
                            labelLine={false}
                            outerRadius={80}
                            dataKey="monto"
                            nameKey="metodo"
                            label={({ percent }) => `${(percent * 100).toFixed(0)}%`}
                            fontSize={11}
                          >
                            {metodosPie.map((m, i) => (
                              <Cell key={m.metodo} fill={chartSeriesColor(i)} />
                            ))}
                          </Pie>
                          <Tooltip
                            content={<ChartTooltipContent />}
                            formatter={(value: number, name: string) => [
                              formatPrice(value),
                              metodoLabel(name),
                            ]}
                          />
                          <Legend
                            formatter={(value) => metodoLabel(String(value))}
                            wrapperStyle={{ fontSize: 12 }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        )
      })()}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Pie Chart: Source breakdown */}
        {fuenteData.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base sm:text-lg">Por fuente de ingreso</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Reparaciones vs. ventas de productos{solo ? ", con los repuestos incluidos" : ""}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="h-[220px] sm:h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={fuenteData}
                      cx="50%"
                      cy="50%"
                      labelLine={false}
                      outerRadius={80}
                      dataKey="value"
                      label={({ name, percent }) =>
                        `${name} ${(percent * 100).toFixed(0)}%`
                      }
                      fontSize={11}
                    >
                      <Cell fill={chartSeriesColor(0)} />
                      <Cell fill={chartSeriesColor(1)} />
                    </Pie>
                    <Tooltip content={<ChartTooltipContent />} formatter={(value: number) => formatPrice(value)} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Bar Chart: By device type */}
        {data.porDispositivo.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base sm:text-lg">Por tipo de {te.equipo}</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Ingresos por reparación según el tipo{solo ? ", con los repuestos incluidos" : ""}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="h-[220px] sm:h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.porDispositivo} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                    <XAxis
                      type="number"
                      fontSize={12}
                      tickFormatter={(value: number) => formatCompactCurrency(value, currency)}
                    />
                    <YAxis dataKey="tipo" type="category" width={90} fontSize={11} />
                    <Tooltip
                      content={<ChartTooltipContent />}
                      formatter={(value: number) => formatPrice(value)}
                      labelFormatter={(label) => `${label}`}
                    />
                    <Bar dataKey="total" radius={[0, 4, 4, 0]}>
                      {data.porDispositivo.map((entry, index) => (
                        <Cell key={`cell-${entry.tipo}`} fill={chartSeriesColor(index)} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}
