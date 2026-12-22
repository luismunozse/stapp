import * as React from "react"
import { cn } from "@/lib/utils"

/** Aro que gira. `grosor` está en unidades del viewBox (24). */
export function AroCarga({ className, grosor = 2.5, ...props }: React.ComponentPropsWithoutRef<"svg"> & { grosor?: number }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={grosor} aria-hidden="true" className={cn("animate-spin", className)} {...props}>
      <circle cx="12" cy="12" r="10" opacity="0.2" />
      <path d="M12 2a10 10 0 0 1 10 10" strokeLinecap="round" />
    </svg>
  )
}

const SIZE_CLASSES = {
  xs: "h-3 w-3",
  sm: "h-4 w-4",
  md: "h-5 w-5",
  lg: "h-8 w-8",
} as const

export type SpinnerSize = keyof typeof SIZE_CLASSES

export interface SpinnerProps extends React.HTMLAttributes<HTMLSpanElement> {
  /** Tamaño del ícono (default `sm`, 16 px). */
  size?: SpinnerSize
  /** Texto para lectores de pantalla (default "Cargando…"). */
  label?: string
}

/**
 * Indicador de carga accesible: `role="status"` y un texto sr-only.
 * Para esperas grandes (una pantalla, una lista) está `STAppSpinner`.
 * Usa `currentColor`, así que funciona en claro, en oscuro y sobre
 * cualquier variante de botón.
 */
const Spinner = React.forwardRef<HTMLSpanElement, SpinnerProps>(
  ({ size = "sm", label = "Cargando…", className, ...props }, ref) => (
    <span
      ref={ref}
      role="status"
      className={cn("inline-flex items-center justify-center", className)}
      {...props}
    >
      <AroCarga className={SIZE_CLASSES[size]} />
      <span className="sr-only">{label}</span>
    </span>
  ),
)
Spinner.displayName = "Spinner"

export { Spinner }
