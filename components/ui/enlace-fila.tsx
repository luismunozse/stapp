import * as React from "react"
import Link from "next/link"
import { cn } from "@/lib/utils"

interface EnlaceFilaProps extends React.ComponentPropsWithoutRef<typeof Link> {
  /**
   * El área del enlace cubre toda la tarjeta. La tarjeta tiene que ser
   * `relative`, y lo que tenga acción propia adentro, `relative z-10`.
   */
  estirado?: boolean
}

/**
 * El enlace al detalle de una fila o de una tarjeta.
 *
 * Una fila con `onClick` se abre solo con el mouse: no recibe foco ni la nombra
 * un lector de pantalla. Este enlace va en el dato que la identifica (número,
 * patente, nombre) y además permite abrirla en otra pestaña.
 *
 * No precarga: una lista de veinte filas pediría veinte pantallas.
 */
export function EnlaceFila({ estirado = false, prefetch = false, className, ...props }: EnlaceFilaProps) {
  return (
    <Link
      prefetch={prefetch}
      className={cn(
        "rounded-sm focus-visible:outline-none",
        estirado
          ? "after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring"
          : "focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
      {...props}
    />
  )
}
