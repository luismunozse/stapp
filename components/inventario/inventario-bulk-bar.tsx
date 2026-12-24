"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Archive, Tag, Percent, X, Printer, Truck, Trash2, Layers, Gauge, Receipt } from "lucide-react"
import { useModal } from "@/contexts/modal-context"
import { ExportButton } from "@/components/export/export-button"
import { useCurrency } from "@/contexts/currency-context"
import { SelectorIvaProducto } from "@/components/inventario/selector-iva-producto"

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
  /** Umbral general de bajo stock de la organización, para el texto de "usar el general". */
  umbralGeneral?: number
  /** Abre el ajuste de precios (porcentaje, redondeo y vista previa) para lo seleccionado. */
  onAjustarPrecios?: () => void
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
  umbralGeneral,
  onAjustarPrecios,
}: InventarioBulkBarProps) {
  const { confirm, showError, showSuccess } = useModal()
  const [pending, setPending] = useState(false)
  const [categoria, setCategoria] = useState("")
  const [proveedorSel, setProveedorSel] = useState<string>("")
  const [minimo, setMinimo] = useState("")
  const { ivaPorProductoVisible } = useCurrency()
  const [ivaSel, setIvaSel] = useState<number | null>(null)

  const runBulk = async (
    action: "archive" | "set_category" | "price_adjust" | "set_proveedor" | "set_stock_minimo" | "set_iva",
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
      await showSuccess(`${json.updated} ítem${json.updated === 1 ? "" : "s"} actualizado${json.updated === 1 ? "" : "s"}`)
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
      title: "Eliminar ítems",
      description: `¿Eliminar permanentemente ${selectedCount} ítem${selectedCount === 1 ? "" : "s"}? Los que estén en uso en órdenes, compras o devoluciones no se eliminarán.`,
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
        await showSuccess(`${deleted} ítem${deleted === 1 ? "" : "s"} eliminado${deleted === 1 ? "" : "s"}`)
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
        : `${blocked.length} ítem${blocked.length === 1 ? "" : "s"} en uso`
      const wantArchive = await confirm({
        title: headTitle,
        description: `${blocked.length === 1 ? "Este ítem no se puede eliminar" : "Estos ítems no se pueden eliminar"} porque ${blocked.length === 1 ? "está" : "están"} en uso (${preview}${more}). ¿Archivar${blocked.length === 1 ? "lo" : "los"} en su lugar?`,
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
      await showSuccess(`${arcJson.updated} ítem${arcJson.updated === 1 ? "" : "s"} archivado${arcJson.updated === 1 ? "" : "s"}`)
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
      title: "Archivar ítems",
      description: `¿Archivar ${selectedCount} ítem${selectedCount === 1 ? "" : "s"}? No aparecerán en búsquedas ni ventas, pero se conservan los movimientos.`,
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
      description: `¿Asignar "${nombre}" a ${selectedCount} ítem${selectedCount === 1 ? "" : "s"}?`,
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

  /** null = volver a la tasa del negocio. */
  const handleSetIva = async () => {
    await runBulk("set_iva", { ivaTasa: ivaSel })
    setIvaSel(null)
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
              <SelectTrigger aria-label="Categoría">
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

        {/* Ajustar precio: porcentaje con redondeo y vista previa */}
        {onAjustarPrecios && (
          <Button size="sm" variant="outline" onClick={onAjustarPrecios} disabled={pending}>
            <Percent className="mr-2 h-4 w-4" />
            Precio
          </Button>
        )}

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
              <SelectTrigger aria-label="Proveedor">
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

        {/* IVA por producto: solo si el negocio lo usa */}
        {ivaPorProductoVisible && (
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="outline" disabled={pending}>
                <Receipt className="mr-2 h-4 w-4" />
                IVA
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64 space-y-2">
              <div className="text-sm font-medium">Cambiar IVA</div>
              <SelectorIvaProducto value={ivaSel} onChange={setIvaSel} />
              <Button size="sm" className="w-full" onClick={handleSetIva} disabled={pending}>
                Aplicar
              </Button>
            </PopoverContent>
          </Popover>
        )}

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
