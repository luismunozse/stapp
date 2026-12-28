"use client"

import { useRef, type ReactNode } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { Dialog, DialogOverlay, DialogPortal, DialogTitle } from "@/components/ui/dialog"

interface HojaAltaProps {
  titulo: string
  /** Escape. Quien la usa decide si pregunta antes de cerrar. */
  onPedirCierre: () => void
  children: ReactNode
}

/**
 * Alta a pantalla completa en el celular y ventana centrada en la compu, con el foco
 * adentro. El scroll vive en la caja y no en el fondo: así el encabezado y la barra de
 * acciones quedan pegados a sus bordes. z-[60] tapa navbar y barra inferior y deja por
 * encima (z-[70]) los selectores y diálogos que abre el formulario.
 */
export function HojaAlta({ titulo, onPedirCierre, children }: HojaAltaProps) {
  const cajaRef = useRef<HTMLDivElement>(null)
  const volverA = useRef<HTMLElement | null>(null)
  return (
    <Dialog open>
      <DialogPortal>
        <DialogOverlay className="z-[60]" />
        <DialogPrimitive.Content
          ref={cajaRef}
          aria-describedby={undefined}
          // El botón Atrás de Android cierra con Escape todo diálogo con data-state="open".
          // Acá tiene que volver un paso: lo resuelve el formulario con "app:back".
          data-state="alta"
          className="fixed inset-0 z-[60] overflow-y-auto overscroll-contain bg-background outline-none sm:inset-x-6 sm:bottom-auto sm:top-6 sm:mx-auto sm:max-h-[calc(100dvh-3rem)] sm:max-w-3xl sm:rounded-lg"
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            volverA.current = document.activeElement as HTMLElement | null
            cajaRef.current?.focus()
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            volverA.current?.focus()
          }}
          onEscapeKeyDown={(e) => {
            e.preventDefault()
            onPedirCierre()
          }}
          // Un clic afuera no cierra: se perdería la carga por un toque de más.
          onInteractOutside={(e) => e.preventDefault()}
        >
          <DialogTitle className="sr-only">{titulo}</DialogTitle>
          {children}
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  )
}
