"use client"

import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { EmptyState } from "@/components/ui/empty-state"
import {
  Plus, Search, Pencil, Trash2, ImageOff, Package, Wrench, GripVertical,
  CheckSquare, Square, X, Eye, EyeOff, Star, FolderInput, Copy, MoreVertical,
  Download, LayoutGrid, Rows3, AlertTriangle, ChevronLeft, ChevronRight, Camera, Store,
} from "lucide-react"
import { toast } from "sonner"
import type { CatalogoItem, CatalogoCategoria } from "@/types/database"
import { CatalogoItemDialog } from "./catalogo-item-dialog"
import { CatalogoImportInventarioDialog } from "./catalogo-import-inventario-dialog"
import { CatalogoPasarAInventarioDialog } from "./catalogo-pasar-a-inventario-dialog"
import { WhatsAppIcon } from "@/components/icons/whatsapp-icon"
import { stockFisicoCatalogo, stockReservadoCatalogo } from "@/lib/catalogo/stock-disponible"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { useDragReorder } from "./use-drag-reorder"
import { InlineEditCell } from "./inline-edit-cell"
import { parseStock, type ParseResult } from "@/lib/catalogo/inline-edit"
import { buildItemsQuery } from "@/lib/catalogo/items-query"
import { useDebouncedValue } from "./use-debounced-value"
import { subirImagenCatalogo, dataUrlAFile } from "@/lib/catalogo/upload-imagen"
import { isNativePlatform } from "@/lib/capacitor"
import { linkWhatsAppCompartir } from "./catalogo-estado-card"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { AvisoNoCargo } from "@/components/inventario/aviso-no-cargo"
import { leerApi } from "@/lib/pedir-api"
import { parseMonto } from "@/lib/parse-money"

type ItemConCategoria = CatalogoItem & {
  categoria?: { id: string; nombre: string } | null
  inventario?: {
    id: string
    stock: number | null
    stock_reservado?: number | null
    nombre: string
  } | null
}
type BulkAction = "activar" | "desactivar" | "destacar" | "quitar_destacado" | "borrar" | "cambiar_categoria"

const PAGE_SIZE = 20

export interface MetaCatalogo {
  totalItems: number
  sinImagenCount: number
}

/** Pedido del contenedor: abrir el alta o filtrar los que no tienen foto. `n` cambia en cada pedido. */
export interface AccionItemsTab {
  tipo: "crear" | "sinFoto"
  n: number
}

interface CatalogoItemsTabProps {
  accion?: AccionItemsTab | null
  onMeta?: (meta: MetaCatalogo) => void
  /** URL pública del catálogo si está publicado: habilita compartir cada producto. */
  catalogoUrl?: string | null
}

// Los controles que en PC aparecen al pasar el mouse quedan siempre a la vista en pantallas táctiles.
const VISIBLE_EN_TACTIL = "[@media(hover:none)]:opacity-100"

/** Vacío = "Consultar". */
function leerPrecio(texto: string): ParseResult {
  if (texto.trim() === "") return { ok: true, value: null }
  const n = parseMonto(texto)
  return n === null || n < 0 ? { ok: false } : { ok: true, value: Math.round(n * 100) / 100 }
}

export function CatalogoItemsTab({ accion, onMeta, catalogoUrl }: CatalogoItemsTabProps = {}) {
  const [items, setItems] = useState<ItemConCategoria[]>([])
  const [categorias, setCategorias] = useState<CatalogoCategoria[]>([])
  const [loading, setLoading] = useState(true)
  const [errorCarga, setErrorCarga] = useState<unknown>(null)
  const [fallaronCategorias, setFallaronCategorias] = useState(false)
  const [search, setSearch] = useState("")
  const [filterTipo, setFilterTipo] = useState<"" | "PRODUCTO" | "SERVICIO">("")
  const [filterCategoria, setFilterCategoria] = useState<string>("")
  const [filterEstado, setFilterEstado] = useState<"" | "activo" | "inactivo">("")
  const [editing, setEditing] = useState<ItemConCategoria | null>(null)
  /** Producto del catálogo que se está pasando a Inventario (para venderlo en el POS). */
  const [pasando, setPasando] = useState<ItemConCategoria | null>(null)
  const [creating, setCreating] = useState(false)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkLoading, setBulkLoading] = useState(false)
  const [bulkConfirm, setBulkConfirm] = useState<BulkAction | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid")
  const [onlyMissingImage, setOnlyMissingImage] = useState(false)
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [tagSuggestions, setTagSuggestions] = useState<string[]>([])
  const [sinImagenCount, setSinImagenCount] = useState(0)
  const debouncedSearch = useDebouncedValue(search, 300)
  const [fotoParaId, setFotoParaId] = useState<string | null>(null)
  const [subiendoFotoId, setSubiendoFotoId] = useState<string | null>(null)
  const fotoInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!accion) return
    if (accion.tipo === "crear") setCreating(true)
    else setOnlyMissingImage(true)
  }, [accion])

  const loadCategorias = async () => {
    try {
      const data = await leerApi("/api/catalogo/categorias")
      setCategorias(data.categorias ?? [])
      setFallaronCategorias(false)
    } catch {
      setFallaronCategorias(true)
    }
  }

  const loadMeta = async () => {
    try {
      const data = await leerApi("/api/catalogo/items/meta")
      setTagSuggestions(data.tags ?? [])
      setSinImagenCount(data.sinImagenCount ?? 0)
      onMeta?.({ totalItems: data.totalItems ?? 0, sinImagenCount: data.sinImagenCount ?? 0 })
    } catch { /* noop */ }
  }

  const load = async () => {
    setLoading(true)
    try {
      const qs = buildItemsQuery({
        q: debouncedSearch,
        tipo: filterTipo,
        categoriaId: filterCategoria,
        estado: filterEstado,
        sinImagen: onlyMissingImage,
        page,
        limit: PAGE_SIZE,
      })
      const data = await leerApi(`/api/catalogo/items${qs ? `?${qs}` : ""}`)
      const items = data.items ?? []
      const tp = data.totalPages ?? 1
      setItems(items)
      setTotal(data.total ?? 0)
      setTotalPages(tp)
      setErrorCarga(null)
      if (items.length === 0 && page > 1 && tp < page) {
        setPage(tp || 1)
      }
    } catch (err) {
      setErrorCarga(err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { loadCategorias(); loadMeta() }, [])

  useEffect(() => {
    setPage(1)
    // Lo marcado que el filtro deja fuera de la vista no puede entrar en "Eliminar".
    setSelected(new Set())
  }, [debouncedSearch, filterTipo, filterCategoria, filterEstado, onlyMissingImage])

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch, filterTipo, filterCategoria, filterEstado, onlyMissingImage, page])

  useEffect(() => {
    clearSelection()
  }, [page])

  const hasFilters = !!search || !!filterTipo || !!filterCategoria || !!filterEstado || onlyMissingImage
  const canReorder = !hasFilters && selected.size === 0 && viewMode === "grid" && totalPages === 1

  const handleReorder = async (next: ItemConCategoria[]) => {
    setItems(next)
    const payload = { orden: next.map((it, i) => ({ id: it.id, orden: i })) }
    try {
      const res = await fetch("/api/catalogo/items/reorder", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error()
    } catch {
      toast.error("Error al reordenar")
      load()
    }
  }

  const dnd = useDragReorder(items, handleReorder)

  // El arrastre usa el drag & drop nativo de HTML5, que en celulares y tablets
  // no existe: ahí no había forma de ordenar. Las flechas hacen lo mismo de a
  // un lugar y funcionan con el dedo.
  const moverItem = (idx: number, delta: -1 | 1) => {
    const destino = idx + delta
    if (destino < 0 || destino >= items.length) return
    const next = [...items]
    const [movido] = next.splice(idx, 1)
    next.splice(destino, 0, movido)
    handleReorder(next)
  }

  const [deleting, setDeleting] = useState(false)

  const handleDelete = async () => {
    if (!deleteId || deleting) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/catalogo/items/${deleteId}`, { method: "DELETE" })
      if (res.ok) {
        toast.success("Producto eliminado")
        await load()
        await loadMeta()
      } else {
        toast.error("Error al eliminar")
      }
    } finally {
      setDeleting(false)
      setDeleteId(null)
    }
  }

  const saveField = async (id: string, field: "stock" | "precio", value: number | null) => {
    const prev = items
    setItems((cur) => cur.map((i) => (i.id === id ? { ...i, [field]: value } : i)))
    try {
      const res = await fetch(`/api/catalogo/items/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: value }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || "Error al guardar")
      }
    } catch (err) {
      setItems(prev)
      toast.error(err instanceof Error ? err.message : "Error al guardar")
    }
  }

  const toggleVisible = async (item: ItemConCategoria) => {
    const valor = !item.activo
    setItems((cur) => cur.map((i) => (i.id === item.id ? { ...i, activo: valor } : i)))
    try {
      const res = await fetch(`/api/catalogo/items/${item.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activo: valor }),
      })
      if (!res.ok) throw new Error()
      toast.success(valor ? "Ahora se ve en el catálogo" : "Oculto del catálogo")
      loadMeta()
    } catch {
      setItems((cur) => cur.map((i) => (i.id === item.id ? { ...i, activo: !valor } : i)))
      toast.error("No se pudo cambiar la visibilidad")
    }
  }

  // Foto rápida: se saca o elige desde la tarjeta, sin abrir el formulario.
  const subirFotoRapida = async (id: string, file: File) => {
    setSubiendoFotoId(id)
    try {
      const url = await subirImagenCatalogo(file, "producto")
      const res = await fetch(`/api/catalogo/items/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imagen_url: url }),
      })
      if (!res.ok) throw new Error("No se pudo guardar la foto")
      setItems((cur) => cur.map((i) => (i.id === id ? { ...i, imagen_url: url } : i)))
      toast.success("Foto agregada")
      loadMeta()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo subir la foto")
    } finally {
      setSubiendoFotoId(null)
    }
  }

  const pedirFotoRapida = async (id: string) => {
    if (isNativePlatform()) {
      try {
        const { Camera: CapCamera, CameraResultType, CameraSource } = await import("@capacitor/camera")
        // Prompt: la app pregunta si sacar la foto o elegirla de la galería.
        const image = await CapCamera.getPhoto({
          quality: 85,
          allowEditing: false,
          resultType: CameraResultType.DataUrl,
          source: CameraSource.Prompt,
          promptLabelHeader: "Foto del producto",
          promptLabelPhoto: "Elegir de la galería",
          promptLabelPicture: "Tomar foto",
          promptLabelCancel: "Cancelar",
        })
        if (image.dataUrl) await subirFotoRapida(id, await dataUrlAFile(image.dataUrl, `foto-${Date.now()}.jpg`))
      } catch {
        // Canceló o negó el permiso.
      }
      return
    }
    setFotoParaId(id)
    fotoInputRef.current?.click()
  }

  const compartirProducto = (item: ItemConCategoria) => {
    if (!catalogoUrl) {
      toast.error("Publicá el catálogo para poder compartir tus productos")
      return
    }
    if (!item.activo) {
      toast.error("Este producto está oculto. Hacelo visible para compartirlo.")
      return
    }
    const precio = item.precio != null ? ` a $${Number(item.precio).toLocaleString("es-AR")}` : ""
    const texto = `¡Hola! Mirá ${item.nombre}${precio}: ${catalogoUrl}/${item.id}`
    window.open(linkWhatsAppCompartir(texto), "_blank", "noopener")
  }

  const handleDuplicate = async (id: string) => {
    const t = toast.loading("Duplicando...")
    try {
      const res = await fetch(`/api/catalogo/items/${id}/duplicate`, { method: "POST" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Error al duplicar")
      toast.success("Producto duplicado. Queda oculto hasta que lo revises.", { id: t })
      await load()
      await loadMeta()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error al duplicar", { id: t })
    }
  }

  const toggleSelect = (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation()
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectAllVisible = () => {
    setSelected((prev) => {
      const next = new Set(prev)
      const visibleIds = items.map((i) => i.id)
      const allSelected = visibleIds.every((id) => next.has(id))
      if (allSelected) visibleIds.forEach((id) => next.delete(id))
      else visibleIds.forEach((id) => next.add(id))
      return next
    })
  }

  const clearSelection = () => setSelected(new Set())

  const runBulk = async (action: BulkAction, categoriaId?: string | null) => {
    if (selected.size === 0) return
    setBulkLoading(true)
    const ids = Array.from(selected)
    try {
      const body: Record<string, unknown> = { ids }
      if (action === "destacar") { body.action = "destacar"; body.valor = true }
      else if (action === "quitar_destacado") { body.action = "destacar"; body.valor = false }
      else if (action === "cambiar_categoria") { body.action = "cambiar_categoria"; body.categoria_id = categoriaId ?? null }
      else body.action = action

      const res = await fetch("/api/catalogo/items/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Error en operación")
      const n = data.affected ?? ids.length
      toast.success(
        `${n} producto${n === 1 ? "" : "s"} ${action === "borrar" ? "eliminado" : "actualizado"}${n === 1 ? "" : "s"}`,
      )
      clearSelection()
      await load()
      await loadMeta()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error en la operación masiva")
    } finally {
      setBulkLoading(false)
      setBulkConfirm(null)
    }
  }

  const allVisibleSelected = items.length > 0 && items.every((i) => selected.has(i.id))

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
        <div className="relative flex-1 sm:min-w-[14rem]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Buscar producto o servicio…"
            aria-label="Buscar producto o servicio"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <select
          value={filterTipo}
          onChange={(e) => setFilterTipo(e.target.value as any)}
          className="h-10 rounded-md border bg-background px-3 text-sm"
          aria-label="Filtrar por tipo"
        >
          <option value="">Productos y servicios</option>
          <option value="PRODUCTO">Productos</option>
          <option value="SERVICIO">Servicios</option>
        </select>
        <select
          value={filterCategoria}
          onChange={(e) => setFilterCategoria(e.target.value)}
          className="h-10 rounded-md border bg-background px-3 text-sm"
          aria-label="Filtrar por categoría"
        >
          <option value="">Todas las categorías</option>
          {categorias.map((c) => (
            <option key={c.id} value={c.id}>{c.nombre}</option>
          ))}
        </select>
        <select
          value={filterEstado}
          onChange={(e) => setFilterEstado(e.target.value as any)}
          className="h-10 rounded-md border bg-background px-3 text-sm"
          aria-label="Filtrar por estado"
        >
          <option value="">Visibles y ocultos</option>
          <option value="activo">Solo visibles</option>
          <option value="inactivo">Solo ocultos</option>
        </select>
        <Button variant="outline" onClick={() => setImportOpen(true)} className="gap-1.5">
          <Download className="h-4 w-4" />
          Traer del inventario
        </Button>
        <Button onClick={() => setCreating(true)} className="gap-1.5">
          <Plus className="h-4 w-4" />
          Nuevo producto
        </Button>
      </div>

      {fallaronCategorias && errorCarga == null && (
        <AvisoNoCargo que="las categorías" onReintentar={loadCategorias} />
      )}

      {sinImagenCount > 0 && !onlyMissingImage && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          <div className="flex items-center gap-2 text-warning-text">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {sinImagenCount === 1 ? "1 producto visible no tiene foto." : `${sinImagenCount} productos visibles no tienen foto.`} Con foto reciben más pedidos.
            </span>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setOnlyMissingImage(true)}
            className="text-warning-text hover:bg-warning/15 hover:text-warning-text"
          >
            Agregar fotos
          </Button>
        </div>
      )}

      {items.length > 0 && (
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <button
            onClick={selectAllVisible}
            className="inline-flex items-center gap-1.5 hover:text-foreground transition-colors"
          >
            {allVisibleSelected ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}
            {allVisibleSelected ? "Deseleccionar todo" : `Seleccionar ${items.length} visible${items.length > 1 ? "s" : ""}`}
          </button>
          <div className="flex items-center gap-3">
            {onlyMissingImage && (
              <button
                onClick={() => setOnlyMissingImage(false)}
                className="inline-flex items-center gap-1 text-warning-text hover:underline"
              >
                <X className="h-3 w-3" aria-label="Quitar" />
                Filtro &ldquo;sin foto&rdquo;
              </button>
            )}
            <span>{total} en total</span>
            <div className="inline-flex rounded-md border bg-background p-0.5">
              <button
                onClick={() => setViewMode("grid")}
                className={`h-6 w-6 inline-flex items-center justify-center rounded-sm transition-colors ${
                  viewMode === "grid" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
                aria-label="Vista grilla"
                aria-pressed={viewMode === "grid"}
                title="Vista grilla"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => setViewMode("list")}
                className={`h-6 w-6 inline-flex items-center justify-center rounded-sm transition-colors ${
                  viewMode === "list" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
                aria-label="Vista lista"
                aria-pressed={viewMode === "list"}
                title="Vista lista"
              >
                <Rows3 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {!loading && errorCarga != null && items.length > 0 && (
        <ErrorDeCarga que="los productos del catálogo" error={errorCarga} conDatos onReintentar={load} />
      )}

      {loading ? (
        <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
          {[...Array(6)].map((_, i) => (
            <Card key={i} className="animate-pulse">
              <div className="aspect-video bg-muted" />
              <CardContent className="p-3 space-y-2">
                <div className="h-4 bg-muted rounded w-3/4" />
                <div className="h-3 bg-muted rounded w-1/2" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : errorCarga != null && items.length === 0 ? (
        <ErrorDeCarga que="los productos del catálogo" error={errorCarga} onReintentar={load} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={Package}
          title={hasFilters ? "Sin resultados" : "Tu catálogo está vacío"}
          description={
            hasFilters
              ? "Probá ajustar los filtros"
              : "Cargá tu primer producto con foto y precio, o traé en un toque los que ya tenés en el inventario."
          }
          action={hasFilters ? undefined : { label: "Cargar un producto", onClick: () => setCreating(true) }}
          secondaryAction={hasFilters ? undefined : { label: "Traer del inventario", onClick: () => setImportOpen(true) }}
        />
      ) : viewMode === "list" ? (
        <div className="rounded-md border overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="w-10 px-2 py-2"></th>
                <th className="w-12 px-2 py-2"></th>
                <th className="text-left px-2 py-2 font-medium">Nombre</th>
                <th className="text-left px-2 py-2 font-medium hidden md:table-cell">Categoría</th>
                <th className="text-right px-2 py-2 font-medium">Precio</th>
                <th className="text-right px-2 py-2 font-medium hidden sm:table-cell">Stock</th>
                <th className="text-center px-2 py-2 font-medium hidden sm:table-cell">Estado</th>
                <th className="w-20 px-2 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const isSelected = selected.has(item.id)
                return (
                  <tr
                    key={item.id}
                    className={`border-t hover:bg-muted/30 transition-colors ${
                      isSelected ? "bg-primary/5" : ""
                    }`}
                  >
                    <td className="px-2 py-1.5">
                      <button
                        onClick={() => toggleSelect(item.id)}
                        className={`h-5 w-5 rounded border-2 flex items-center justify-center ${
                          isSelected ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40"
                        }`}
                        role="checkbox"
                        aria-checked={isSelected}
                        aria-label={`Seleccionar ${item.nombre}`}
                      >
                        {isSelected && <CheckSquare className="h-3 w-3" />}
                      </button>
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="h-10 w-10 rounded bg-muted overflow-hidden flex items-center justify-center">
                        {item.imagen_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={item.imagen_url} alt="" className="w-full h-full object-cover" />
                        ) : (
                          <ImageOff className="h-4 w-4 text-muted-foreground" />
                        )}
                      </div>
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="flex items-center gap-1.5">
                        {item.tipo === "PRODUCTO" ? (
                          <Package className="h-3 w-3 text-muted-foreground shrink-0" />
                        ) : (
                          <Wrench className="h-3 w-3 text-muted-foreground shrink-0" />
                        )}
                        <span className="font-medium truncate">{item.nombre}</span>
                        {item.destacado && <Star className="h-3 w-3 fill-current text-warning shrink-0" />}
                      </div>
                    </td>
                    <td className="px-2 py-1.5 hidden md:table-cell text-muted-foreground truncate max-w-[140px]">
                      {item.categoria?.nombre ?? "—"}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <InlineEditCell
                        value={item.precio == null ? null : Number(item.precio)}
                        importe
                        parse={leerPrecio}
                        onSave={(v) => saveField(item.id, "precio", v)}
                        format={(v) => (v == null ? "" : `$${v.toLocaleString("es-AR")}`)}
                        placeholder={<span className="text-muted-foreground italic text-xs">Consultar</span>}
                        ariaLabel={`Editar precio de ${item.nombre}`}
                      />
                    </td>
                    <td className="px-2 py-1.5 hidden sm:table-cell text-right">
                      {item.tipo === "SERVICIO" ? (
                        <span className="text-muted-foreground text-xs">—</span>
                      ) : item.inventario_id ? (
                        // Stock gestionado por inventario: solo lectura para no descuadrar la fuente de verdad.
                        <span
                          className="text-xs text-muted-foreground"
                          title={
                            (item.inventario?.stock_reservado ?? 0) > 0
                              ? `Stock gestionado desde Inventario. ${item.inventario?.stock_reservado} reservadas por presupuestos sin cerrar`
                              : "Stock gestionado desde Inventario"
                          }
                        >
                          {item.inventario?.stock == null ? (
                            "—"
                          ) : item.inventario.stock === 0 ? (
                            <span className="text-destructive-text">0</span>
                          ) : (
                            item.inventario.stock
                          )}
                          {(item.inventario?.stock_reservado ?? 0) > 0 && (
                            <span className="ml-1 text-warning-text">
                              −{item.inventario?.stock_reservado}
                            </span>
                          )}
                          <span className="ml-1 opacity-60">(inv.)</span>
                        </span>
                      ) : (
                        <InlineEditCell
                          value={item.stock == null ? null : Number(item.stock)}
                          parse={parseStock}
                          onSave={(v) => saveField(item.id, "stock", v)}
                          format={(v) =>
                            v == null ? (
                              "—"
                            ) : v === 0 ? (
                              <span className="text-destructive-text">0</span>
                            ) : (
                              v
                            )
                          }
                          placeholder={<span className="text-muted-foreground text-xs">—</span>}
                          ariaLabel={`Editar stock de ${item.nombre}`}
                        />
                      )}
                    </td>
                    <td className="px-2 py-1.5 hidden sm:table-cell text-center">
                      <button
                        type="button"
                        onClick={() => toggleVisible(item)}
                        title={item.activo ? "Ocultar del catálogo" : "Mostrar en el catálogo"}
                        aria-label={item.activo ? `Ocultar ${item.nombre} del catálogo` : `Mostrar ${item.nombre} en el catálogo`}
                      >
                        {item.activo ? (
                          <Badge variant="outline" className="text-xs gap-1"><Eye className="h-3 w-3" />Visible</Badge>
                        ) : (
                          <Badge variant="secondary" className="text-xs gap-1"><EyeOff className="h-3 w-3" />Oculto</Badge>
                        )}
                      </button>
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="flex gap-1 justify-end">
                        <IconButton label={`Editar ${item.nombre}`} variant="ghost" className="h-7 w-7" onClick={() => setEditing(item)}>
                          <Pencil className="h-3 w-3" />
                        </IconButton>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <IconButton label={`Más acciones de ${item.nombre}`} variant="ghost" className="h-7 w-7">
                              <MoreVertical className="h-3 w-3" />
                            </IconButton>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => compartirProducto(item)}>
                              <WhatsAppIcon className="h-3.5 w-3.5 mr-2 text-[#128C7E]" />
                              Compartir por WhatsApp
                            </DropdownMenuItem>
                            {item.tipo === "PRODUCTO" && !item.inventario_id && (
                              <DropdownMenuItem onClick={() => setPasando(item)}>
                                <Store className="h-3.5 w-3.5 mr-2" />
                                Pasar a inventario (vender en el POS)
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem onClick={() => handleDuplicate(item.id)}>
                              <Copy className="h-3.5 w-3.5 mr-2" />
                              Duplicar
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => setDeleteId(item.id)}>
                              <Trash2 className="h-3.5 w-3.5 mr-2 text-destructive-text" />
                              <span className="text-destructive-text">Eliminar</span>
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {items.map((item, idx) => {
            const isSelected = selected.has(item.id)
            return (
              <Card
                key={item.id}
                draggable={canReorder}
                onDragStart={canReorder ? dnd.onDragStart(idx) : undefined}
                onDragOver={canReorder ? dnd.onDragOver : undefined}
                onDrop={canReorder ? dnd.onDrop(idx) : undefined}
                onDragEnd={canReorder ? dnd.onDragEnd : undefined}
                className={`overflow-hidden group hover:shadow-md transition-all ${
                  dnd.draggingId === item.id ? "opacity-40" : ""
                } ${canReorder ? "cursor-move" : ""} ${
                  isSelected ? "ring-2 ring-primary ring-offset-1" : ""
                }`}
              >
                <div className="aspect-square sm:aspect-[4/3] bg-muted relative">
                  <button
                    type="button"
                    onClick={(e) => toggleSelect(item.id, e)}
                    className={`absolute top-2 left-2 z-20 h-6 w-6 rounded-md border-2 bg-background/95 backdrop-blur flex items-center justify-center transition-opacity ${
                      isSelected || selected.size > 0 ? "opacity-100" : `opacity-0 group-hover:opacity-100 focus-visible:opacity-100 ${VISIBLE_EN_TACTIL}`
                    } ${isSelected ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40"}`}
                    role="checkbox"
                    aria-checked={isSelected}
                    aria-label={`Seleccionar ${item.nombre}`}
                  >
                    {isSelected && <CheckSquare className="h-3.5 w-3.5" />}
                  </button>
                  {canReorder && (
                    <div className={`absolute top-2 right-2 z-20 flex items-center gap-0.5 bg-background/90 backdrop-blur rounded-md p-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity ${VISIBLE_EN_TACTIL}`}>
                      <button
                        type="button"
                        onClick={() => moverItem(idx, -1)}
                        disabled={idx === 0}
                        aria-label={`Mover ${item.nombre} antes`}
                        className="h-8 w-8 inline-flex items-center justify-center rounded hover:bg-muted disabled:opacity-30"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <GripVertical className="h-4 w-4 text-muted-foreground hidden [@media(hover:hover)]:block" aria-hidden />
                      <button
                        type="button"
                        onClick={() => moverItem(idx, 1)}
                        disabled={idx === items.length - 1}
                        aria-label={`Mover ${item.nombre} después`}
                        className="h-8 w-8 inline-flex items-center justify-center rounded hover:bg-muted disabled:opacity-30"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                  {item.imagen_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.imagen_url} alt={item.nombre} className="w-full h-full object-cover" />
                  ) : (
                    <button
                      type="button"
                      onClick={() => pedirFotoRapida(item.id)}
                      disabled={subiendoFotoId === item.id}
                      aria-label={`Agregar foto a ${item.nombre}`}
                      className="relative z-10 w-full h-full flex flex-col items-center justify-center gap-1.5 text-muted-foreground hover:bg-muted-foreground/5 transition-colors"
                    >
                      {subiendoFotoId === item.id ? (
                        <>
                          <AroCarga className="h-7 w-7" />
                          <span className="text-xs font-medium">Subiendo…</span>
                        </>
                      ) : (
                        <>
                          <Camera className="h-7 w-7" />
                          <span className="text-xs font-medium text-primary">Agregar foto</span>
                        </>
                      )}
                    </button>
                  )}
                  {item.tipo === "SERVICIO" && (
                    <Badge variant="secondary" className="absolute bottom-2 left-2 z-10 gap-1 pointer-events-none">
                      <Wrench className="h-3 w-3" />
                      Servicio
                    </Badge>
                  )}
                  {item.destacado && (
                    <span className="absolute bottom-2 right-2 z-10 inline-flex h-6 w-6 items-center justify-center rounded-full bg-background/90 pointer-events-none" title="Destacado">
                      <Star className="h-3.5 w-3.5 fill-current text-warning" />
                    </span>
                  )}
                  {!item.activo && (
                    <div className="absolute inset-0 bg-background/70 flex items-center justify-center pointer-events-none">
                      <Badge variant="outline" className="gap-1"><EyeOff className="h-3 w-3" />Oculto</Badge>
                    </div>
                  )}
                </div>
                <CardContent className="p-3 space-y-2">
                  <div>
                    <h3 className="font-medium text-sm line-clamp-2 sm:line-clamp-1">{item.nombre}</h3>
                    {item.categoria && (
                      <p className="text-xs text-muted-foreground">{item.categoria.nombre}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <div className="text-sm font-semibold">
                      {item.precio == null
                        ? <span className="text-muted-foreground italic">Consultar</span>
                        : item.precio_hasta != null
                          ? `Desde $${Number(item.precio).toLocaleString("es-AR")}`
                          : `$${Number(item.precio).toLocaleString("es-AR")}`}
                    </div>
                    {item.tipo === "PRODUCTO" && (() => {
                      // Vista de ADMIN: se muestra el stock FÍSICO, no la
                      // disponibilidad pública. Pero si hay reservas tomadas, el
                      // catálogo va a mostrar menos (o "Agotado") y sin este
                      // dato el número de acá parece contradecirlo.
                      const fisico = stockFisicoCatalogo(item)
                      if (fisico == null) return null
                      const reservado = stockReservadoCatalogo(item)
                      const disponible = Math.max(0, fisico - reservado)
                      return (
                        <Badge
                          variant={disponible === 0 ? "destructive" : "outline"}
                          className="text-xs"
                          title={
                            reservado > 0
                              ? `${fisico} en stock, ${reservado} reservadas por presupuestos sin cerrar`
                              : undefined
                          }
                        >
                          Stock: {fisico}
                          {reservado > 0 ? ` (−${reservado} res.)` : ""}
                          {item.inventario_id ? " (inv.)" : ""}
                        </Badge>
                      )
                    })()}
                  </div>
                  <div className="flex gap-1 pt-1">
                    <Button variant="outline" size="sm" className="flex-1 gap-1" aria-label={`Editar ${item.nombre}`} onClick={() => setEditing(item)}>
                      <Pencil className="h-3 w-3" />
                      Editar
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="outline" size="sm" aria-label={`Más acciones de ${item.nombre}`}>
                          <MoreVertical className="h-3 w-3" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => compartirProducto(item)}>
                          <WhatsAppIcon className="h-3.5 w-3.5 mr-2 text-[#128C7E]" />
                          Compartir por WhatsApp
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => toggleVisible(item)}>
                          {item.activo ? <EyeOff className="h-3.5 w-3.5 mr-2" /> : <Eye className="h-3.5 w-3.5 mr-2" />}
                          {item.activo ? "Ocultar del catálogo" : "Mostrar en el catálogo"}
                        </DropdownMenuItem>
                        {item.tipo === "PRODUCTO" && !item.inventario_id && (
                          <DropdownMenuItem onClick={() => setPasando(item)}>
                            <Store className="h-3.5 w-3.5 mr-2" />
                            Pasar a inventario (vender en el POS)
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onClick={() => handleDuplicate(item.id)}>
                          <Copy className="h-3.5 w-3.5 mr-2" />
                          Duplicar
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setDeleteId(item.id)}>
                          <Trash2 className="h-3.5 w-3.5 mr-2 text-destructive-text" />
                          <span className="text-destructive-text">Eliminar</span>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {!loading && total > 0 && (
        <div className="flex items-center justify-between pt-2 text-sm">
          <span className="text-muted-foreground">
            {total} en total · página {page} de {totalPages}
          </span>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="sm" className="gap-1" disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}>
              <ChevronLeft className="h-4 w-4" /> Anterior
            </Button>
            <Button variant="outline" size="sm" className="gap-1" disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
              Siguiente <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      {selected.size > 0 && (
        <div className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] lg:bottom-4 left-1/2 -translate-x-1/2 z-40 max-w-[calc(100vw-2rem)]">
          <div className="flex items-center gap-2 rounded-full border bg-background shadow-2xl pl-4 pr-2 py-2">
            <span className="text-sm font-medium whitespace-nowrap">
              {selected.size} seleccionado{selected.size > 1 ? "s" : ""}
            </span>
            <div className="h-5 w-px bg-border" />
            <div className="flex items-center gap-1 overflow-x-auto">
              <Button
                variant="ghost"
                size="sm"
                disabled={bulkLoading}
                onClick={() => runBulk("activar")}
                aria-label="Mostrar"
                className="gap-1.5"
              >
                <Eye className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Mostrar</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={bulkLoading}
                onClick={() => runBulk("desactivar")}
                aria-label="Ocultar"
                className="gap-1.5"
              >
                <EyeOff className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Ocultar</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={bulkLoading}
                onClick={() => runBulk("destacar")}
                aria-label="Destacar"
                className="gap-1.5"
              >
                <Star className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Destacar</span>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" disabled={bulkLoading} aria-label="Cambiar categoría" className="gap-1.5">
                    <FolderInput className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Categoría</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 max-h-72 overflow-y-auto">
                  <DropdownMenuItem onClick={() => runBulk("cambiar_categoria", null)}>
                    <span className="text-muted-foreground italic">Sin categoría</span>
                  </DropdownMenuItem>
                  {categorias.map((c) => (
                    <DropdownMenuItem key={c.id} onClick={() => runBulk("cambiar_categoria", c.id)}>
                      {c.nombre}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                variant="ghost"
                size="sm"
                disabled={bulkLoading}
                onClick={() => setBulkConfirm("borrar")}
                aria-label="Eliminar"
                className="gap-1.5 text-destructive-text hover:text-destructive-text"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Eliminar</span>
              </Button>
            </div>
            <div className="h-5 w-px bg-border" />
            <Button
              variant="ghost"
              size="icon"
              onClick={clearSelection}
              disabled={bulkLoading}
              className="h-8 w-8 rounded-full"
              aria-label="Cancelar selección"
            >
              {bulkLoading ? <AroCarga className="h-4 w-4" /> : <X className="h-4 w-4" />}
            </Button>
          </div>
        </div>
      )}

      <input
        ref={fotoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (file && fotoParaId) subirFotoRapida(fotoParaId, file)
          setFotoParaId(null)
        }}
      />

      {(creating || editing) && (
        <CatalogoItemDialog
          item={editing}
          categorias={categorias}
          open={creating || !!editing}
          onClose={() => { setCreating(false); setEditing(null) }}
          onSaved={() => { load(); loadMeta(); setCreating(false); setEditing(null) }}
          tagSuggestions={tagSuggestions}
        />
      )}

      <CatalogoPasarAInventarioDialog
        key={pasando?.id ?? "cerrado"}
        item={pasando}
        onClose={() => setPasando(null)}
        onDone={() => { setPasando(null); load(); loadMeta() }}
      />

      <CatalogoImportInventarioDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={load}
        categorias={categorias}
      />

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={(open) => !open && setDeleteId(null)}
        title="Eliminar producto"
        description="Esta acción no se puede deshacer."
        confirmText="Eliminar"
        variant="danger"
        loading={deleting}
        onConfirm={handleDelete}
      />

      <ConfirmDialog
        open={bulkConfirm === "borrar"}
        onOpenChange={(open) => !open && setBulkConfirm(null)}
        title={`Eliminar ${selected.size} producto${selected.size > 1 ? "s" : ""}`}
        description="Esta acción no se puede deshacer. Los productos seleccionados se eliminarán definitivamente."
        confirmText="Eliminar"
        variant="danger"
        loading={bulkLoading}
        onConfirm={() => runBulk("borrar")}
      />
    </div>
  )
}
