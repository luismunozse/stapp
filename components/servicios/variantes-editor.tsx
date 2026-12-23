"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ClipboardPaste, Plus, Trash2 } from "lucide-react"
import { combinarVariantes, parsearListaVariantes } from "@/lib/servicios/variantes"
import { parseMonto } from "@/lib/parse-money"
import { useCurrency } from "@/contexts/currency-context"
import { ejemplosTextos } from "@/lib/rubros/ejemplos-textos"

/** Fila del editor: el precio queda como texto mientras se escribe. */
export interface VarianteDraft {
  nombre: string
  precio: string
}

interface VariantesEditorProps {
  value: VarianteDraft[]
  onChange: (value: VarianteDraft[]) => void
  /** Moneda del servicio, solo para la etiqueta (null = local). */
  moneda: string | null
}

/**
 * Precios por modelo de un servicio (migración 448). Se cargan de a una o
 * pegando una lista copiada de una planilla ("iPhone 12  85000" por línea).
 */
export function VariantesEditor({ value, onChange, moneda }: VariantesEditorProps) {
  const { rubro } = useCurrency()
  const ejemplos = ejemplosTextos(rubro)
  const [pegando, setPegando] = useState(false)
  const [textoPegado, setTextoPegado] = useState("")
  const [avisoPegado, setAvisoPegado] = useState<string | null>(null)

  const actualizar = (i: number, cambio: Partial<VarianteDraft>) =>
    onChange(value.map((v, j) => (j === i ? { ...v, ...cambio } : v)))

  const agregarPegadas = () => {
    const { variantes, lineasConError } = parsearListaVariantes(textoPegado)
    if (variantes.length === 0) {
      setAvisoPegado("No se encontró ninguna línea con nombre y precio. Usá una por línea, con el precio al final.")
      return
    }
    // Las filas a medio escribir (sin precio válido) se conservan tal cual.
    const completas = value
      .map((v) => ({ nombre: v.nombre.trim(), precio: parseMonto(v.precio) }))
      .filter((v): v is { nombre: string; precio: number } => !!v.nombre && v.precio !== null)
    const incompletas = value.filter((v) => !v.nombre.trim() || parseMonto(v.precio) === null)
    const combinadas = combinarVariantes(completas, variantes)
    onChange([
      ...combinadas.map((v) => ({ nombre: v.nombre, precio: String(v.precio) })),
      ...incompletas.filter((v) => v.nombre.trim() || v.precio.trim()),
    ])
    setTextoPegado("")
    if (lineasConError.length > 0) {
      setAvisoPegado(
        `Se cargaron ${variantes.length}. No se pudieron leer las líneas ${lineasConError.join(", ")}: revisalas y cargalas a mano.`
      )
    } else {
      setAvisoPegado(null)
      setPegando(false)
    }
  }

  return (
    <div className="space-y-2 rounded-md border p-3">
      <div>
        <Label className="text-sm">Precios por modelo</Label>
        <p className="text-xs text-muted-foreground">
          Opcional. Si el precio cambia según el equipo (por ejemplo, {ejemplos.trabajoPorModelo}), cargá
          una variante por modelo. Al agregarlo a una orden vas a elegir la variante, y si coincide con el equipo de
          la orden se elige sola.
        </p>
      </div>

      {value.length > 0 && (
        <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
          <div className="grid grid-cols-[1fr_8rem_2rem] gap-2 text-xs text-muted-foreground">
            <span>Modelo o variante</span>
            <span>Precio{moneda ? ` (${moneda})` : ""}</span>
            <span />
          </div>
          {value.map((v, i) => (
            <div key={i} className="grid grid-cols-[1fr_8rem_2rem] gap-2 items-center">
              <Input
                aria-label={`Nombre de la variante ${i + 1}`}
                placeholder={ejemplos.modelos[1]}
                value={v.nombre}
                maxLength={80}
                onChange={(e) => actualizar(i, { nombre: e.target.value })}
              />
              <Input
                aria-label={`Precio de la variante ${i + 1}`}
                inputMode="decimal"
                placeholder="0"
                value={v.precio}
                onChange={(e) => actualizar(i, { precio: e.target.value })}
              />
              <IconButton
                label="Quitar variante"
                variant="ghost"
                className="h-8 w-8"
                onClick={() => onChange(value.filter((_, j) => j !== i))}
              >
                <Trash2 className="h-4 w-4 text-destructive-text" />
              </IconButton>
            </div>
          ))}
        </div>
      )}

      {pegando && (
        <div className="space-y-2">
          <Textarea
            rows={5}
            placeholder={ejemplos.modelos.map((m, i) => `${m}\t${[65000, 85000, 70000][i]}`).join("\n")}
            value={textoPegado}
            onChange={(e) => setTextoPegado(e.target.value)}
            aria-label="Lista de variantes"
          />
          <p className="text-xs text-muted-foreground">
            Una por línea, con el precio al final. Podés copiar dos columnas de una planilla. Si un modelo ya está, se
            actualiza su precio.
          </p>
          {avisoPegado && <p className="text-xs text-destructive-text">{avisoPegado}</p>}
          <div className="flex gap-2">
            <Button type="button" size="sm" onClick={agregarPegadas} disabled={!textoPegado.trim()}>
              Agregar a la lista
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setPegando(false)
                setTextoPegado("")
                setAvisoPegado(null)
              }}
            >
              Cancelar
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onChange([...value, { nombre: "", precio: "" }])}
        >
          <Plus className="h-4 w-4 mr-1" />
          Agregar variante
        </Button>
        {!pegando && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setPegando(true)}>
            <ClipboardPaste className="h-4 w-4 mr-1" />
            Pegar una lista
          </Button>
        )}
      </div>
    </div>
  )
}
