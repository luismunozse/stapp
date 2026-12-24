"use client"

import useSWR from "swr"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { DataTable, type Column } from "@/components/ui/data-table"
import { Badge } from "@/components/ui/badge"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { FileText, CheckCircle2, AlertCircle, Clock } from "lucide-react"
import type { Importacion, EntityImportType } from "@/types"
import { useCurrency } from "@/contexts/currency-context"
import { leerApi } from "@/lib/pedir-api"

interface ImportHistoryProps {
  entityType?: EntityImportType
}

export function ImportHistory({ entityType }: ImportHistoryProps) {
  const { formatDate } = useCurrency()
  const { data, error, isLoading, mutate } = useSWR<Importacion[]>(
    `/api/import/history${entityType ? `?entityType=${entityType}` : ""}`,
    leerApi,
  )

  const columns: Column<Importacion>[] = [
    {
      key: 'filename',
      header: 'Archivo',
      render: (imp) => (
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-muted-foreground" />
          <div>
            <div className="font-medium">{imp.filename}</div>
            <div className="text-xs text-muted-foreground">
              {(imp.fileSize / 1024).toFixed(2)} KB
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'entityType',
      header: 'Tipo',
      render: (imp) => (
        <Badge variant="outline">
          {imp.entityType === 'CLIENTES' ? 'Clientes' : imp.entityType === 'SERVICIOS' ? 'Servicios' : 'Inventario'}
        </Badge>
      ),
    },
    {
      key: 'totalRows',
      header: 'Total',
      render: (imp) => imp.totalRows,
    },
    {
      key: 'successCount',
      header: 'Exitosos',
      render: (imp) => (
        <span className="text-success-text flex items-center gap-1">
          <CheckCircle2 className="h-3 w-3" />
          {imp.successCount}
        </span>
      ),
    },
    {
      key: 'skippedCount',
      header: 'Omitidos',
      render: (imp) => (
        <span className="text-warning-text flex items-center gap-1">
          <Clock className="h-3 w-3" />
          {imp.skippedCount}
        </span>
      ),
    },
    {
      key: 'errorCount',
      header: 'Errores',
      render: (imp) => (
        <span className="text-destructive-text flex items-center gap-1">
          <AlertCircle className="h-3 w-3" />
          {imp.errorCount}
        </span>
      ),
    },
    {
      key: 'createdAt',
      header: 'Fecha',
      sortable: true,
      render: (imp) => formatDate(imp.createdAt),
    },
    {
      key: 'user',
      header: 'Usuario',
      render: (imp) => imp.user?.nombre || '-',
    },
  ]

  return (
    <Card>
      <CardHeader>
        <CardTitle>Historial de importaciones</CardTitle>
      </CardHeader>
      <CardContent>
        {error && (
          <ErrorDeCarga que="las importaciones" error={error} conDatos={!!data} onReintentar={() => mutate()} />
        )}
        {(data || !error) && (
          <DataTable
            data={data ?? []}
            columns={columns}
            keyExtractor={(imp) => imp.id}
            loading={isLoading}
            emptyMessage="No hay importaciones registradas"
          />
        )}
      </CardContent>
    </Card>
  )
}
