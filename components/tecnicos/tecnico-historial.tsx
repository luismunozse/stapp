"use client"

import { useEffect, useState } from "react"
import useSWR from "swr"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"
import Link from "next/link"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { OrderStatusBadge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Search,
  ChevronLeft,
  ChevronRight,
  Calendar,
  Hash,
} from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { AroCarga } from "@/components/ui/spinner"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"

interface Orden {
  id: string
  numeroOrden: number
  codigoOrden: string | null
  dispositivo: string
  estado: string
  fechaIngreso: string
  fechaCompletado: string | null
  fechaPrometida: string | null
  costoFinal: number | null
  cliente: string | null
}

interface Response {
  items: Orden[]
  page: number
  limit: number
  total: number
  totalPages: number
}

function useDebounced<T>(value: T, delay = 300): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), delay)
    return () => clearTimeout(t)
  }, [value, delay])
  return v
}

export function TecnicoHistorial({ tecnicoId }: { tecnicoId: string }) {
  const { formatPrice, formatDate } = useCurrency()
  const te = useTextosEquipo()
  const [page, setPage] = useState(1)
  const [estado, setEstado] = useState<string>("todas")
  const [q, setQ] = useState("")
  const qDebounced = useDebounced(q, 300)

  useEffect(() => {
    setPage(1)
  }, [estado, qDebounced])

  const qs = new URLSearchParams({
    page: String(page),
    limit: "10",
    estado,
  })
  if (qDebounced.trim()) qs.set("q", qDebounced.trim())

  const { data, error, isLoading, mutate } = useSWR<Response>(
    `/api/tecnicos/${tecnicoId}/ordenes?${qs.toString()}`,
    leerApi,
    { revalidateOnFocus: false, keepPreviousData: true }
  )

  const items = data?.items || []
  const totalPages = data?.totalPages || 0
  const total = data?.total || 0

  return (
    <Card>
      <CardHeader className="p-4 sm:p-6 pb-3 sm:pb-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <CardTitle className="text-base sm:text-lg">Historial de órdenes</CardTitle>
          <div className="text-xs text-muted-foreground">
            {!data ? (error ? "" : "…") : `${total} ${total === 1 ? "orden" : "órdenes"}`}
          </div>
        </div>
        <div className="flex flex-col sm:flex-row gap-2 mt-3">
          <div className="relative flex-1">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              aria-label="Buscar en el historial"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`Buscar por ${te.equipo} o código…`}
              className="pl-8 h-9"
            />
          </div>
          <Select value={estado} onValueChange={setEstado}>
            <SelectTrigger aria-label="Filtrar por estado" className="h-9 w-full sm:w-[180px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todas">Todos los estados</SelectItem>
              <SelectItem value="activas">Solo activas</SelectItem>
              <SelectItem value="completadas">Completadas</SelectItem>
              <SelectItem value="RECIBIDO">Recibido</SelectItem>
              <SelectItem value="EN_DIAGNOSTICO">En diagnóstico</SelectItem>
              <SelectItem value="PRESUPUESTADO">Presupuestado</SelectItem>
              <SelectItem value="APROBADO">Aprobado</SelectItem>
              <SelectItem value="EN_REPARACION">En reparación</SelectItem>
              <SelectItem value="ESPERANDO_REPUESTO">Esperando repuesto</SelectItem>
              <SelectItem value="REPARADO">Reparado</SelectItem>
              <SelectItem value="ENTREGADO">Entregado</SelectItem>
              <SelectItem value="CANCELADO">Cancelado</SelectItem>
              <SelectItem value="SIN_REPARACION">Sin reparación</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </CardHeader>
      <CardContent className="p-4 sm:p-6 pt-0">
        {!!error && !!data && (
          <div className="mb-3">
            <ErrorDeCarga que="las órdenes" error={error} conDatos onReintentar={() => void mutate()} />
          </div>
        )}
        {error && !data ? (
          <ErrorDeCarga que="las órdenes" error={error} onReintentar={() => void mutate()} />
        ) : isLoading && !data ? (
          <div className="py-8 text-center text-muted-foreground flex items-center justify-center gap-2 text-sm">
            <AroCarga className="h-4 w-4" /> Cargando…
          </div>
        ) : items.length === 0 ? (
          <div className="py-8 text-center text-muted-foreground">
            <Hash className="h-8 w-8 mx-auto mb-2 text-muted-foreground/40" />
            <p className="text-sm">No hay órdenes que coincidan.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {items.map((orden) => (
              <Link
                key={orden.id}
                href={`/ordenes/${orden.id}`}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between p-3 border rounded-lg hover:bg-muted/50 transition-colors gap-2"
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div className="font-medium text-sm text-primary shrink-0">
                    {orden.codigoOrden || `#${orden.numeroOrden}`}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-sm truncate">
                      {orden.dispositivo}
                    </div>
                    {orden.cliente && (
                      <div className="text-xs text-muted-foreground truncate">
                        {orden.cliente}
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between sm:justify-end gap-3 sm:gap-4 shrink-0">
                  {orden.costoFinal != null && (
                    <span className="text-xs font-medium tabular-nums">
                      {formatPrice(orden.costoFinal)}
                    </span>
                  )}
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Calendar className="h-3 w-3" />
                    {formatDate(orden.fechaIngreso)}
                  </span>
                  <OrderStatusBadge
                    status={orden.estado}
                    showIcon={false}
                    className="text-xs whitespace-nowrap"
                  />
                </div>
              </Link>
            ))}
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between mt-4 pt-3 border-t">
            <span className="text-xs text-muted-foreground">
              Página {data?.page ?? page} de {totalPages}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1 || isLoading}
              >
                <ChevronLeft className="h-4 w-4" />
                Anterior
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages || isLoading}
              >
                Siguiente
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
