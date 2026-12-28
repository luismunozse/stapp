"use client"

import { Label } from "@/components/ui/label"
import { AroCarga } from "@/components/ui/spinner"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"

interface TipoDispositivoPickerProps {
  tipos: Array<{ codigo: string; nombre: string }>
  value: string
  onChange: (codigo: string) => void
  loading: boolean
  error?: string
  label?: string
}

export function TipoDispositivoPicker({
  tipos,
  value,
  onChange,
  loading,
  error,
  label,
}: TipoDispositivoPickerProps) {
  const te = useTextosEquipo()
  return (
    <div>
      <Label>{label ?? `Tipo de ${te.equipo} *`}</Label>
      {loading ? (
        <div className="flex items-center justify-center py-4">
          <AroCarga className="h-5 w-5 text-muted-foreground" />
        </div>
      ) : (
        <div className={`grid gap-2 mt-2 ${
          tipos.length <= 5
            ? "grid-cols-2 min-[400px]:grid-cols-3 sm:grid-cols-5"
            : tipos.length <= 8
            ? "grid-cols-2 min-[400px]:grid-cols-3 sm:grid-cols-4"
            : "grid-cols-2 min-[400px]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-5"
        }`}>
          {tipos.map((tipo) => (
            <button
              key={tipo.codigo}
              type="button"
              aria-pressed={value === tipo.codigo}
              onClick={() => onChange(tipo.codigo)}
              className={`flex flex-col items-center justify-center px-2 py-3 border rounded-lg transition-all ${
                value === tipo.codigo
                  ? "bg-primary text-primary-foreground border-primary shadow-md scale-105"
                  : "hover:bg-muted hover:border-primary/50"
              }`}
            >
              <span className="text-xs font-medium leading-tight w-full text-center break-words">{tipo.nombre}</span>
            </button>
          ))}
        </div>
      )}
      {error && (
        <p className="text-sm text-destructive-text mt-1">
          {error}
        </p>
      )}
    </div>
  )
}
