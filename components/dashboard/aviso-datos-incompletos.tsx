"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"

/** Parte del Inicio no se pudo leer: dice qué falta, para no confundirlo con un cero. */
export function AvisoDatosIncompletos({ que }: { que: string }) {
  const router = useRouter()
  const [reintentando, startTransition] = useTransition()

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm"
    >
      <span className="flex min-w-0 flex-1 basis-60 items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-destructive-text" aria-hidden />
        No pudimos cargar {que}.
      </span>
      <Button
        variant="outline"
        size="sm"
        disabled={reintentando}
        onClick={() => startTransition(() => router.refresh())}
      >
        {reintentando ? "Cargando…" : "Reintentar"}
      </Button>
    </div>
  )
}
