"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Archive, Tag, Percent, X, Printer, Truck, Trash2, Layers, Gauge } from "lucide-react"
import { useModal } from "@/contexts/modal-context"
import { ExportButton } from "@/components/export/export-button"

interface ProveedorLite {
  id: string
  nombre: string
  activo?: boolean
}

interface InventarioBulkBarProps {
  selectedCount: number
  selectedIds: string[]
  categoriasDisponibles: string[]
  proveedores?: ProveedorLite[]
  onClear: () => void
  onSuccess: () => void
  onGenerateLabels?: () => void
  /** Opens the dialog that groups the selected products as variants. Offered with 2 or more selected. */
  onAgrupar?: () => void
  /** Currency of each selected item (null = local). Lets the price-adjust confirmation flag a mixed selection. */
  selectedMonedas?: Array<string | null>
  /** Code of the organization's local currency, for naming the local items in that confirmation. */
  monedaLocal?: string
  /** Umbral general de bajo stock de la organización, para el texto de "usar el general". */
  umbralGeneral?: number
}

/** "3 en ARS y 2 en USD" when the selection mixes currencies; null when it has one currency or none. */
function resumenMonedas(monedas: Array<string | null>, monedaLocal: string): string | null {
  const cuenta = new Map<string, number>()
  for (const m of monedas) cuenta.set(m ?? monedaLocal, (cuenta.get(m ?? monedaLocal) ?? 0) + 1)
  if (cuenta.size < 2) return null
  return Array.from(cuenta, ([codigo, n]) => `${n} en ${codigo}`).join(" y ")
}

export function InventarioBulkBar({
  selectedCount,
  selectedIds,
  categoriasDisponibles,
  proveedores = [],
  onClear,
  onSuccess,
  onGenerateLabels,
  onAgrupar,
  selectedMonedas,
  monedaLocal = "moneda local",
  umbralGeneral,
}: InventarioBulkBarProps) {
  const { confirm, showError, showSuccess } = useModal()
  const [pending, setPending] = useState(false)
  const [categoria, setCategoria] = useState("")
  const [percent, setPercent] = useState("")
  const [target, setTarget] = useState<"precioVenta" | "precioCompra">("precioVenta")
  const [proveedorSel, setProveedorSel] = useState<string>("")
  const [minimo, setMinimo] = useState("")

  const runBulk = async (
    action: "archive" | "set_category" | "price_adjust" | "set_proveedor" | "set_stock_minimo",
    payload?: Record<string, unknown>
  ) => {
    setPending(true)
    try {
      const res = await fetch("/api/inventario/bulk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds, action, payload }),
      })
      const json = await res.json()
      if (!res.ok) {
        await showError(json.error || "Error al ejecutar la acción")
        return
      }
      await showSuccess(`${json.updated} item${json.updated === 1 ? "" : "s"} actualizados`)
      onClear()
      onSuccess()
    } catch {
      await showError("Error de red al ejecutar la acción")
    } finally {
      setPending(false)
    }
  }

  const handleDelete = async () => {
    const ok = await confirm({
      title: "Eliminar items",
      description: `¿Eliminar permanentemente ${selectedCount} item${selectedCount === 1 ? "" : "s"}? Los que estén en uso en órdenes, compras o devoluciones no se eliminarán.`,
      confirmText: "Eliminar",
      cancelText: "Cancelar",
      variant: "danger",
    })
    if (!ok) return
    setPending(true)
    try {
      const res = await fetch("/api/inventario/bulk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds, action: "delete" }),
      })
      const json = await res.json()
      if (!res.ok) {
        await showError(json.error || "Error al eliminar")
        return
      }
      const deleted: number = json.updated ?? 0
      const blocked: Array<{ id: string; codigo: string | null; nombre: string | null }> = json.blocked ?? []

      if (blocked.length === 0) {
        await showSuccess(`${deleted} item${deleted === 1 ? "" : "s"} eliminados`)
        onClear()
        onSuccess()
        return
      }

      // Refrescar lista (los safeIds ya fueron eliminados) antes de pedir archivar.
      onSuccess()

      const preview = blocked
        .slice(0, 3)
        .map((b) => `${b.codigo ?? "—"} ${b.nombre ?? ""}`.trim())
        .join(", ")
      const more = blocked.length > 3 ? ` y ${blocked.length - 3} más` : ""
      const headTitle = deleted > 0
        ? `${deleted} eliminado${deleted === 1 ? "" : "s"}, ${blocked.length} en uso`
        : `${blocked.length} item${blocked.length === 1 ? "" : "s"} en uso`
      const wantArchive = await confirm({
        title: headTitle,
        description: `${blocked.length === 1 ? "Este item no se puede eliminar" : "Estos items no se pueden eliminar"} porque ${blocked.length === 1 ? "está" : "están"} en uso (${preview}${more}). ¿Archivar${blocked.length === 1 ? "lo" : "los"} en su lugar?`,
        confirmText: "Archivar",
        cancelText: "Mantener",
        variant: "info",
      })
      if (!wantArchive) {
        onClear()
        return
      }
      const blockedIds = blocked.map((b) => b.id)
      const arcRes = await fetch("/api/inventario/bulk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: blockedIds, action: "archive" }),
      })
      const arcJson = await arcRes.json()
      if (!arcRes.ok) {
        await showError(arcJson.error || "Error al archivar")
        return
      }
      await showSuccess(`${arcJson.updated} item${arcJson.updated === 1 ? "" : "s"} archivados`)
      onClear()
      onSuccess()
    } catch {
      await showError("Error de red al eliminar")
    } finally {
      setPending(false)
    }
  }

  const handleArchive = async () => {
    const ok = await confirm({
      title: "Archivar items",
      description: `¿Archivar ${selectedCount} item${selectedCount === 1 ? "" : "s"}? No aparecerán en búsquedas ni ventas, pero se conservan los movimientos.`,
      confirmText: "Archivar",
      cancelText: "Cancelar",
      variant: "danger",
    })
    if (!ok) return
    await runBulk("archive")
  }

  const handleSetCategory = async () => {
    if (!categoria) {
      await showError("Seleccioná una categoría")
      return
    }
    await runBulk("set_category", { categoria })
    setCategoria("")
  }

  const handleSetProveedor = async () => {
    if (!proveedorSel) {
      await showError("Seleccioná un proveedor o 'Sin proveedor'")
      return
    }
    const proveedorId = proveedorSel === "none" ? null : proveedorSel
    const nombre = proveedorId
      ? proveedores.find((p) => p.id === proveedorId)?.nombre || "el proveedor"
      : "Sin proveedor"
    const ok = await confirm({
      title: "Cambiar proveedor",
      description: `¿Asignar "${nombre}" a ${selectedCount} item${selectedCount === 1 ? "" : "s"}?`,
      confirmText: "Aplicar",
      cancelText: "Cancelar",
      variant: "info",
    })
    if (!ok) return
    await runBulk("set_proveedor", { proveedorId })
    setProveedorSel("")
  }

  /** null = volver al umbral general de la organización. */
  const handleSetMinimo = async (valor: number | null) => {
    if (valor !== null && (!Number.isInteger(valor) || valor < 0)) {
      await showError("Ingresá un número entero, 0 o más")
      return
    }
    await runBulk("set_stock_minimo", { stockMinimo: valor })
    setMinimo("")
  }

  const handlePriceAdjust = async () => {
    const num = parseFloat(percent)
    if (isNaN(num) || num === 0) {
      await showError("Ingresá un porcentaje distinto de cero")
      return
    }
    const mezcla = selectedMonedas ? resumenMonedas(selectedMonedas, monedaLocal) : null
    const ok = await confirm({
      title: "Ajustar precio",
      description: `${num > 0 ? "Aumentar" : "Reducir"} el ${target === "precioVenta" ? "precio de venta" : "costo"} de ${selectedCount} item${selectedCount === 1 ? "" : "s"} en ${Math.abs(num)}%?${mezcla ? ` ${mezcla}: el porcentaje se aplica en la moneda de cada uno.` : ""}`,
      confirmText: "Aplicar",
      cancelText: "Cancelar",
      variant: "info",
    })
    if (!ok) return
    await runBulk("price_adjust", { percent: num, target })
    setPercent("")
  }

  return (
    // Below `lg` the fixed mobile header (h-14 + safe-area) covers the top; from `lg` the floating top-right
    // bar (top-3, ~2.75rem tall, z-40) does. Stick under whichever applies. z-10 keeps popovers/dialogs above.
    // The background is opaque so the rows scrolling underneath don't show through the bar.
    <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top,0px))] lg:top-16 z-10 flex items-center gap-2 rounded-lg border bg-card px-4 py-2 shadow-sm">
      <span className="text-sm font-medium">
        {selectedCount} seleccionado{selectedCount === 1 ? "" : "s"}
      </span>
      <div className="flex flex-wrap items-center gap-2 ml-auto">
        {/* Cambiar categoría */}
        <Popover>
          <PopoverTrigger asChild>
            <Button size="sm" variant="outline" disabled={pending}>
              <Tag className="mr-2 h-4 w-4" />
              Categoría
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64 space-y-2">
            <div className="text-sm font-medium">Cambiar categoría</div>
            <Select value={categoria} onValueChange={setCategoria}>
              <SelectTrigger>
                <SelectValue placeholder="Seleccionar..." />
              </SelectTrigger>
              <SelectContent>
                {categoriasDisponibles.map((cat) => (
                  <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" className="w-full" onClick={handleSetCategory} disabled={pending || !categoria}>
              Aplicar
            </Button>
          </PopoverContent>
        </Popover>

        {/* Ajustar precio */}
        <Popover>
          <PopoverTrigger asChild>
            <Button size="sm" variant="outline" disabled={pending}>
              <Percent className="mr-2 h-4 w-4" />
              Precio
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64 space-y-2">
            <div className="text-sm font-medium">Ajustar precio</div>
            <Select value={target} onValueChange={(v) => setTarget(v as "precioVenta" | "precioCompra")}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="precioVenta">Precio de venta</SelectItem>
                <SelectItem value="precioCompra">Costo</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                step="0.01"
                placeholder="ej: 10 o -5"
                value={percent}
                onChange={(e) => setPercent(e.target.value)}
              />
              <span className="text-sm text-muted-foreground">%</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Positivo para aumentar, negativo para reducir.
            </p>
            <Button size="sm" className="w-full" onClick={handlePriceAdjust} disabled={pending || !percent}>
              Aplicar
            </Button>
          </PopoverContent>
        </Popover>

        {/* Cambiar proveedor */}
        <Popover>
          <PopoverTrigger asChild>
            <Button size="sm" variant="outline" disabled={pending}>
              <Truck className="mr-2 h-4 w-4" />
              Proveedor
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64 space-y-2">
            <div className="text-sm font-medium">Cambiar proveedor</div>
            <Select value={proveedorSel} onValueChange={setProveedorSel}>
              <SelectTrigger>
                <SelectValue placeholder="Seleccionar..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Sin proveedor</SelectItem>
                {proveedores
                  .filter((p) => p.activo !== false)
                  .map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.nombre}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <Button
              size="sm"
              className="w-full"
              onClick={handleSetProveedor}
              disabled={pending || !proveedorSel}
            >
              Aplicar
            </Button>
          </PopoverContent>
        </Popover>

        {/* Stock mínimo */}
        <Popover>
          <PopoverTrigger asChild>
            <Button size="sm" variant="outline" disabled={pending}>
              <Gauge className="mr-2 h-4 w-4" />
              Stock mínimo
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64 space-y-2">
            <div className="text-sm font-medium">Fijar stock mínimo</div>
            <p className="text-xs text-muted-foreground">
              Avisa &ldquo;bajo stock&rdquo; cuando quedan esta cantidad o menos. Con 0 solo avisa al agotarse.
            </p>
            <Input
              type="number"
              min={0}
              step={1}
              placeholder="ej: 2"
              aria-label="Stock mínimo"
              value={minimo}
              onChange={(e) => setMinimo(e.target.value)}
            />
            <Button
              size="sm"
              className="w-full"
              onClick={() => handleSetMinimo(Number(minimo))}
              disabled={pending || minimo.trim() === ""}
            >
              Aplicar
            </Button>
            <Button size="sm" variant="ghost" className="w-full" onClick={() => handleSetMinimo(null)} disabled={pending}>
              Usar el general{umbralGeneral != null ? ` (${umbralGeneral})` : ""}
            </Button>
          </PopoverContent>
        </Popover>

        {/* Pedido a proveedor: solo lo seleccionado, con cantidad sugerida */}
        <ExportButton
          entity="inventario"
          ids={selectedIds}
          preset="pedido"
          label="Pedido"
          variant="outline"
          size="sm"
        />

        {/* Etiquetas */}
        {onGenerateLabels && (
          <Button size="sm" variant="outline" onClick={onGenerateLabels} disabled={pending}>
            <Printer className="mr-2 h-4 w-4" />
            Etiquetas
          </Button>
        )}

        {/* Agrupar como variantes */}
        {onAgrupar && selectedCount >= 2 && (
          <Button size="sm" variant="outline" onClick={onAgrupar} disabled={pending}>
            <Layers className="mr-2 h-4 w-4" />
            Agrupar productos existentes como variantes
          </Button>
        )}

        {/* Archivar */}
        <Button size="sm" variant="outline" onClick={handleArchive} disabled={pending} className="text-destructive-text hover:text-destructive-text">
          <Archive className="mr-2 h-4 w-4" />
          Archivar
        </Button>

        {/* Eliminar */}
        <Button size="sm" variant="destructive" onClick={handleDelete} disabled={pending}>
          <Trash2 className="mr-2 h-4 w-4" />
          Eliminar
        </Button>

        <Button aria-label="Limpiar selección" size="sm" variant="ghost" onClick={onClear} disabled={pending}>
          <X className="h-4 w-4" />
        </Button>
      </div>
    </div>
  )
}
