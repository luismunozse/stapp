"use client"

import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

interface AvisoNoCargoProps {
  /** Qué no se pudo cargar, con artículo: "los indicadores". */
  que: string
  onReintentar: () => void
  className?: string
}

/** Versión de una línea de `ErrorDeCarga`, para lo que acompaña a la lista y no la reemplaza. */
export function AvisoNoCargo({ que, onReintentar, className }: AvisoNoCargoProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm",
        className
      )}
    >
      <span className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-destructive-text" />
        No pudimos cargar {que}.
      </span>
      <Button type="button" variant="outline" size="sm" className="h-7" onClick={onReintentar}>
        Reintentar
      </Button>
    </div>
  )
}
