"use client"

import { useState } from "react"
import useSWR from "swr"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { TrendingUp, TrendingDown, Minus, ChevronDown, ChevronUp, Archive } from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { AroCarga } from "@/components/ui/spinner"
import { leerApi } from "@/lib/pedir-api"

export function HistorialCierres() {
  const { formatPrice, formatDate, timezone } = useCurrency()
  const [desde, setDesde] = useState("")
  const [hasta, setHasta] = useState("")
  const [detailId, setDetailId] = useState<string | null>(null)

  const params = new URLSearchParams()
  if (desde) params.append("desde", desde)
  if (hasta) params.append("hasta", hasta)

  const { data, error, isLoading, mutate } = useSWR(
    `/api/caja/sesiones?${params.toString()}`,
    leerApi,
    { revalidateOnFocus: false }
  )

  const sesiones = data?.sesiones || []

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-8">
        <AroCarga className="h-6 w-6 text-muted-foreground" />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Filtros de fecha */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="flex items-center gap-2">
          <label htmlFor="cierres-desde" className="text-sm text-muted-foreground whitespace-nowrap">Desde</label>
          <Input
            id="cierres-desde"
            type="date"
            value={desde}
            onChange={(e) => setDesde(e.target.value)}
            className="w-auto"
          />
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="cierres-hasta" className="text-sm text-muted-foreground whitespace-nowrap">Hasta</label>
          <Input
            id="cierres-hasta"
            type="date"
            value={hasta}
            onChange={(e) => setHasta(e.target.value)}
            className="w-auto"
          />
        </div>
        {(desde || hasta) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => { setDesde(""); setHasta("") }}
          >
            Limpiar
          </Button>
        )}
      </div>

      {error && <ErrorDeCarga que="los cierres de caja" error={error} conDatos={!!data} onReintentar={() => mutate()} />}

      {data?.hayMas && (
        <p className="text-sm text-muted-foreground">
          Se muestran los últimos 50 cierres. Para ver los anteriores, elegí las fechas.
        </p>
      )}

      {error && !data ? null : sesiones.length === 0 ? (
        <Card>
          <CardContent>
            {desde || hasta ? (
              <EmptyState
                icon={Archive}
                title="Ningún cierre coincide con esas fechas"
                variant="search"
                action={{ label: "Limpiar fechas", onClick: () => { setDesde(""); setHasta("") } }}
              />
            ) : (
              <EmptyState
                icon={Archive}
                title="Sin historial"
                description="No hay cierres de caja registrados"
                variant="search"
              />
            )}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="text-left p-3 font-medium">Fecha</th>
                  <th className="text-left p-3 font-medium hidden sm:table-cell">Apertura</th>
                  <th className="text-right p-3 font-medium">Saldo inicial</th>
                  <th className="text-right p-3 font-medium hidden md:table-cell">Ingresos</th>
                  <th className="text-right p-3 font-medium hidden md:table-cell">Egresos</th>
                  <th className="text-right p-3 font-medium">Conteo</th>
                  <th className="text-center p-3 font-medium">Diferencia</th>
                  <th className="text-center p-3 font-medium">Detalle</th>
                </tr>
              </thead>
              <tbody>
                {sesiones.map((s: any) => (
                  <tr key={s.id} className="border-b hover:bg-muted/30 transition-colors">
                    <td className="p-3 font-medium">{formatDate(s.fecha)}</td>
                    <td className="p-3 hidden sm:table-cell text-muted-foreground">
                      {s.usuarioApertura?.nombre || "-"}
                    </td>
                    <td className="p-3 text-right">{formatPrice(s.saldoInicial)}</td>
                    <td className="p-3 text-right hidden md:table-cell text-success-text">
                      {s.totalIngresos != null ? formatPrice(s.totalIngresos) : "-"}
                    </td>
                    <td className="p-3 text-right hidden md:table-cell text-destructive-text">
                      {s.totalEgresos != null ? formatPrice(s.totalEgresos) : "-"}
                    </td>
                    <td className="p-3 text-right">
                      {s.conteoFisico != null ? formatPrice(s.conteoFisico) : "-"}
                    </td>
                    <td className="p-3 text-center">
                      {s.diferencia != null ? (
                        <DiferenciaBadge diferencia={s.diferencia} formatPrice={formatPrice} />
                      ) : (
                        "-"
                      )}
                    </td>
                    <td className="p-3 text-center">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setDetailId(s.id)}
                      >
                        Ver
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile: cards */}
          <div className="sm:hidden divide-y">
            {sesiones.map((s: any) => (
              <div key={s.id} className="p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{formatDate(s.fecha)}</span>
                  {s.diferencia != null && (
                    <DiferenciaBadge diferencia={s.diferencia} formatPrice={formatPrice} />
                  )}
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                  <div>
                    <span className="text-muted-foreground">Saldo inicial</span>
                    <div className="font-medium">{formatPrice(s.saldoInicial)}</div>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Conteo</span>
                    <div className="font-medium">{s.conteoFisico != null ? formatPrice(s.conteoFisico) : "-"}</div>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Ingresos</span>
                    <div className="text-success-text">{s.totalIngresos != null ? formatPrice(s.totalIngresos) : "-"}</div>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Egresos</span>
                    <div className="text-destructive-text">{s.totalEgresos != null ? formatPrice(s.totalEgresos) : "-"}</div>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-xs text-muted-foreground truncate">
                    Apertura: {s.usuarioApertura?.nombre || "-"}
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => setDetailId(s.id)}>
                    Ver
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Dialog de detalle */}
      {detailId && (
        <SesionDetailDialog
          sesionId={detailId}
          open={!!detailId}
          onOpenChange={(open) => !open && setDetailId(null)}
        />
      )}
    </div>
  )
}

function DiferenciaBadge({ diferencia, formatPrice }: { diferencia: number; formatPrice: (n: number) => string }) {
  if (diferencia === 0) {
    return (
      <Badge variant="outline" className="text-success-text border-success-200">
        <Minus className="h-3 w-3 mr-1" />
        Cuadra
      </Badge>
    )
  }
  if (diferencia > 0) {
    return (
      <Badge variant="outline" className="text-warning-text border-warning-200">
        <TrendingUp className="h-3 w-3 mr-1" />
        +{formatPrice(diferencia)}
      </Badge>
    )
  }
  return (
    <Badge variant="outline" className="text-destructive-text border-destructive/30">
      <TrendingDown className="h-3 w-3 mr-1" />
      -{formatPrice(Math.abs(diferencia))}
    </Badge>
  )
}

function SesionDetailDialog({
  sesionId,
  open,
  onOpenChange,
}: {
  sesionId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { formatPrice, formatDate, timezone } = useCurrency()
  const { data, error, isLoading, mutate } = useSWR(
    open ? `/api/caja/sesiones/${sesionId}` : null,
    leerApi,
    { revalidateOnFocus: false }
  )

  const sesion = data?.sesion
  const movimientos = data?.movimientos || []

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            Detalle de cierre - {sesion ? formatDate(sesion.fecha) : "..."}
          </DialogTitle>
        </DialogHeader>
        {isLoading ? (
          <div className="flex items-center justify-center py-8">
            <AroCarga className="h-6 w-6" />
          </div>
        ) : sesion ? (
          <div className="space-y-4">
            {/* Resumen */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 bg-muted rounded-lg text-center">
                <div className="text-xs text-muted-foreground">Saldo inicial</div>
                <div className="font-bold">{formatPrice(sesion.saldoInicial)}</div>
              </div>
              <div className="p-3 bg-muted rounded-lg text-center">
                <div className="text-xs text-muted-foreground">Ingresos</div>
                <div className="font-bold text-success-text">{formatPrice(sesion.totalIngresos || 0)}</div>
              </div>
              <div className="p-3 bg-muted rounded-lg text-center">
                <div className="text-xs text-muted-foreground">Egresos</div>
                <div className="font-bold text-destructive-text">{formatPrice(sesion.totalEgresos || 0)}</div>
              </div>
              <div className="p-3 bg-muted rounded-lg text-center">
                <div className="text-xs text-muted-foreground">Conteo físico</div>
                <div className="font-bold">{formatPrice(sesion.conteoFisico || 0)}</div>
              </div>
            </div>

            {/* Arqueo */}
            <div className="p-4 bg-muted rounded-lg space-y-2">
              <div className="text-sm font-medium">Arqueo de efectivo</div>
              <div className="flex justify-between text-sm">
                <span>Saldo inicial</span>
                <span>{formatPrice(sesion.saldoInicial)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-success-text">+ Ingresos efectivo</span>
                <span className="text-success-text">{formatPrice(sesion.totalIngresosEfectivo || 0)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-destructive-text">- Egresos efectivo</span>
                <span className="text-destructive-text">{formatPrice(sesion.totalEgresosEfectivo || 0)}</span>
              </div>
              <div className="border-t pt-2 flex justify-between font-bold text-sm">
                <span>Esperado</span>
                <span>
                  {formatPrice(
                    sesion.saldoInicial +
                      (sesion.totalIngresosEfectivo || 0) -
                      (sesion.totalEgresosEfectivo || 0)
                  )}
                </span>
              </div>
              <div className="flex justify-between font-bold text-sm">
                <span>Conteo físico</span>
                <span>{formatPrice(sesion.conteoFisico || 0)}</span>
              </div>
              {sesion.diferencia != null && (
                <div
                  className={`flex justify-between font-bold text-sm pt-1 border-t ${
                    sesion.diferencia === 0
                      ? "text-success-text"
                      : sesion.diferencia > 0
                      ? "text-warning-text"
                      : "text-destructive-text"
                  }`}
                >
                  <span>
                    {sesion.diferencia === 0
                      ? "Caja cuadrada"
                      : sesion.diferencia > 0
                      ? "Sobrante"
                      : "Faltante"}
                  </span>
                  <span>{formatPrice(Math.abs(sesion.diferencia))}</span>
                </div>
              )}
            </div>

            {sesion.observacionesCierre && (
              <div className="p-3 bg-muted/50 rounded-lg">
                <div className="text-xs text-muted-foreground mb-1">Observaciones de cierre</div>
                <p className="text-sm">{sesion.observacionesCierre}</p>
              </div>
            )}

            {/* Info usuarios */}
            <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
              {sesion.usuarioApertura && (
                <span>Abierta por: {sesion.usuarioApertura.nombre}</span>
              )}
              {sesion.usuarioCierre && (
                <span>Cerrada por: {sesion.usuarioCierre.nombre}</span>
              )}
              {sesion.openedAt && (
                <span>
                  Apertura:{" "}
                  {new Date(sesion.openedAt).toLocaleTimeString("es-AR", {
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: timezone,
                  })}
                </span>
              )}
              {sesion.closedAt && (
                <span>
                  Cierre:{" "}
                  {new Date(sesion.closedAt).toLocaleTimeString("es-AR", {
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: timezone,
                  })}
                </span>
              )}
            </div>

            {/* Movimientos */}
            {movimientos.length > 0 && (
              <div>
                <div className="text-sm font-medium mb-2">
                  Movimientos ({movimientos.length})
                </div>
                <div className="space-y-1 max-h-60 overflow-y-auto">
                  {movimientos.map((m: any, i: number) => (
                    <div key={i} className="flex items-center justify-between p-2 bg-muted/50 rounded text-sm">
                      <div>
                        <span className="font-medium">{m.referencia || m.tipo}</span>
                        <span className="text-xs text-muted-foreground ml-2">
                          {new Date(m.fecha).toLocaleTimeString("es-AR", {
                            hour: "2-digit",
                            minute: "2-digit",
                            timeZone: timezone,
                          })}
                        </span>
                      </div>
                      <span className={`font-medium ${m.esEgreso ? "text-destructive-text" : "text-success-text"}`}>
                        {m.esEgreso ? "-" : "+"}
                        {formatPrice(m.monto)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <ErrorDeCarga que="el detalle del cierre" error={error} onReintentar={() => mutate()} />
        )}
      </DialogContent>
    </Dialog>
  )
}
