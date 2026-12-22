import { AroCarga } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import { STAppLogo } from "./stapp-logo"

interface STAppSpinnerProps {
  /** Texto para lectores de pantalla; se ve si el dispositivo pide menos movimiento. */
  label?: string
  className?: string
}

/** Teléfono de STApp con el aro girando, para esperas grandes. En botones va `Spinner`. */
export function STAppSpinner({ label = "Cargando…", className }: STAppSpinnerProps) {
  return (
    <div role="status" className={cn("flex flex-col items-center gap-3", className)}>
      <div className="relative flex h-20 w-20 items-center justify-center">
        <AroCarga grosor={1.2} className="absolute inset-0 h-full w-full text-primary" />
        <STAppLogo size="md" showText={false} />
      </div>
      <span className="sr-only text-sm text-muted-foreground motion-reduce:not-sr-only">{label}</span>
    </div>
  )
}

/** El spinner centrado en el área de contenido, con el menú a la vista. */
export function PantallaCargando({ label }: { label?: string }) {
  return (
    <div className="aparecer-con-demora flex min-h-[60dvh] items-center justify-center">
      <STAppSpinner label={label} />
    </div>
  )
}
