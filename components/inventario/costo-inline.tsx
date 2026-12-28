"use client"

import { useState } from "react"
import { Check, Pencil } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { PrecioEnMoneda } from "@/components/moneda/precio-en-moneda"
import { useModal } from "@/contexts/modal-context"
import { parseMonto } from "@/lib/parse-money"
import { AroCarga } from "@/components/ui/spinner"

interface CostoInlineProps {
  itemId: string
  costo: number
  moneda: "USD" | "EUR" | null
  onGuardado: () => void
}

/**
 * Costo editable en la misma fila, para la revisión de costos: corregir 200
 * costos de a uno en el formulario completo no lo hace nadie.
 */
export function CostoInline({ itemId, costo, moneda, onGuardado }: CostoInlineProps) {
  const { showError } = useModal()
  const [editando, setEditando] = useState(false)
  const [valor, setValor] = useState("")
  const [guardando, setGuardando] = useState(false)

  const abrir = () => {
    setValor(costo > 0 ? String(costo) : "")
    setEditando(true)
  }

  const guardar = async () => {
    const numero = parseMonto(valor)
    if (numero === null || numero < 0) {
      showError("Ingresá un costo válido")
      return
    }
    if (numero === costo) {
      setEditando(false)
      return
    }
    setGuardando(true)
    try {
      const res = await fetch(`/api/inventario/${itemId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ precioCompra: numero }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(data?.error || "No se pudo guardar el costo")
      }
      setEditando(false)
      onGuardado()
    } catch (e) {
      showError(e instanceof Error ? e.message : "No se pudo guardar el costo")
    } finally {
      setGuardando(false)
    }
  }

  if (!editando) {
    return (
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); abrir() }}
        className="inline-flex items-center gap-1 rounded px-1 text-warning-text hover:bg-warning/10"
        title="Corregir el costo"
        aria-label="Corregir el costo"
      >
        <PrecioEnMoneda monto={costo} moneda={moneda} />
        <Pencil className="h-3 w-3" />
      </button>
    )
  }

  return (
    // El clic no es una acción: frena el de la fila, que abre el producto.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events
    <form
      className="flex items-center justify-end gap-1"
      onClick={(e) => e.stopPropagation()}
      onSubmit={(e) => { e.preventDefault(); guardar() }}
    >
      <Input
        autoFocus
        inputMode="decimal"
        aria-label="Costo"
        value={valor}
        onChange={(e) => setValor(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") setEditando(false) }}
        className="h-7 w-24 text-right text-sm"
        disabled={guardando}
      />
      <Button type="submit" size="icon" variant="ghost" className="h-7 w-7" disabled={guardando} aria-label="Guardar costo">
        {guardando ? <AroCarga className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
      </Button>
    </form>
  )
}
