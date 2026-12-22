"use client"

import { useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useModal } from "@/contexts/modal-context"
import type { GrupoCategoria } from "@/lib/inventario/calidad-datos"
import { AroCarga } from "@/components/ui/spinner"

interface UnificarCategoriasDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Solo los grupos con más de una escritura. */
  grupos: GrupoCategoria[]
  onUnificado: () => void
}

/** Junta las escrituras de una misma categoría ("Pantalla", "Pantallas") en una sola. */
export function UnificarCategoriasDialog({ open, onOpenChange, grupos, onUnificado }: UnificarCategoriasDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Unificar categorías</DialogTitle>
          <DialogDescription>
            Estas categorías están escritas de más de una forma, así que el filtro y los reportes las cuentan por
            separado. Elegí cómo querés que se llamen y todos sus ítems pasan a esa categoría, archivados incluidos.
          </DialogDescription>
        </DialogHeader>
        {grupos.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">No quedan categorías repetidas.</p>
        ) : (
          <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
            {grupos.map((grupo) => (
              <FilaGrupo key={grupo.clave} grupo={grupo} onUnificado={onUnificado} />
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function FilaGrupo({ grupo, onUnificado }: { grupo: GrupoCategoria; onUnificado: () => void }) {
  const { showError } = useModal()
  const [destino, setDestino] = useState(grupo.etiqueta)
  const [guardando, setGuardando] = useState(false)
  const listId = `unificar-${grupo.clave.replace(/\W+/g, "-")}`

  const unificar = async () => {
    const nombre = destino.trim()
    if (!nombre) {
      showError("Escribí el nombre de la categoría")
      return
    }
    setGuardando(true)
    try {
      const res = await fetch("/api/inventario/categorias/unificar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ variantes: grupo.variantes.map((v) => v.nombre), destino: nombre }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(data?.error || "No se pudieron unificar las categorías")
      }
      onUnificado()
    } catch (e) {
      showError(e instanceof Error ? e.message : "No se pudieron unificar las categorías")
      setGuardando(false)
    }
  }

  return (
    <div className="rounded-lg border p-3">
      <ul className="mb-2 flex flex-wrap gap-1.5 text-xs">
        {grupo.variantes.map((v) => (
          <li key={v.nombre} className="rounded bg-muted px-2 py-0.5">
            <span className="font-medium">&ldquo;{v.nombre}&rdquo;</span>{" "}
            <span className="text-muted-foreground">
              {v.cantidad} {v.cantidad === 1 ? "ítem" : "ítems"}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2">
        <Input
          aria-label={`Nombre final para ${grupo.etiqueta}`}
          value={destino}
          onChange={(e) => setDestino(e.target.value)}
          list={listId}
          className="h-8"
          disabled={guardando}
        />
        <datalist id={listId}>
          {grupo.variantes.map((v) => (
            <option key={v.nombre} value={v.nombre.trim()} />
          ))}
        </datalist>
        <Button size="sm" onClick={unificar} disabled={guardando} className="shrink-0">
          {guardando && <AroCarga className="mr-1 h-3.5 w-3.5" />}
          Unificar {grupo.total} {grupo.total === 1 ? "ítem" : "ítems"}
        </Button>
      </div>
    </div>
  )
}
