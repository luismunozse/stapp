"use client"

import { DollarSign, Percent } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { MoneyInput } from "@/components/ui/money-input"
import { parseMonto } from "@/lib/parse-money"
import { round2 } from "@/lib/ventas/totales"

/**
 * Lo escrito, según sea plata o porcentaje: "15.000" son quince mil pesos, pero "12.500" por
 * ciento es doce y medio. Vacío, inválido o negativo es 0.
 */
export function leerImporteOPorcentaje(texto: string, tipo: string): number {
  const n = tipo === "fijo" ? parseMonto(texto) : Number(texto.trim().replace(",", "."))
  if (n === null || !Number.isFinite(n) || n <= 0) return 0
  return tipo === "fijo" ? round2(n) : n
}

interface ImporteOPorcentajeProps {
  id: string
  texto: string
  onTexto: (texto: string) => void
  tipo: string
  onTipo: (tipo: "fijo" | "porcentaje") => void
  disabled?: boolean
  className?: string
}

/** Campo con el botón que cambia entre monto fijo y porcentaje. El valor se lee con `leerImporteOPorcentaje`. */
export function ImporteOPorcentaje({ id, texto, onTexto, tipo, onTipo, disabled, className }: ImporteOPorcentajeProps) {
  const fijo = tipo === "fijo"
  return (
    <div className="mt-1 flex items-center gap-2">
      {fijo ? (
        <MoneyInput
          id={id}
          value={parseMonto(texto)}
          onValueChange={(_, info) => onTexto(info.texto)}
          disabled={disabled}
          className={className}
        />
      ) : (
        <Input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          value={texto}
          onChange={(e) => onTexto(e.target.value.replace(/[^\d.,]/g, ""))}
          disabled={disabled}
          className={className}
        />
      )}
      <Button
        type="button"
        aria-label={fijo ? "Monto fijo en pesos (tocá para pasar a porcentaje)" : "Porcentaje (tocá para pasar a monto fijo)"}
        variant={fijo ? "default" : "outline"}
        size="icon"
        className="h-10 w-10 shrink-0"
        onClick={() => onTipo(fijo ? "porcentaje" : "fijo")}
        disabled={disabled}
      >
        {fijo ? <DollarSign className="h-4 w-4" /> : <Percent className="h-4 w-4" />}
      </Button>
    </div>
  )
}
