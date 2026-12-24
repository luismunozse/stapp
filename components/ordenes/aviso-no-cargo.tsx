"use client"

import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"

interface AvisoNoCargoProps {
  /** Qué no se pudo cargar, con artículo: "los técnicos". */
  que: string
  onReintentar: () => void
  /** Qué se puede hacer mientras tanto. */
  children?: ReactNode
}

/** Aviso corto dentro de un formulario: una opción que no cargó no es una lista vacía. */
export function AvisoNoCargo({ que, onReintentar, children }: AvisoNoCargoProps) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-warning-text">
      <span>
        No pudimos cargar {que}.{children ? <> {children}</> : null}
      </span>
      <Button type="button" variant="outline" size="sm" onClick={onReintentar}>
        Reintentar
      </Button>
    </div>
  )
}
