import Link from "next/link"
import { Plus, Store, Landmark } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * Una sola acción principal: recibir un equipo. Los cobros pendientes no van acá:
 * ya están, con el monto, en la franja de lo urgente (ActionStrip).
 */
const ACCIONES = [
  { label: "Nueva orden", corto: "Nueva orden", href: "/ordenes?nueva=1", icon: Plus, principal: true },
  { label: "Ir al POS", corto: "POS", href: "/pos", icon: Store, principal: false },
  { label: "Abrir caja del día", corto: "Caja", href: "/caja", icon: Landmark, principal: false },
]

export function QuickActions() {
  return (
    <div className="grid grid-cols-3 gap-2 sm:flex sm:gap-3">
      {ACCIONES.map(({ label, corto, href, icon: Icon, principal }) => (
        <Link
          key={href}
          href={href}
          aria-label={label}
          className={cn(
            "flex min-h-11 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2.5 text-center text-xs font-medium leading-tight",
            "sm:flex-row sm:gap-2 sm:rounded-lg sm:px-4 sm:text-sm",
            "transition-colors motion-safe:transition motion-safe:active:scale-[0.97]",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
            principal
              ? "bg-primary text-primary-foreground hover:bg-primary/90"
              : "border border-border bg-card text-foreground hover:bg-accent"
          )}
        >
          <Icon className="h-5 w-5 sm:h-4 sm:w-4" aria-hidden="true" />
          <span className="sm:hidden">{corto}</span>
          <span className="hidden sm:inline">{label}</span>
        </Link>
      ))}
    </div>
  )
}
