"use client"

import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorDeApi } from "@/lib/pedir-api"

interface ErrorDeCargaProps {
  /** Qué no se pudo cargar, con artículo: "los clientes". */
  que: string
  error: unknown
  /** Hay datos anteriores a la vista: se avisa arriba de la lista en vez de reemplazarla. */
  conDatos?: boolean
  onReintentar: () => void
}

/** Aviso de que una lista no se pudo leer, para no confundirla con una lista vacía. */
export function ErrorDeCarga({ que, error, conDatos = false, onReintentar }: ErrorDeCargaProps) {
  if (conDatos) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm"
      >
        <span className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-destructive-text" />
          No pudimos actualizar {que}. Lo que ves puede no estar al día.
        </span>
        <Button variant="outline" size="sm" className="h-7" onClick={onReintentar}>
          Reintentar
        </Button>
      </div>
    )
  }

  // Un 500 suele repetir el título ("Error al obtener clientes"): solo suman la falta de
  // conexión y la de permiso.
  const conDetalle = error instanceof ErrorDeApi && (error.status === 0 || error.status === 403)
  return (
    <div role="alert">
      <EmptyState
        icon={AlertTriangle}
        variant="error"
        title={`No pudimos cargar ${que}`}
        description={conDetalle ? error.message : "Probá de nuevo en un momento."}
        action={{ label: "Reintentar", onClick: onReintentar }}
      />
    </div>
  )
}
