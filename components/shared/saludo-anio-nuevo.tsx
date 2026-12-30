"use client"

import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { IconButton } from "@/components/ui/icon-button"
import { CieloAnioNuevo } from "@/components/shared/cielo-anio-nuevo"
import { STAppLogo } from "@/components/shared/stapp-logo"
import { cn } from "@/lib/utils"

// Saludo de STApp para el Año Nuevo 2027. Las fechas están en lib/anio-nuevo.ts,
// el "ya lo leí" en hooks/use-saludo-anio-nuevo.ts, la escena en
// cielo-anio-nuevo.tsx y las animaciones en app/globals.css ("anio-").

/** Cerrado y con sello mientras está sin leer; abierto, con la tarjeta asomando, después. */
function SobreIcono({ pendiente }: { pendiente: boolean }) {
  if (pendiente) {
    return (
      <svg viewBox="0 0 24 24" className="h-6 w-6">
        <rect x="1.5" y="4.5" width="21" height="15.5" rx="2.5" fill="#1d4ed8" />
        <path d="M1.9 18.7 9.6 12M22.1 18.7 14.4 12" stroke="#1e3a8a" />
        <path
          d="M1.8 6A2.5 2.5 0 0 1 4 4.5h16A2.5 2.5 0 0 1 22.2 6L13.3 13a2.1 2.1 0 0 1-2.6 0z"
          fill="#1e3a8a"
          stroke="#fbbf24"
          strokeWidth=".7"
        />
        <circle cx="12" cy="12.2" r="4.4" fill="#fde047" />
        <path d="M12 8.9q.5 2.8 3.3 3.3-2.8.5-3.3 3.3-.5-2.8-3.3-3.3 2.8-.5 3.3-3.3z" fill="#b45309" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6">
      <path d="M1.5 10.5 10.6 3a2.2 2.2 0 0 1 2.8 0l9.1 7.5z" fill="#1e3a8a" />
      <rect x="4.5" y="4.5" width="15" height="13" rx="1.2" fill="#fffbeb" stroke="#d6d3d1" strokeWidth=".5" />
      <path d="M12 5.4q.6 3.4 4 4-3.4.6-4 4-.6-3.4-4-4 3.4-.6 4-4z" fill="#d97706" />
      <path
        d="M1.5 10.5l9.2 6a2.4 2.4 0 0 0 2.6 0l9.2-6v9a2.5 2.5 0 0 1-2.5 2.5H4a2.5 2.5 0 0 1-2.5-2.5z"
        fill="#1d4ed8"
      />
    </svg>
  )
}

/** "escritorio" y "celular" son solo el ícono; "menu", una fila del menú del celular. */
export function SaludoAnioNuevoBoton({
  variante,
  pendiente,
  onClick,
  className,
}: {
  variante: "escritorio" | "celular" | "menu"
  pendiente: boolean
  onClick: () => void
  className?: string
}) {
  const icono = (
    <span aria-hidden="true" className={cn("relative inline-flex", pendiente && "anio-sobre")}>
      <SobreIcono pendiente={pendiente} />
      {pendiente && (
        <span className="absolute -right-1 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-background bg-emerald-500" />
      )}
    </span>
  )
  const datos = { "data-saludo": variante, "data-pendiente": pendiente || undefined }

  if (variante === "menu") {
    return (
      <Button
        type="button"
        variant="ghost"
        className={cn("h-11 w-full justify-start gap-3 px-2 font-medium", className)}
        onClick={onClick}
        {...datos}
      >
        {icono}
        Saludo de Año Nuevo
      </Button>
    )
  }
  return (
    <IconButton
      type="button"
      label={pendiente ? "Abrir tu saludo de Año Nuevo (sin leer)" : "Abrir tu saludo de Año Nuevo"}
      className={cn(
        "rounded-full",
        variante === "celular" && "h-11 w-11",
        pendiente && "bg-amber-500/15 hover:bg-amber-500/25 dark:bg-amber-400/20 dark:hover:bg-amber-400/30",
        className
      )}
      onClick={onClick}
      {...datos}
    >
      {icono}
    </IconButton>
  )
}

export function SaludoAnioNuevoVentana({
  abierto,
  onOpenChange,
}: {
  abierto: boolean
  onOpenChange: (abierto: boolean) => void
}) {
  return (
    <Dialog open={abierto} onOpenChange={onOpenChange}>
      {/* Siempre de noche, también con el tema claro: por eso lleva "dark" propio. */}
      <DialogContent
        mobileSheet={false}
        hideClose
        className="dark max-w-md gap-0 overflow-x-hidden rounded-3xl border-white/10 bg-[#0a1030] p-0 pb-0 shadow-2xl sm:max-w-[25rem] sm:rounded-3xl md:max-w-[52rem] md:grid-cols-[1.12fr_1fr]"
      >
        <div className="relative h-[clamp(11rem,31dvh,17rem)] overflow-hidden md:h-[30rem] md:max-h-[calc(100dvh-2rem)]">
          <CieloAnioNuevo />
          {/* La escena se funde con la tarjeta: abajo en el celular, al costado en la computadora. */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-[#0a1030] to-transparent md:inset-y-0 md:left-auto md:right-0 md:h-auto md:w-16 md:bg-gradient-to-l" />
        </div>
        <DialogClose
          aria-label="Cerrar saludo"
          className="absolute right-2 top-2 z-10 flex h-11 w-11 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </DialogClose>
        <div className="anio-texto flex flex-col justify-center gap-3 px-6 pb-5 pt-2 sm:gap-4 sm:pb-7 md:px-8 md:py-10">
          <DialogTitle className="text-[1.4rem] font-bold leading-tight tracking-tight text-white sm:text-2xl md:text-[1.75rem]">
            Gracias por elegir STApp
          </DialogTitle>
          <DialogDescription asChild className="text-base leading-normal text-slate-200 sm:leading-relaxed">
            <div className="contents">
              <p className="text-base leading-normal text-slate-200 sm:leading-relaxed">
                Este año nos confiaron sus órdenes, sus clientes y las cuentas de su taller. Sabemos lo que eso vale y
                les agradecemos que nos hayan elegido para acompañarlos en el trabajo de todos los días.
              </p>
              <p className="text-base leading-normal text-slate-200 sm:leading-relaxed">
                En 2027 vamos a seguir mejorando STApp para que cada día les resulte más simple. Les deseamos un año con
                salud, buen trabajo y tiempo para disfrutarlo.
              </p>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-1">
                <p className="bg-gradient-to-b from-[#fff3c9] to-[#ffc04d] bg-clip-text text-2xl font-bold tracking-tight text-transparent">
                  ¡Feliz 2027!
                </p>
                <STAppLogo size="md" />
              </div>
            </div>
          </DialogDescription>
        </div>
      </DialogContent>
    </Dialog>
  )
}
