"use client"

import useSWR from "swr"
import { FileMinus } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useCurrency } from "@/contexts/currency-context"
import type { NotaCreditoFila } from "@/lib/notas-credito/listado"
import { AvisoFallo } from "@/components/ventas/aviso-fallo"
import { esFalla } from "@/components/ventas/use-saldo-cuenta"
import { leerApi } from "@/lib/pedir-api"
import { NotaCreditoAcciones } from "./nota-credito-acciones"

const fetcher = async (url: string): Promise<NotaCreditoFila[]> => {
  const body = await leerApi(url)
  return Array.isArray(body) ? body : []
}

/**
 * Las NC de una orden (incluidas las anuladas). Misma clave SWR que el bloque y
 * que el `mutate` del detalle tras emitir una NC.
 */
export function useNotasCreditoOrden(ordenId: string) {
  return useSWR<NotaCreditoFila[]>(`/api/ordenes/${ordenId}/notas-credito`, fetcher, {
    revalidateOnFocus: false,
  })
}

/**
 * Las notas de crédito de una orden, para quien ve la orden. Solo lectura e
 * impresión: emitir desde acá es del PR5 y anular, del PR6.
 */
export function NotasCreditoOrden({ ordenId }: { ordenId: string }) {
  const { formatPrice, formatDate } = useCurrency()
  const { data, error, mutate } = useNotasCreditoOrden(ordenId)
  const notas = data ?? []
  // Si la orden no es de este usuario el bloque no aparece; si se cayó, se dice: una nota de
  // crédito que no se ve parece plata que nunca se devolvió.
  if (error && !data && esFalla(error)) {
    return (
      <Card>
        <CardContent className="p-4">
          <AvisoFallo onReintentar={() => mutate()}>No pudimos cargar las notas de crédito de esta orden.</AvisoFallo>
        </CardContent>
      </Card>
    )
  }
  if (notas.length === 0) return null

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FileMinus className="h-5 w-5" />
          Notas de crédito ({notas.length})
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {notas.map((nc) => (
          <div key={nc.id} className="space-y-2 rounded-lg border p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-medium">{nc.numero}</span>
                {nc.anulada ? <Badge variant="destructive">Anulada</Badge> : null}
              </div>
              <span className={nc.anulada ? "text-muted-foreground line-through" : "font-bold text-destructive-text"}>
                -{formatPrice(nc.monto)}
              </span>
            </div>
            <div className="text-sm text-muted-foreground">{nc.motivo}</div>
            {nc.montoAplicadoDeuda > 0 || nc.montoReembolso > 0 ? (
              <div className="text-sm text-muted-foreground">
                {[
                  nc.montoAplicadoDeuda > 0 ? `Bajó la deuda ${formatPrice(nc.montoAplicadoDeuda)}` : null,
                  nc.montoReembolso > 0
                    ? `Reintegro ${formatPrice(nc.montoReembolso)}${nc.metodoLabel ? ` (${nc.metodoLabel})` : ""}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            ) : null}
            <div className="text-xs text-muted-foreground">
              {formatDate(nc.fecha)}
              {nc.usuarioNombre ? ` — ${nc.usuarioNombre}` : ""}
            </div>
            <NotaCreditoAcciones id={nc.id} anulada={nc.anulada} />
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
