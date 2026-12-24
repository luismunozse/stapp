"use client"

import { useMemo, useState } from "react"
import useSWR from "swr"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useModal } from "@/contexts/modal-context"
import {
  DIAS_CONSUMO_DEFAULT,
  DIAS_CONSUMO_OPCIONES,
  cambiosDeMinimo,
  contarBajoStock,
  type SugerenciaMinimo,
} from "@/lib/inventario/stock-minimo"
import { AroCarga } from "@/components/ui/spinner"

interface StockMinimoDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAplicado: () => void
}

/** Cuántas filas de la vista previa se muestran: con miles de ítems la tabla no se lee. */
const FILAS_VISTA_PREVIA = 100

interface Respuesta {
  dias: number
  umbralGeneral: number
  items: SugerenciaMinimo[]
}

const fetcher = async (url: string): Promise<Respuesta> => {
  const res = await fetch(url, { cache: "no-store" })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error || "No se pudo calcular el stock mínimo sugerido")
  return data
}

/**
 * Sugiere el stock mínimo de cada ítem según lo que se consumió (ventas y
 * repuestos usados en órdenes) y el plazo de reposición del proveedor.
 */
export function StockMinimoDialog({ open, onOpenChange, onAplicado }: StockMinimoDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        {open && <Contenido onCerrar={() => onOpenChange(false)} onAplicado={onAplicado} />}
      </DialogContent>
    </Dialog>
  )
}

function Contenido({ onCerrar, onAplicado }: { onCerrar: () => void; onAplicado: () => void }) {
  const { showError, showSuccess } = useModal()
  const [dias, setDias] = useState<number>(DIAS_CONSUMO_DEFAULT)
  const [incluirSinConsumo, setIncluirSinConsumo] = useState(true)
  const [reemplazarPropios, setReemplazarPropios] = useState(false)
  const [aplicando, setAplicando] = useState(false)
  const { data, error, isLoading } = useSWR(`/api/inventario/stock-minimo?dias=${dias}`, fetcher, {
    revalidateOnFocus: false,
    keepPreviousData: true,
  })

  const items = useMemo(() => data?.items ?? [], [data])
  const umbral = data?.umbralGeneral ?? 5
  const opciones = { incluirSinConsumo, reemplazarPropios }
  const cambios = useMemo(
    () => cambiosDeMinimo(items, { incluirSinConsumo, reemplazarPropios }),
    [items, incluirSinConsumo, reemplazarPropios]
  )
  const bajoAhora = contarBajoStock(items, umbral)
  const bajoDespues = contarBajoStock(items, umbral, cambios)
  const conConsumo = items.filter((i) => i.consumo > 0).length
  const nuevos = new Map(cambios.map((c) => [c.id, c.stockMinimo]))
  // Vista previa: primero lo que más se usa, que es donde el mínimo importa.
  const vistaPrevia = items
    .filter((i) => nuevos.has(i.id))
    .sort((a, b) => b.consumo - a.consumo || a.nombre.localeCompare(b.nombre, "es"))
    .slice(0, FILAS_VISTA_PREVIA)

  const aplicar = async () => {
    setAplicando(true)
    try {
      const res = await fetch("/api/inventario/stock-minimo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dias, ...opciones }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error || "No se pudo aplicar el stock mínimo")
      await showSuccess(`Stock mínimo actualizado en ${json.actualizados} ${json.actualizados === 1 ? "ítem" : "ítems"}`)
      onAplicado()
      onCerrar()
    } catch (e) {
      showError(e instanceof Error ? e.message : "No se pudo aplicar el stock mínimo")
      setAplicando(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Stock mínimo sugerido</DialogTitle>
        <DialogDescription>
          Calculamos el mínimo de cada ítem con lo que se consumió (ventas y repuestos usados en órdenes) y el plazo
          de entrega del proveedor (7 días si no tiene uno cargado). Hoy los ítems sin mínimo propio usan el general
          de {umbral}.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div className="flex items-center gap-2">
            <Label htmlFor="dias-consumo" className="text-sm">Consumo de los últimos</Label>
            <Select value={String(dias)} onValueChange={(v) => setDias(Number(v))}>
              <SelectTrigger id="dias-consumo" className="h-8 w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DIAS_CONSUMO_OPCIONES.map((d) => (
                  <SelectItem key={d} value={String(d)}>{d} días</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={incluirSinConsumo} onChange={(e) => setIncluirSinConsumo(e.target.checked)} />
            Sin consumo: mínimo 0 (avisa solo al agotarse)
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={reemplazarPropios} onChange={(e) => setReemplazarPropios(e.target.checked)} />
            Reemplazar los mínimos que ya cargué
          </label>
        </div>

        {error ? (
          <p role="alert" className="text-sm text-destructive-text">{error.message}</p>
        ) : isLoading && !data ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <AroCarga className="h-4 w-4" /> Calculando…
          </div>
        ) : (
          <>
            <div className="rounded-lg bg-muted/50 p-3 text-sm">
              <p>
                <span className="font-medium">{conConsumo}</span> de {items.length} ítems tuvieron consumo en {dias} días.
                Se cambia el mínimo de <span className="font-medium">{cambios.length}</span>.
              </p>
              <p className="mt-1">
                &ldquo;Bajo stock&rdquo; pasa de <span className="font-medium">{bajoAhora}</span> a{" "}
                <span className="font-medium">{bajoDespues}</span> ítems.
              </p>
            </div>
            {vistaPrevia.length > 0 && (
              <div className="max-h-[40vh] overflow-y-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
                    <tr className="border-b">
                      <th className="px-3 py-2 text-left font-medium">Ítem</th>
                      <th className="px-2 py-2 text-right font-medium">Stock</th>
                      <th className="px-2 py-2 text-right font-medium">Consumo</th>
                      <th className="px-2 py-2 text-right font-medium">Mínimo</th>
                      <th className="px-3 py-2 text-right font-medium">Sugerido</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vistaPrevia.map((it) => (
                      <tr key={it.id} className="border-b last:border-0">
                        <td className="px-3 py-1.5">
                          <div className="truncate max-w-[16rem]">{it.nombre}</div>
                          {it.codigo && <div className="text-xs text-muted-foreground">{it.codigo}</div>}
                        </td>
                        <td className="px-2 py-1.5 text-right">{it.stock}</td>
                        <td className="px-2 py-1.5 text-right">{it.consumo}</td>
                        <td className="px-2 py-1.5 text-right text-muted-foreground">
                          {it.stockMinimo ?? `${umbral} (general)`}
                        </td>
                        <td className="px-3 py-1.5 text-right font-medium">{nuevos.get(it.id)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {cambios.length > vistaPrevia.length && (
                  <p className="px-3 py-2 text-xs text-muted-foreground">
                    Y {cambios.length - vistaPrevia.length} ítems más.
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onCerrar} disabled={aplicando}>Cancelar</Button>
        <Button onClick={aplicar} disabled={aplicando || cambios.length === 0 || !data}>
          {aplicando && <AroCarga className="mr-2 h-4 w-4" />}
          {cambios.length === 0 ? "Nada para cambiar" : `Aplicar a ${cambios.length} ${cambios.length === 1 ? "ítem" : "ítems"}`}
        </Button>
      </DialogFooter>
    </>
  )
}
