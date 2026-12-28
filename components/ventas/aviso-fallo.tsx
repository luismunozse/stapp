import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/** Aviso en línea de que un dato de apoyo no se pudo leer. Para listas enteras va `ErrorDeCarga`. */
export function AvisoFallo({
  children,
  onReintentar,
  className,
}: {
  children: ReactNode
  onReintentar: () => void
  className?: string
}) {
  return (
    <div role="alert" className={cn("flex flex-wrap items-center gap-x-2 text-sm text-destructive-text", className)}>
      <span>{children}</span>
      <button
        type="button"
        onClick={onReintentar}
        className="inline-flex min-h-11 items-center font-medium underline underline-offset-2 md:min-h-0"
      >
        Reintentar
      </button>
    </div>
  )
}
