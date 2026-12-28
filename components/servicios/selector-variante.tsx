"use client"

import { useState } from "react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { PrecioEnMoneda } from "@/components/moneda/precio-en-moneda"
import { coincideBusqueda, type VarianteServicio } from "@/lib/servicios/variantes"

interface SelectorVarianteProps {
  variantes: VarianteServicio[]
  /** Nombre de la variante elegida; null = precio general del servicio. */
  value: string | null
  onChange: (variante: VarianteServicio | null) => void
  moneda: "USD" | "EUR" | null
  /** true si la variante elegida salió del equipo de la orden. */
  autoelegida?: boolean
}

const MAX_RESULTADOS = 8

/**
 * Elige la variante de precio de un servicio (448) buscando por nombre: un
 * servicio puede tener decenas de modelos, así que no alcanza con un select.
 */
export function SelectorVariante({ variantes, value, onChange, moneda, autoelegida }: SelectorVarianteProps) {
  const [busqueda, setBusqueda] = useState("")
  const [abierto, setAbierto] = useState(value === null)

  const encontradas = variantes.filter((v) => coincideBusqueda(v.nombre, busqueda))

  if (!abierto && value !== null) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
        <div className="min-w-0">
          <span className="font-medium">{value}</span>
          {autoelegida && <span className="ml-2 text-xs text-muted-foreground">según el equipo de la orden</span>}
        </div>
        <Button type="button" size="sm" variant="ghost" onClick={() => setAbierto(true)}>
          Cambiar
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-1">
      <Input
        placeholder={`Buscar entre ${variantes.length} ${variantes.length === 1 ? "modelo" : "modelos"}...`}
        value={busqueda}
        onChange={(e) => setBusqueda(e.target.value)}
        // Adentro de un formulario, Enter lo enviaría sin haber elegido nada.
        onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault() }}
        aria-label="Buscar variante"
        // Al tocar "Cambiar" se escribe directo, sin otro clic en el buscador.
        autoFocus={value !== null}
      />
      <div className="max-h-48 overflow-y-auto rounded-md border divide-y">
        <button
          type="button"
          className="w-full text-left px-3 py-1.5 text-sm hover:bg-accent text-muted-foreground"
          onClick={() => {
            onChange(null)
            setBusqueda("")
          }}
        >
          Sin modelo (precio general)
        </button>
        {encontradas.slice(0, MAX_RESULTADOS).map((v) => (
          <button
            key={v.nombre}
            type="button"
            className={`w-full text-left px-3 py-1.5 text-sm hover:bg-accent flex justify-between gap-2 ${v.nombre === value ? "bg-accent" : ""}`}
            onClick={() => {
              onChange(v)
              setBusqueda("")
              setAbierto(false)
            }}
          >
            <span className="truncate">{v.nombre}</span>
            <span className="text-muted-foreground whitespace-nowrap">
              <PrecioEnMoneda monto={v.precio} moneda={moneda} />
            </span>
          </button>
        ))}
        {encontradas.length > MAX_RESULTADOS && (
          <p className="px-3 py-1.5 text-xs text-muted-foreground">
            Y {encontradas.length - MAX_RESULTADOS} más: escribí para filtrar.
          </p>
        )}
        {encontradas.length === 0 && (
          <p className="px-3 py-1.5 text-xs text-muted-foreground">Ningún modelo coincide.</p>
        )}
      </div>
    </div>
  )
}
