"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Clock, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { volvioDePagar } from "@/lib/subscriptions/pago-unico"

interface AvisoPagoUnicoBannerProps {
  tipo: "por_vencer" | "vencido"
  /** "hoy", "mañana", "ayer" o "el 4 de enero" (ver `cuando`). */
  vence: string
  margenHasta: string
  /** Queda un día o menos: no se puede cerrar. */
  ultimoDia: boolean
}

const CERRADO_KEY = "aviso-pago-unico-cerrado"
const HORAS_CERRADO = 24

/** Vence un pago único: se renueva a mano, así que se avisa en el panel. */
export function AvisoPagoUnicoBanner({ tipo, vence, margenHasta, ultimoDia }: AvisoPagoUnicoBannerProps) {
  const params = useSearchParams()
  const [cerrado, setCerrado] = useState(!ultimoDia) // Arranca oculto si se pudo haber cerrado, para que no parpadee.

  useEffect(() => {
    if (ultimoDia) return setCerrado(false)
    try {
      const desde = Number(localStorage.getItem(CERRADO_KEY)) || 0
      setCerrado(Date.now() - desde < HORAS_CERRADO * 3600_000)
    } catch {
      setCerrado(false)
    }
  }, [ultimoDia])

  // El layout guarda el acceso un minuto: a quien vuelve de pagar no se le pide que pague otra vez.
  if (cerrado || volvioDePagar(params)) return null

  const cerrar = () => {
    try {
      localStorage.setItem(CERRADO_KEY, String(Date.now()))
    } catch {}
    setCerrado(true)
  }

  return (
    <div
      role="status"
      className={cn(
        "w-full pl-4 pr-3 py-1.5 border-b flex items-center gap-2 sm:gap-3 text-xs",
        tipo === "vencido"
          ? "bg-red-50/70 dark:bg-red-950/20 border-red-200/70 dark:border-red-900/40 text-red-900 dark:text-red-200"
          : "bg-amber-50/70 dark:bg-amber-950/20 border-amber-200/70 dark:border-amber-900/40 text-amber-900 dark:text-amber-200"
      )}
    >
      <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <div className="flex-1 min-w-0">
        <span className="font-medium">
          Tu plan {tipo === "vencido" ? "venció" : "vence"} {vence}.{" "}
        </span>
        <span>
          {tipo === "vencido"
            ? `Renovalo ${margenHasta === "hoy" ? "hoy" : `hasta ${margenHasta}`} para no pasar al plan Free.`
            : "Si lo renovás ahora no perdés días."}
        </span>
      </div>
      <Link
        href="/configuracion/billing?renovar=true"
        className={cn(
          "inline-flex items-center px-2 sm:px-2.5 py-1 rounded-md font-semibold text-xs shrink-0 text-white transition-colors",
          tipo === "vencido" ? "bg-red-600 hover:bg-red-700" : "bg-amber-700 hover:bg-amber-800"
        )}
      >
        Renovar
      </Link>
      {!ultimoDia && (
        <button onClick={cerrar} className="opacity-60 hover:opacity-100 shrink-0 p-0.5" aria-label="Cerrar aviso">
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}
