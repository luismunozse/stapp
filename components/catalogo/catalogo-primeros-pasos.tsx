"use client"

import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { CheckCircle2, Circle, ChevronRight } from "lucide-react"

export interface PasoCatalogo {
  id: string
  titulo: string
  ayuda: string
  hecho: boolean
  accion: string
  onAccion: () => void
}

interface CatalogoPrimerosPasosProps {
  pasos: PasoCatalogo[]
}

/** Guía corta para dejar el catálogo listo. Desaparece cuando está todo hecho. */
export function CatalogoPrimerosPasos({ pasos }: CatalogoPrimerosPasosProps) {
  const hechos = pasos.filter((p) => p.hecho).length
  if (pasos.length === 0 || hechos === pasos.length) return null

  const siguiente = pasos.find((p) => !p.hecho)

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <p className="font-medium">Dejá tu catálogo listo para vender</p>
          <span className="shrink-0 text-sm text-muted-foreground">
            {hechos} de {pasos.length}
          </span>
        </div>
        <div
          className="h-1.5 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={pasos.length}
          aria-valuenow={hechos}
          aria-label="Pasos completados"
        >
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${(hechos / pasos.length) * 100}%` }} />
        </div>
        <ul className="divide-y">
          {pasos.map((paso) => {
            const esSiguiente = paso.id === siguiente?.id
            return (
              <li key={paso.id} className="flex items-center gap-3 py-2">
                {paso.hecho ? (
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-success-text" aria-label="Hecho" />
                ) : (
                  <Circle className="h-5 w-5 shrink-0 text-muted-foreground/50" aria-label="Pendiente" />
                )}
                <div className="min-w-0 flex-1">
                  <p className={`text-sm ${paso.hecho ? "text-muted-foreground line-through" : "font-medium"}`}>
                    {paso.titulo}
                  </p>
                  {esSiguiente && <p className="text-xs text-muted-foreground">{paso.ayuda}</p>}
                </div>
                {!paso.hecho && (
                  <Button
                    size="sm"
                    variant={esSiguiente ? "default" : "ghost"}
                    onClick={paso.onAccion}
                    className="shrink-0 gap-1"
                  >
                    {paso.accion}
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}
