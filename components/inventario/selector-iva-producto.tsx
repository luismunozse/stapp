"use client"

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useCurrency } from "@/contexts/currency-context"
import { getCountryConfig } from "@/lib/countries"
import { ignoreSelectEcho } from "@/lib/radix-select-echo"

const texto = (n: number) => String(n).replace(".", ",")
const NEGOCIO = "negocio"

interface SelectorIvaProductoProps {
  /** Tasa propia (%), o null para "Usa la del negocio". */
  value: number | null
  onChange: (tasa: number | null) => void
  id?: string
}

/**
 * Select de la tasa de IVA de un producto: "Usa la del negocio (21%)" más las tasas que usa el negocio.
 * Quien lo usa decide si mostrarlo (`ivaPorProductoVisible` del contexto de configuración).
 */
export function SelectorIvaProducto({ value, onChange, id }: SelectorIvaProductoProps) {
  const { pais, ivaTasaNegocio, ivaTasasNegocio } = useCurrency()
  const opciones = ivaTasasNegocio ?? getCountryConfig(pais).ivaOptions
  // Una tasa guardada que el negocio ya no usa sigue visible en vez de dejar el select en blanco.
  const tasas = value !== null && !opciones.includes(value) ? [...opciones, value] : opciones
  return (
    <Select
      value={value === null ? NEGOCIO : String(value)}
      onValueChange={ignoreSelectEcho((v) => onChange(v === NEGOCIO ? null : Number(v)))}
    >
      <SelectTrigger id={id}>
        <SelectValue placeholder="Usa la del negocio" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NEGOCIO}>
          {ivaTasaNegocio === null ? "Usa la del negocio" : `Usa la del negocio (${texto(ivaTasaNegocio)}%)`}
        </SelectItem>
        {tasas.map((t) => (
          <SelectItem key={t} value={String(t)}>
            {t === 0 ? "0% (Sin IVA)" : `${texto(t)}%`}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
