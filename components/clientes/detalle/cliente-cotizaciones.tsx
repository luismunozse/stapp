"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import useSWR from "swr"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { estadoConfig } from "@/components/cotizaciones/estado-config"
import { StatusPill } from "@/components/ui/status-pill"
import { DataTable, type Column } from "@/components/ui/data-table"
import { EnlaceFila } from "@/components/ui/enlace-fila"
import { useCurrency } from "@/contexts/currency-context"

function EstadoBadge({ estado }: { estado: string }) {
  const config = estadoConfig[estado]
  if (!config) return <Badge variant="outline">{estado}</Badge>
  return (
    <StatusPill tone={config.tone} icon={config.icon}>
      {config.label}
    </StatusPill>
  )
}

/** Quote numbers come formatted ("COT-0039", lib/counters); only bare numbers get a "#". */
function numeroVisible(numero: number | string): string {
  const texto = String(numero)
  return /^\d+$/.test(texto) ? `#${texto}` : texto
}

interface CotizacionRow {
  id: string
  numeroCotizacion: number | string
  estado: string
  total: number
  createdAt: string
}

interface Props {
  clienteId: string
}

export function ClienteCotizaciones({ clienteId }: Props) {
  const router = useRouter()
  const { formatDate, formatPrice } = useCurrency()
  const [page, setPage] = useState(1)
  const pageSize = 10

  const apiUrl = `/api/cotizaciones?clienteId=${clienteId}&page=${page}&limit=${pageSize}`
  const { data, error, isLoading, mutate } = useSWR<{ data: CotizacionRow[]; total: number }>(
    apiUrl,
    leerApi,
    { revalidateOnFocus: false, keepPreviousData: true }
  )

  const cotizaciones = data?.data || []
  const total = data?.total || 0

  const columns: Column<CotizacionRow>[] = [
    {
      key: "numeroCotizacion",
      header: "N°",
      render: (c) => <EnlaceFila href={`/cotizaciones/${c.id}`} className="font-medium hover:underline">{numeroVisible(c.numeroCotizacion)}</EnlaceFila>,
    },
    {
      key: "estado",
      header: "Estado",
      render: (c) => <EstadoBadge estado={c.estado} />,
    },
    {
      key: "total",
      header: "Total",
      hideOnMobile: true,
      render: (c) => formatPrice(c.total),
    },
    {
      key: "createdAt",
      header: "Fecha",
      hideOnMobile: true,
      render: (c) => formatDate(c.createdAt),
    },
  ]

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Presupuestos</CardTitle>
      </CardHeader>
      <CardContent className="p-0 sm:p-6 sm:pt-0">
        {!!error && !!data && (
          <div className="px-4 pb-3 sm:px-0">
            <ErrorDeCarga que="los presupuestos" error={error} conDatos onReintentar={() => void mutate()} />
          </div>
        )}
        {error && !data ? (
          <ErrorDeCarga que="los presupuestos" error={error} onReintentar={() => void mutate()} />
        ) : (
        <DataTable
          data={cotizaciones}
          columns={columns}
          keyExtractor={(c) => c.id}
          loading={isLoading}
          emptyMessage="Sin presupuestos registrados"
          onRowClick={(c) => router.push(`/cotizaciones/${c.id}`)}
          renderMobileCard={(c) => (
            <div className="space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <EnlaceFila href={`/cotizaciones/${c.id}`} className="font-medium text-sm">{numeroVisible(c.numeroCotizacion)}</EnlaceFila>
                <EstadoBadge estado={c.estado} />
              </div>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{formatDate(c.createdAt)}</span>
                <span className="tabular-nums font-medium text-foreground">{formatPrice(c.total)}</span>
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
