"use client"

import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ALCANCE_GARANTIA_LABELS } from "@/lib/garantias/condiciones"
import {
  ALCANCES_CUBIERTOS,
  esAlcanceCubierto,
  type AlcanceCubierto,
  type ExclusionGarantia,
} from "@/lib/garantias/cobertura"
import { ExclusionesCheckboxes } from "./exclusiones-checkboxes"

const SIN_ESPECIFICAR = "SIN_ESPECIFICAR"

interface Props {
  idBase: string
  alcance: AlcanceCubierto | null
  exclusiones: readonly ExclusionGarantia[]
  onAlcance: (v: AlcanceCubierto | null) => void
  onExclusiones: (v: ExclusionGarantia[]) => void
  disabled?: boolean
}

/** "Qué cubre" y "No cubre" de una garantía de reparación (migración 444). */
export function CoberturaCampos({ idBase, alcance, exclusiones, onAlcance, onExclusiones, disabled }: Props) {
  return (
    <div className="space-y-3">
      <div>
        <Label htmlFor={`${idBase}-alcance`}>Qué cubre</Label>
        <Select
          value={alcance ?? SIN_ESPECIFICAR}
          onValueChange={(v) => onAlcance(esAlcanceCubierto(v) ? v : null)}
          disabled={disabled}
        >
          <SelectTrigger id={`${idBase}-alcance`} className="mt-1 w-full sm:w-64">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={SIN_ESPECIFICAR}>Sin especificar</SelectItem>
            {ALCANCES_CUBIERTOS.map((a) => (
              <SelectItem key={a} value={a}>
                {ALCANCE_GARANTIA_LABELS[a]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div>
        <p className="text-sm font-medium">No cubre</p>
        <div className="mt-1">
          <ExclusionesCheckboxes idBase={`${idBase}-exclusion`} valor={exclusiones} onChange={onExclusiones} disabled={disabled} />
        </div>
      </div>
    </div>
  )
}
