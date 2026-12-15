"use client"

import { CAUSAS_RECLAMO, CAUSA_RECLAMO_INFO, type CausaReclamo } from "@/lib/garantias/cobertura"
import { cn } from "@/lib/utils"

interface Props {
  /** Prefijo de los ids (único en la pantalla). */
  idBase: string
  valor: CausaReclamo | null
  onChange: (v: CausaReclamo) => void
  disabled?: boolean
  /** Título del grupo; por defecto "¿Por qué vuelve?". */
  titulo?: string
}

/** Causa de un reclamo de garantía (migración 444), con la ayuda de cada opción. */
export function CausaReclamoSelector({ idBase, valor, onChange, disabled, titulo = "¿Por qué vuelve?" }: Props) {
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="text-sm font-medium">{titulo}</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {CAUSAS_RECLAMO.map((c) => {
          const id = `${idBase}-${c}`
          const elegida = valor === c
          return (
            <label
              key={c}
              htmlFor={id}
              className={cn(
                "flex min-h-11 cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm",
                elegida ? "border-primary bg-primary/5" : "border-border"
              )}
            >
              <input
                id={id}
                type="radio"
                name={idBase}
                value={c}
                checked={elegida}
                onChange={() => onChange(c)}
                className="mt-0.5"
              />
              <span>
                <span className="block font-medium">{CAUSA_RECLAMO_INFO[c].label}</span>
                <span className="block text-xs text-muted-foreground">{CAUSA_RECLAMO_INFO[c].ayuda}</span>
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
