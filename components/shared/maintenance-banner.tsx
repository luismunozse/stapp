"use client"

import { useState, useEffect, useLayoutEffect, useRef } from "react"
import { Wrench, X, Info, AlertTriangle } from "lucide-react"
import { cn } from "@/lib/utils"

const BANNER_DISMISS_KEY_PREFIX = "maintenance-banner-dismissed:"

type Severity = "INFO" | "WARNING" | "CRITICAL"

interface MaintenanceBannerProps {
  message: string
  severity?: Severity
}

const severityStyles: Record<Severity, string> = {
  INFO: "bg-blue-500 text-white border-blue-600 hover:bg-blue-600/40",
  WARNING: "bg-amber-500 text-amber-950 border-amber-600",
  CRITICAL: "bg-red-500 text-white border-red-600",
}

const severityDismissHover: Record<Severity, string> = {
  INFO: "hover:bg-blue-600/40",
  WARNING: "hover:bg-amber-600/40",
  CRITICAL: "hover:bg-red-600/40",
}

const severityIcons: Record<Severity, typeof Wrench> = {
  INFO: Info,
  WARNING: Wrench,
  CRITICAL: AlertTriangle,
}

export function MaintenanceBanner({ message, severity = "WARNING" }: MaintenanceBannerProps) {
  const [isDismissed, setIsDismissed] = useState(false)
  const [mounted, setMounted] = useState(false)

  // Key per message hash so cambios del superadmin resetean el dismiss
  const dismissKey = `${BANNER_DISMISS_KEY_PREFIX}${message}`

  useEffect(() => {
    // Dismiss persiste en localStorage para que no reaparezca hasta que
    // el superadmin cambie el mensaje (el key incluye hash del mensaje)
    const dismissed = localStorage.getItem(dismissKey)
    if (dismissed && severity !== "CRITICAL") {
      setIsDismissed(true)
    }
    setMounted(true)
  }, [dismissKey, severity])

  // En el celular, uno de mantenimiento o crítico queda fijo bajo el
  // encabezado. Su alto depende del mensaje: se publica en `--aviso-alto` para
  // que el layout le reserve ese lugar y no tape lo de abajo (0 si el usuario lo
  // cerró). Uno informativo va en su lugar: ahí puede estar el de prueba.
  const fijoEnCelular = severity !== "INFO"
  const contenedorRef = useRef<HTMLDivElement>(null)
  const visible = mounted && !isDismissed
  useLayoutEffect(() => {
    if (!mounted || !fijoEnCelular) return
    const raiz = document.documentElement
    const el = contenedorRef.current
    const publicar = () => raiz.style.setProperty("--aviso-alto", `${el?.offsetHeight ?? 0}px`)
    publicar()
    if (!el || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(publicar)
    observer.observe(el)
    return () => observer.disconnect()
  }, [mounted, visible, message, fijoEnCelular])
  useEffect(() => () => void document.documentElement.style.removeProperty("--aviso-alto"), [])

  const handleDismiss = () => {
    localStorage.setItem(dismissKey, "1")
    setIsDismissed(true)
  }

  if (!visible) return null

  const Icon = severityIcons[severity]
  const isCritical = severity === "CRITICAL"

  return (
    <div
      ref={contenedorRef}
      // En computadora, siempre en su lugar de AvisosBajoLaBarra: flotando
      // arriba tapaba el buscador, el asistente y el plan.
      className={cn(
        "flex justify-center",
        fijoEnCelular &&
          "fixed top-[calc(3.5rem+env(safe-area-inset-top,0px))] left-0 right-0 z-40 px-4 pt-3 pointer-events-none lg:static lg:p-0"
      )}
    >
      <div
        className={cn(
          "px-4 py-2 text-sm font-medium rounded-2xl shadow-lg flex items-center gap-2 pointer-events-auto border max-w-full",
          severityStyles[severity]
        )}
        role="status"
      >
        <Icon className="h-4 w-4 shrink-0" />
        <span className="min-w-0 break-words">{message}</span>
        {!isCritical && (
          <button
            onClick={handleDismiss}
            className={cn(
              "ml-1 p-1 rounded-full transition-colors shrink-0",
              severityDismissHover[severity]
            )}
            aria-label="Cerrar aviso"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  )
}
