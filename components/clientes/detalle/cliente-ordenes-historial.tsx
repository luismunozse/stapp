"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import useSWR from "swr"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { OrderStatusBadge } from "@/components/ui/badge"
import { DataTable, type Column } from "@/components/ui/data-table"
import { EnlaceFila } from "@/components/ui/enlace-fila"
import { useCurrency } from "@/contexts/currency-context"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"

interface OrdenRow {
  id: string
  numeroOrden: number
  dispositivo: string
  estado: string
  fechaIngreso: string
  costoFinal: number
}

interface Props {
  clienteId: string
}

export function ClienteOrdenesHistorial({ clienteId }: Props) {
  return <OrdenesHistorial filtro={`clienteId=${clienteId}`} />
}

/** Historial paginado de órdenes. `filtro` es el parámetro que lo acota (cliente o vehículo). */
export function OrdenesHistorial({ filtro }: { filtro: string }) {
  const router = useRouter()
  const { formatDate, formatPrice } = useCurrency()
  const te = useTextosEquipo()
  const [page, setPage] = useState(1)
  const pageSize = 10

  const apiUrl = `/api/ordenes?${filtro}&page=${page}&limit=${pageSize}&sortBy=fecha_ingreso&sortOrder=desc`
  const { data, error, isLoading, mutate } = useSWR<{ data: OrdenRow[]; total: number }>(
    apiUrl,
    leerApi,
    { revalidateOnFocus: false, keepPreviousData: true }
  )

  const ordenes = data?.data || []
  const total = data?.total || 0

  const columns: Column<OrdenRow>[] = [
    {
      key: "numeroOrden",
      header: "Orden",
      render: (o) => <EnlaceFila href={`/ordenes/${o.id}`} className="font-medium hover:underline">#{o.numeroOrden}</EnlaceFila>,
    },
    {
      key: "dispositivo",
      header: te.Equipo,
    },
    {
      key: "estado",
      header: "Estado",
      render: (o) => <OrderStatusBadge status={o.estado} showIcon />,
    },
    {
      key: "fechaIngreso",
      header: "Ingreso",
      hideOnMobile: true,
      render: (o) => formatDate(o.fechaIngreso),
    },
    {
      key: "costoFinal",
      header: "Total",
      hideOnMobile: true,
      render: (o) => formatPrice(o.costoFinal),
    },
  ]

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Historial de órdenes</CardTitle>
      </CardHeader>
      <CardContent className="p-0 sm:p-6 sm:pt-0">
        {!!error && !!data && (
          <div className="px-4 pb-3 sm:px-0">
            <ErrorDeCarga que="las órdenes" error={error} conDatos onReintentar={() => void mutate()} />
          </div>
        )}
        {error && !data ? (
          <ErrorDeCarga que="las órdenes" error={error} onReintentar={() => void mutate()} />
        ) : (
        <DataTable
          data={ordenes}
          columns={columns}
          keyExtractor={(o) => o.id}
          loading={isLoading}
          emptyMessage="Sin órdenes registradas"
          onRowClick={(o) => router.push(`/ordenes/${o.id}`)}
          renderMobileCard={(o) => (
            <div className="space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <EnlaceFila href={`/ordenes/${o.id}`} className="min-w-0 break-words font-medium text-sm">#{o.numeroOrden} · {o.dispositivo}</EnlaceFila>
                <OrderStatusBadge status={o.estado} showIcon className="shrink-0" />
              </div>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{formatDate(o.fechaIngreso)}</span>
                <span className="tabular-nums font-medium text-foreground">{formatPrice(o.costoFinal)}</span>
              </div>
            </div>
          )}
          pagination={{
            page,
            pageSize,
            total,
            onPageChange: setPage,
            onPageSizeChange: () => {},
          }}
        />
        )}
      </CardContent>
    </Card>
  )
}
