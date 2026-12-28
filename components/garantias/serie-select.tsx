"use client"

import { Label } from "@/components/ui/label"
import type { SerieOpcion } from "@/lib/garantias/resolucion"

interface Props {
  id: string
  label: string
  series: readonly SerieOpcion[]
  valor: string
  onChange: (id: string) => void
  disabled?: boolean
}

/** Elegir un número de serie: la unidad que falló o la que se entrega en un cambio (445). */
export function SerieSelect({ id, label, series, valor, onChange, disabled }: Props) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        value={valor}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        required
        className="flex min-h-11 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
      >
        <option value="">Elegí un número de serie</option>
        {series.map((s) => (
          <option key={s.id} value={s.id}>
            {s.numero}
          </option>
        ))}
      </select>
    </div>
  )
}
