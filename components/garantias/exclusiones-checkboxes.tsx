"use client"

import { EXCLUSIONES_GARANTIA, EXCLUSION_LABELS, type ExclusionGarantia } from "@/lib/garantias/cobertura"

interface Props {
  /** Prefijo de los ids de los casilleros (tiene que ser único en la pantalla). */
  idBase: string
  valor: readonly ExclusionGarantia[]
  onChange: (valor: ExclusionGarantia[]) => void
  disabled?: boolean
}

/** Casilleros "No cubre" de una garantía, en el orden del catálogo (migración 444). */
export function ExclusionesCheckboxes({ idBase, valor, onChange, disabled }: Props) {
  const alternar = (e: ExclusionGarantia, marcado: boolean) =>
    onChange(EXCLUSIONES_GARANTIA.filter((x) => (x === e ? marcado : valor.includes(x))))

  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {EXCLUSIONES_GARANTIA.map((e) => (
        <label key={e} htmlFor={`${idBase}-${e}`} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm sm:min-h-0">
          <input
            id={`${idBase}-${e}`}
            type="checkbox"
            className="rounded"
            checked={valor.includes(e)}
            onChange={(ev) => alternar(e, ev.target.checked)}
            disabled={disabled}
          />
          {EXCLUSION_LABELS[e]}
        </label>
      ))}
    </div>
  )
}
