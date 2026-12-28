import * as React from "react"
import { cardVariants } from "./card"
import { cn } from "@/lib/utils"

interface TarjetaBotonProps extends React.ComponentPropsWithoutRef<"button"> {
  /** Si la tarjeta elige algo (un filtro, un segmento): si está elegida. */
  elegida?: boolean
}

/**
 * Una tarjeta entera que se toca para hacer algo en la misma pantalla. Es un
 * `<button>` de verdad: una `Card` con `onClick` no se puede usar con el teclado.
 * Para ir a otra pantalla va `EnlaceFila`.
 */
export function TarjetaBoton({ elegida, className, ...props }: TarjetaBotonProps) {
  return (
    <button
      type="button"
      aria-pressed={elegida}
      className={cn(
        cardVariants(),
        "w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
      {...props}
    />
  )
}
