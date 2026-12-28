"use client"

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { DatePicker } from "@/components/ui/date-picker"
import { ETIQUETAS_PERIODO, PERIODOS_RESUMEN, type PeriodoResumen } from "@/lib/ventas/periodo-resumen"

/** "2026-12-01" → "1/12" (sin pasar por Date: no se corre de día por la zona). */
function fechaCorta(dia: string | undefined): string {
  if (!dia) return ""
  const [, m, d] = dia.split("-")
  return `${Number(d)}/${Number(m)}`
}

export function rangoTexto(desde?: string, hasta?: string): string {
  if (!desde) return ""
  return desde === hasta ? fechaCorta(desde) : `${fechaCorta(desde)} al ${fechaCorta(hasta)}`
}

interface SelectorPeriodoProps {
  valor: PeriodoResumen
  onChange: (p: PeriodoResumen) => void
  /** Nombre accesible del selector. */
  etiqueta: string
}

/** El período de un resumen (Ventas, Costos de garantías). */
export function SelectorPeriodo({ valor, onChange, etiqueta }: SelectorPeriodoProps) {
  return (
    <Select value={valor} onValueChange={(v) => onChange(v as PeriodoResumen)}>
      <SelectTrigger className="h-8 w-[150px] text-xs sm:w-[170px]" aria-label={etiqueta}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {PERIODOS_RESUMEN.map((p) => (
          <SelectItem key={p} value={p}>
            {ETIQUETAS_PERIODO[p]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

interface FechasRangoProps {
  idBase: string
  desde: string
  hasta: string
  onDesde: (d: string) => void
  onHasta: (d: string) => void
}

/** Las dos fechas de un período personalizado. */
export function FechasRango({ idBase, desde, hasta, onDesde, onHasta }: FechasRangoProps) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="w-48">
        <label htmlFor={`${idBase}-desde`} className="mb-1 block text-xs font-medium text-muted-foreground">Desde</label>
        <DatePicker id={`${idBase}-desde`} value={desde} max={hasta || undefined} onChange={(d) => onDesde(d || "")} />
      </div>
      <div className="w-48">
        <label htmlFor={`${idBase}-hasta`} className="mb-1 block text-xs font-medium text-muted-foreground">Hasta</label>
        <DatePicker id={`${idBase}-hasta`} value={hasta} min={desde || undefined} onChange={(d) => onHasta(d || "")} />
      </div>
      {(!desde || !hasta) && (
        <p className="pb-2 text-xs text-muted-foreground">Elegí las dos fechas (hasta un año).</p>
      )}
    </div>
  )
}
