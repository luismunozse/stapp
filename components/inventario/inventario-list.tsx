"use client"

import { useState, useEffect, useCallback, useMemo } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import useSWR from "swr"
import { PullToRefresh } from "@/components/ui/pull-to-refresh"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { DataTable, DataTablePagination, type Column } from "@/components/ui/data-table"
import {
  Plus,
  ListPlus,
  Search,
  Edit,
  Archive,
  AlertCircle,
  Package,
  Upload,
  History,
  ArchiveRestore,
  Settings2,
  LayoutGrid,
  LayoutList,
  TrendingUp,
  Truck,
  ScanLine,
  Tag,
  Trash2,
  X,
  MoreHorizontal,
  MapPin,
  ArrowLeftRight,
  ClipboardCheck,
  Sparkles,
  BarChart3,
  ScrollText,
  Images,
  Calendar,
  Hash,
  Boxes,
  ChevronDown,
  FileSpreadsheet,
  Filter,
  CircleDollarSign,
  Merge,
  Gauge,
  Wrench,
  Percent,
} from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { InventarioForm } from "./inventario-form"
import { InventarioBulkForm } from "./inventario-bulk-form"
import { InventarioProveedorStats } from "./inventario-proveedor-stats"
import { ConsolidateDuplicatesDialog } from "./consolidate-duplicates-dialog"
import { InventarioStats } from "./inventario-stats"
import { InventarioBulkBar } from "./inventario-bulk-bar"
import { QuickStockAdjust } from "./quick-stock-adjust"
import { MovimientosHistorial } from "./movimientos-historial"
import { InventarioAnalyticsModal } from "./inventario-analytics-modal"
import { BarcodeScanner } from "./barcode-scanner"
import { LabelsPrintDialog } from "./labels-print-dialog"
import { TransferirStockDialog } from "./transferir-stock-dialog"
import { MermaDialog } from "./merma-dialog"
import { AuditHistorial } from "./audit-historial"
import { GaleriaImagenes } from "./galeria-imagenes"
import { LotesDialog } from "./lotes-dialog"
import { SeriesDialog } from "./series-dialog"
import { AgruparDialog } from "./agrupar-dialog"
import { ChipVariante, FotoInventario } from "./variante-visual"
import { KitDialog } from "./kit-dialog"
import { StockMinimoDialog } from "./stock-minimo-dialog"
import { AjustePreciosInventarioDialog, type ItemAjustable } from "./ajuste-precios-inventario-dialog"
import { MAX_IDS_ACCION_MASIVA } from "@/lib/inventario-bulk"
import { CostoInline } from "./costo-inline"
import { UnificarCategoriasDialog } from "./unificar-categorias-dialog"
import {
  claveCategoriaInventario,
  formatearPorcentaje,
  gananciaSobreCosto,
  gruposRepetidos,
  motivoCostoPorRevisar,
  type GrupoCategoria,
} from "@/lib/inventario/calidad-datos"
import { WipeInventarioDialog } from "./wipe-inventario-dialog"
import { ImportModal } from "@/components/import/import-modal"
import { ExportButton } from "@/components/export/export-button"
import { useCurrency } from "@/contexts/currency-context"
import { useMoneda } from "@/hooks/use-moneda"
import { precioOrdenCompraLocal } from "@/lib/ordenes-compra/precio-local"
import { PrecioEnMoneda } from "@/components/moneda/precio-en-moneda"
import { EquivalenteLocal } from "@/components/moneda/equivalente-local"
import type { Inventario, TipoDispositivo, TipoDispositivoCustom } from "@/types"
import { useModal } from "@/contexts/modal-context"
import { useTiposDispositivo } from "@/hooks/use-tipos-dispositivo"
import { ListaAnimada } from "@/components/ui/lista-animada"

const fetcher = (url: string) => fetch(url, { cache: "no-store" }).then(res => res.json())

interface ProveedorLite {
  id: string
  nombre: string
  activo?: boolean
}

const proveedoresFetcher = async (url: string): Promise<ProveedorLite[]> => {
  // El endpoint puede devolver `{error: ...}` (401, 500, etc). Sin guard,
  // SWR setea data = objeto y .filter() rompe en runtime.
  const res = await fetch(url)
  const data = await res.json().catch(() => null)
  return Array.isArray(data) ? data : []
}

const todasLasCategorias = [
  "Baterías",
  "Pantallas",
  "Carcasas",
  "Teclados",
  "Memoria",
  "Procesadores",
  "Otros",
]

const categoriasPorTipo: Record<string, string[]> = {
  "": todasLasCategorias,
  "CELULAR": ["Baterías", "Pantallas", "Carcasas", "Memoria", "Otros"],
  "COMPUTADORA": todasLasCategorias,
  "TABLET": ["Baterías", "Pantallas", "Carcasas", "Memoria", "Otros"],
  "CONSOLA": ["Baterías", "Pantallas", "Carcasas", "Memoria", "Procesadores", "Otros"],
  "SMARTWATCH": ["Baterías", "Pantallas", "Carcasas", "Otros"],
  "ACCESORIOS": todasLasCategorias,
  "TODOS": todasLasCategorias,
}

/** Pantallas de herramientas de inventario: en un menú, no como botones sueltos. */
function aItemAjustable(i: Inventario): ItemAjustable {
  return {
    id: i.id,
    nombre: i.nombre,
    codigo: i.codigo ?? null,
    precioVenta: i.precioVenta,
    precioCompra: i.precioCompra ?? null,
    moneda: (i.moneda ?? null) as ItemAjustable["moneda"],
  }
}

const HERRAMIENTAS = [
  { href: "/inventario/conteos", icon: ClipboardCheck, label: "Conteos", detalle: "Contar el stock físico y ajustar diferencias" },
  { href: "/inventario/reposicion", icon: Sparkles, label: "Reposición", detalle: "Qué comprar según stock y consumo" },
  { href: "/inventario/analisis-abc", icon: BarChart3, label: "Análisis ABC", detalle: "Qué productos mueven más plata" },
  { href: "/inventario/lotes", icon: Calendar, label: "Lotes", detalle: "Vencimientos por lote" },
  { href: "/inventario/series", icon: Hash, label: "Series", detalle: "Unidades con número de serie" },
  { href: "/inventario/kits", icon: Boxes, label: "Kits", detalle: "Productos armados con otros" },
] as const

interface InventarioListProps {
  allowImport?: boolean
  /** Opens the inventory analysis panel. On phones it lives in the "⋯" menu instead of the page header. */
  onAnalisis?: () => void
}

export function InventarioList({ allowImport = true, onAnalisis }: InventarioListProps) {
  const router = useRouter()
  const { confirm, showError } = useModal()
  const { formatPrice } = useCurrency()
  const { config: configMoneda, tipoCambio } = useMoneda()
  const { tipos: tiposDispositivo, loading: tiposLoading } = useTiposDispositivo()
  const { data: proveedores = [] } = useSWR<ProveedorLite[]>(
    "/api/proveedores",
    proveedoresFetcher,
    { revalidateOnFocus: false }
  )
  const proveedoresActivos = useMemo(
    () => proveedores.filter((p) => p.activo !== false),
    [proveedores]
  )
  const [search, setSearch] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  /** Clave del grupo de categorías elegido (ver claveCategoriaInventario), o "". */
  const [categoria, setCategoria] = useState("")
  const [tipoDispositivo, setTipoDispositivo] = useState<TipoDispositivo | "">("")
  const [proveedorId, setProveedorId] = useState<string>("")
  const [bajoStock, setBajoStock] = useState(false)
  /** Solo ítems sin costo o con costo de relleno (motivoCostoPorRevisar). */
  const [costoRevisar, setCostoRevisar] = useState(false)
  const [showUnificar, setShowUnificar] = useState(false)
  const [showStockMinimo, setShowStockMinimo] = useState(false)
  /** Ajuste de precios abierto: sobre qué ítems y cómo traerlos. */
  const [ajustePrecios, setAjustePrecios] = useState<{ alcance: string; cargar: () => Promise<ItemAjustable[]> } | null>(null)
  /** Currency filter: "" all, "local" or "divisa" (the API's ?moneda=). */
  const [monedaFiltro, setMonedaFiltro] = useState<"" | "local" | "divisa">("")
  const [showForm, setShowForm] = useState(false)
  const [showBulkForm, setShowBulkForm] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [editingItem, setEditingItem] = useState<Inventario | null>(null)
  const [movimientosItem, setMovimientosItem] = useState<{ id: string; nombre: string } | null>(null)
  const [analyticsItem, setAnalyticsItem] = useState<{ id: string; nombre: string } | null>(null)
  const [transferirItem, setTransferirItem] = useState<{ id: string; nombre: string } | null>(null)
  const [mermaItem, setMermaItem] = useState<{ id: string; nombre: string; stock: number } | null>(null)
  const [auditItem, setAuditItem] = useState<{ id: string; nombre: string } | null>(null)
  const [galeriaItem, setGaleriaItem] = useState<{ id: string; nombre: string } | null>(null)
  const [lotesItem, setLotesItem] = useState<{ id: string; nombre: string } | null>(null)
  const [seriesItem, setSeriesItem] = useState<{ id: string; nombre: string } | null>(null)
  const [agruparItems, setAgruparItems] = useState<Inventario[] | null>(null)
  const [kitItem, setKitItem] = useState<{ id: string; nombre: string } | null>(null)
  const [showScanner, setShowScanner] = useState(false)
  const [showWipe, setShowWipe] = useState(false)
  const [pendingBarcode, setPendingBarcode] = useState<string | null>(null)
  const [labelItems, setLabelItems] = useState<Inventario[] | null>(null)
  const [includeArchived, setIncludeArchived] = useState(false)
  // Phones: the filter selects and toggles stay collapsed behind a "Filtros" button.
  const [filtrosMovilAbiertos, setFiltrosMovilAbiertos] = useState(false)
  // Default a "list": es la vista que escala con catálogos grandes.
  // La preferencia se persiste en localStorage.
  // Lazy initializer: lee localStorage durante el primer render del cliente
  // para evitar flicker grid→list (en SSR, typeof window===undefined → fallback).
  // try/catch defensivo: localStorage puede tirar SecurityError en modo privado.
  const [viewMode, setViewMode] = useState<"grid" | "list">(() => {
    if (typeof window === "undefined") return "list"
    try {
      const saved = localStorage.getItem("inventario-view-mode")
      return saved === "grid" || saved === "list" ? saved : "list"
    } catch {
      return "list"
    }
  })
  useEffect(() => {
    if (typeof window === "undefined") return
    try {
      localStorage.setItem("inventario-view-mode", viewMode)
    } catch { /* ignore */ }
  }, [viewMode])

  // Pagination
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [umbralStockBajo, setUmbralStockBajo] = useState(5)
  const [refreshKey, setRefreshKey] = useState(0)

  // Sorting (controlado por DataTable)
  const [sortBy, setSortBy] = useState<string>("nombre")
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc")

  const handleSort = useCallback((key: string) => {
    setSortBy((prev) => {
      if (prev === key) {
        setSortOrder((dir) => (dir === "asc" ? "desc" : "asc"))
        return prev
      }
      setSortOrder("asc")
      return key
    })
    setPage(1)
  }, [])

  // Selección masiva (bulk actions)
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])

  // Limpiar selección si cambian filtros o página (los ids ya no están visibles).
  // No incluimos sortBy/sortOrder: re-ordenar mantiene los mismos ids visibles
  // (cuando la página entera cabe en el viewport) o son ids que ya estaban en
  // la página actual; perder la selección por reordenar es UX molesta.
  useEffect(() => {
    setSelectedKeys([])
  }, [debouncedSearch, categoria, tipoDispositivo, bajoStock, costoRevisar, monedaFiltro, includeArchived, page])

  // Fetch configurable stock threshold
  useEffect(() => {
    fetch("/api/configuracion", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (data.umbralStockBajo != null) setUmbralStockBajo(data.umbralStockBajo)
      })
      .catch(() => {})
  }, [])

  // Las categorías que de verdad usa el inventario, agrupadas: "Pantalla" y
  // "Pantallas" son una sola opción del filtro que trae las dos.
  const { data: categoriasData, mutate: mutateCategorias } = useSWR<{ grupos: GrupoCategoria[] }>(
    `/api/inventario/categorias?_r=${refreshKey}`,
    fetcher,
    { revalidateOnFocus: false, keepPreviousData: true }
  )
  const gruposCategoria = useMemo(() => categoriasData?.grupos ?? [], [categoriasData])
  const categoriasParaUnificar = useMemo(() => gruposRepetidos(gruposCategoria), [gruposCategoria])
  const grupoCategoria = gruposCategoria.find((g) => g.clave === categoria)
  // Escrituras de la categoría elegida, tal como están en la base.
  const variantesCategoria = useMemo(
    () => (categoria ? grupoCategoria?.variantes.map((v) => v.nombre) ?? [] : []),
    [categoria, grupoCategoria]
  )

  // Si la categoría elegida deja de existir (se unificó con otro nombre), la lista
  // se pide sin categoría: se suelta el filtro para que no parezca que sigue puesto.
  const categoriaInexistente = categoria !== "" && !!categoriasData?.grupos && !grupoCategoria
  useEffect(() => {
    if (!categoriaInexistente) return
    setCategoria("")
    setPage(1)
  }, [categoriaInexistente])

  // Opciones para "Cambiar categoría" en la acción masiva: las del inventario
  // primero, después las sugeridas del tipo que todavía no se usan.
  const categoriasDisponibles = (() => {
    const tipoConfig = tipoDispositivo ? tiposDispositivo.find(t => t.codigo === tipoDispositivo) : undefined
    const dynamicCats = tipoConfig?.config?.categoriasInventario
    const sugeridas = (dynamicCats && dynamicCats.length > 0)
      ? dynamicCats
      : (categoriasPorTipo[tipoDispositivo] || todasLasCategorias)
    const usadas = new Set(gruposCategoria.map((g) => g.clave))
    return [
      ...gruposCategoria.map((g) => g.etiqueta),
      ...sugeridas.filter((c) => !usadas.has(claveCategoriaInventario(c))),
    ]
  })()

  const handleSearchChange = useCallback((value: string) => {
    setSearch(value)
    setPage(1)
  }, [])

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300)
    return () => clearTimeout(timer)
  }, [search])

  const handleTipoChange = (nuevoTipo: TipoDispositivo | "") => {
    setTipoDispositivo(nuevoTipo)
    setPage(1)
  }

  // Build API URL for SWR
  const apiUrl = useMemo(() => {
    const params = new URLSearchParams()
    if (debouncedSearch) params.append("search", debouncedSearch)
    for (const c of variantesCategoria) params.append("categoria", c)
    if (tipoDispositivo) params.append("tipoDispositivo", tipoDispositivo)
    if (proveedorId) params.append("proveedorId", proveedorId)
    if (bajoStock) params.append("bajoStock", "true")
    if (costoRevisar) params.append("costo", "revisar")
    if (monedaFiltro) params.append("moneda", monedaFiltro)
    if (includeArchived) params.append("includeArchived", "true")
    params.append("page", page.toString())
    params.append("limit", pageSize.toString())
    params.append("sortBy", sortBy)
    params.append("sortOrder", sortOrder)
    params.append("_r", refreshKey.toString())
    return `/api/inventario?${params.toString()}`
  }, [debouncedSearch, variantesCategoria, tipoDispositivo, proveedorId, bajoStock, costoRevisar, monedaFiltro, includeArchived, page, pageSize, sortBy, sortOrder, refreshKey])

  // SWR for fetching with cache
  const { data, isLoading, mutate } = useSWR(apiUrl, fetcher, {
    revalidateOnFocus: false,
    dedupingInterval: 2000,
    keepPreviousData: true,
  })

  /** Los ítems del filtro actual, de a páginas de 100 (hasta el tope de una acción masiva). */
  const abrirAjustePreciosFiltro = () => {
    const base = new URL(apiUrl, window.location.origin)
    base.searchParams.delete("_r")
    const cargar = async (): Promise<ItemAjustable[]> => {
      const todos: ItemAjustable[] = []
      for (let pagina = 1; ; pagina++) {
        base.searchParams.set("page", String(pagina))
        base.searchParams.set("limit", "100")
        const res = await fetch(base.pathname + base.search, { cache: "no-store" })
        const json = await res.json().catch(() => null)
        if (!res.ok || !json) throw new Error(json?.error || "No se pudieron cargar los ítems")
        if ((json.total ?? 0) > MAX_IDS_ACCION_MASIVA) {
          throw new Error(
            `El filtro tiene ${json.total} ítems y se pueden ajustar hasta ${MAX_IDS_ACCION_MASIVA} por vez. Filtrá por categoría o proveedor y repetí.`
          )
        }
        const pag = (json.data ?? []) as Inventario[]
        todos.push(...pag.filter((i) => !i.deletedAt).map(aItemAjustable))
        if (pag.length < 100) break
      }
      return todos
    }
    setAjustePrecios({ alcance: `los ${total} ítems del filtro actual`, cargar })
  }

  // Extract data from response
  const items: Inventario[] = data?.data || (Array.isArray(data) ? data : [])
  const total = data?.total || (Array.isArray(data) ? data.length : 0)
  // The currency filter: with the feature on, or while some loaded item is priced in a foreign
  // currency (the feature may have been turned off since), or while it is in use.
  const mostrarFiltroMoneda =
    !!configMoneda && (configMoneda.habilitada || monedaFiltro !== "" || items.some((i) => (i.moneda ?? null) !== null))

  // Detección client-side de duplicados en la página actual.
  // Clave: nombre normalizado + tipo + categoría. Marca como duplicado cualquier
  // item que comparta clave con al menos otro de los visibles. También mapea
  // cada id a su grupo completo para alimentar el diálogo de consolidación.
  const { duplicateIds, duplicateGroupByItemId } = useMemo(() => {
    const groups = new Map<string, Inventario[]>()
    for (const it of items) {
      const key = `${it.nombre
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim()}|${it.tipoDispositivo}|${it.categoria}`
      const arr = groups.get(key) || []
      arr.push(it)
      groups.set(key, arr)
    }
    const dup = new Set<string>()
    const byId = new Map<string, Inventario[]>()
    for (const list of groups.values()) {
      // The children of one group share a base name by design: together they count as ONE product, so
      // siblings never flag each other, but each of them still repeats a standalone product with its name.
      const productos = new Set(list.map((it) => it.grupoId ?? it.id)).size
      if (productos > 1) {
        // Consolidating moves stock and archives the source: never for the members of a group. The badge only
        // opens the dialog when there are two or more standalone products to merge.
        const consolidables = list.filter((it) => !it.grupoId)
        list.forEach((it) => {
          dup.add(it.id)
          if (!it.grupoId && consolidables.length > 1) byId.set(it.id, consolidables)
        })
      }
    }
    return { duplicateIds: dup, duplicateGroupByItemId: byId }
  }, [items])

  const [consolidateGroup, setConsolidateGroup] = useState<Inventario[] | null>(null)

  const filtrosActivos = !!(categoria || tipoDispositivo || proveedorId || bajoStock || costoRevisar || monedaFiltro || includeArchived)

  // Cuántos costos hay por revisar (null si el rol no ve costos). Misma clave
  // que InventarioStats: SWR comparte el pedido.
  const { data: statsData } = useSWR<{ costoPorRevisar?: number | null }>(
    `/api/inventario/stats?_r=${refreshKey}`,
    (url: string) => fetch(url).then((res) => res.json()),
    { revalidateOnFocus: false, dedupingInterval: 5000 }
  )
  const costosPorRevisar = statsData?.costoPorRevisar ?? null

  // Filtros del export: la categoría elegida viaja con todas sus escrituras.
  const filtrosExport = {
    ...(variantesCategoria.length > 0 && { categorias: JSON.stringify(variantesCategoria) }),
    ...(tipoDispositivo && { tipo_dispositivo: tipoDispositivo }),
    ...(proveedorId && { proveedor_id: proveedorId }),
    ...(bajoStock && { bajo_stock: "true" }),
  }
  // Collapsed filter controls on phones (unless the panel is open).
  const ocultoEnMovil = !filtrosMovilAbiertos && "max-sm:hidden"

  const handleDelete = async (id: string, nombre?: string) => {
    const confirmed = await confirm({
      title: "Eliminar ítem",
      description: `¿Eliminar "${nombre ?? "este item"}" del inventario? Si nunca fue usado en órdenes o ventas se borra definitivamente; si ya tiene historial, te vamos a ofrecer archivarlo.`,
      confirmText: "Eliminar",
      cancelText: "Cancelar",
      variant: "danger",
    })
    if (!confirmed) return

    try {
      const res = await fetch(`/api/inventario/${id}`, { method: "DELETE" })
      if (res.ok) {
        setRefreshKey(k => k + 1)
        return
      }

      if (res.status === 409) {
        const data = await res.json().catch(() => ({}))
        if (data.canArchive) {
          const archiveConfirmed = await confirm({
            title: "No se puede eliminar",
            description: `${data.error} ¿Querés archivarlo? Queda oculto de búsquedas y ventas, pero el historial se conserva.`,
            confirmText: "Archivar",
            cancelText: "Cancelar",
            variant: "danger",
          })
          if (!archiveConfirmed) return
          const archRes = await fetch(`/api/inventario/${id}?archive=true`, { method: "DELETE" })
          if (archRes.ok) setRefreshKey(k => k + 1)
          else await showError("No se pudo archivar el item")
          return
        }
      }

      const err = await res.json().catch(() => ({}))
      await showError(err.error || "No se pudo eliminar el item")
    } catch (error) {
      console.error("Error deleting item:", error)
      await showError("Error al eliminar el item")
    }
  }

  const listColumns: Column<Inventario>[] = useMemo(() => [
    {
      key: "nombre",
      header: "Producto",
      sortable: true,
      render: (item) => (
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 shrink-0 rounded overflow-hidden bg-muted/50 flex items-center justify-center border">
            <FotoInventario item={item} iconClassName="h-4 w-4 text-muted-foreground/50" />
          </div>
          <div className="min-w-0">
            <div className="font-medium text-sm truncate flex items-center gap-1.5">
              <span className="truncate">{item.nombre}</span>
              <ChipVariante item={item} />
              {duplicateIds.has(item.id) && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    const group = duplicateGroupByItemId.get(item.id)
                    if (group) setConsolidateGroup(group)
                  }}
                  className="shrink-0"
                  title={duplicateGroupByItemId.has(item.id) ? "Clic para consolidar los duplicados detectados en esta página." : "Se repite con una variante. Para unirlos, primero desagrupala."}
                >
                  <Badge
                    variant="outline"
                    className="h-4 px-1 text-xs leading-none font-normal border-amber-500/60 text-amber-800 dark:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 cursor-pointer"
                  >
                    Duplicado
                  </Badge>
                </button>
              )}
            </div>
            <div className="text-xs text-muted-foreground">{item.codigo}</div>
          </div>
        </div>
      ),
    },
    {
      key: "tipoDispositivo",
      header: "Tipo",
      className: "hidden xl:table-cell",
      headerClassName: "hidden xl:table-cell",
      render: (item) => {
        const nombre = tiposDispositivo.find((t) => t.codigo === item.tipoDispositivo)?.nombre || item.tipoDispositivo
        return <Badge variant="outline" className="text-xs px-1.5 py-0 h-5">{nombre}</Badge>
      },
    },
    {
      key: "categoria",
      header: "Categoría",
      className: "hidden xl:table-cell",
      headerClassName: "hidden xl:table-cell",
      render: (item) => <Badge variant="secondary" className="text-xs px-1.5 py-0 h-5">{item.categoria}</Badge>,
    },
    {
      key: "proveedor",
      header: "Proveedor",
      hideOnTablet: true,
      render: (item) =>
        item.proveedor ? (
          <span className="text-xs text-muted-foreground truncate block max-w-[140px]">{item.proveedor}</span>
        ) : (
          <span className="text-xs text-muted-foreground/50">—</span>
        ),
    },
    {
      key: "stock",
      header: "Stock",
      sortable: true,
      className: "text-center",
      headerClassName: "text-center",
      render: (item) => {
        const itemThreshold = item.stockMinimo ?? umbralStockBajo
        const esStockBajo = item.stock <= itemThreshold
        const sinStock = item.stock === 0
        if (item.deletedAt) {
          return (
            <div className="flex items-center justify-center gap-1">
              <span className="font-bold">{item.stock}</span>
            </div>
          )
        }
        return (
          <div className="flex flex-col items-center">
            <QuickStockAdjust
              itemId={item.id}
              currentStock={item.stock}
              esStockBajo={esStockBajo}
              sinStock={sinStock}
              onAdjusted={() => setRefreshKey((k) => k + 1)}
            />
            {item.stockReservado > 0 && (
              <span className="text-xs text-amber-600 dark:text-amber-400 leading-tight">
                {item.stockReservado} res · {item.stock - item.stockReservado} disp
              </span>
            )}
          </div>
        )
      },
    },
    {
      key: "precioCompra",
      header: "Costo",
      sortable: true,
      hideOnMobile: true,
      className: "text-right",
      headerClassName: "text-right",
      // precioCompra viene en null cuando el rol no puede ver costos: se
      // oculta la celda. Pintarlo mostraba "$0", un precio real en vez de un
      // permiso faltante — y el $0 de verdad tiene su propio aviso.
      render: (item) => {
        if (item.precioCompra === null) return <span className="text-muted-foreground">—</span>
        const motivo = motivoCostoPorRevisar(item.precioCompra, item.precioVenta)
        // En la revisión de costos el costo se corrige en la misma fila.
        if (costoRevisar && motivo && !item.deletedAt) {
          return (
            <CostoInline
              itemId={item.id}
              costo={item.precioCompra}
              moneda={item.moneda ?? null}
              onGuardado={() => setRefreshKey((k) => k + 1)}
            />
          )
        }
        if (motivo === "sospechoso") {
          return (
            <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400" title="La venta es más de 20 veces el costo: revisá si el costo es real">
              <AlertCircle className="h-3.5 w-3.5" />
              <PrecioEnMoneda monto={item.precioCompra} moneda={item.moneda ?? null} />
            </span>
          )
        }
        return item.precioCompra === 0 ? (
          <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400" title="Costo en $0 — el margen puede no ser real">
            <AlertCircle className="h-3.5 w-3.5" />
            <PrecioEnMoneda monto={0} moneda={item.moneda ?? null} />
          </span>
        ) : (
          <span className="text-muted-foreground"><PrecioEnMoneda monto={item.precioCompra} moneda={item.moneda ?? null} /></span>
        )
      },
    },
    {
      key: "precioVenta",
      header: "Venta",
      sortable: true,
      className: "text-right",
      headerClassName: "text-right",
      render: (item) => (
        <div>
          <span className="font-medium"><PrecioEnMoneda monto={item.precioVenta} moneda={item.moneda ?? null} /></span>
          {item.moneda && <EquivalenteLocal monto={item.precioVenta} moneda={item.moneda} />}
        </div>
      ),
    },
    {
      key: "margen",
      header: "Margen",
      className: "text-right hidden xl:table-cell",
      headerClassName: "text-right hidden xl:table-cell",
      // Sin costo no hay margen que calcular: con null, precioVenta - null
      // daba el precio de venta entero publicado como ganancia.
      render: (item) => {
        if (item.precioCompra === null) {
          return <span className="text-muted-foreground text-xs">—</span>
        }
        const margen = item.precioVenta - item.precioCompra
        if (item.precioCompra === 0 && item.precioVenta > 0) {
          return <span className="text-amber-500 text-xs font-medium" title="Sin costo cargado">~<PrecioEnMoneda monto={margen} moneda={item.moneda ?? null} /></span>
        }
        if (margen <= 0) return <span className="text-muted-foreground text-xs">-</span>
        const pct = gananciaSobreCosto(item.precioCompra, item.precioVenta)
        // Con un costo de relleno el monto y el porcentaje son de mentira: se
        // muestran apagados, como el margen sin costo.
        const dudoso = motivoCostoPorRevisar(item.precioCompra, item.precioVenta) !== null
        return (
          <div
            className={cn("text-xs font-medium leading-tight", dudoso ? "text-amber-500" : "text-emerald-600")}
            title={dudoso ? "El costo parece no ser real: el margen tampoco" : "Ganancia sobre el costo"}
          >
            <div>{dudoso ? "~" : "+"}<PrecioEnMoneda monto={margen} moneda={item.moneda ?? null} /></div>
            {pct !== null && <div className="opacity-80">{formatearPorcentaje(pct)}</div>}
          </div>
        )
      },
    },
    {
      key: "acciones",
      header: "",
      className: "text-right",
      render: (item) => {
        const isArchived = !!item.deletedAt
        return (
          <div className="flex items-center justify-end gap-1">
            {!isArchived && (
              <Button
                variant="ghost"
                size="icon"
                title="Editar"
                aria-label="Editar"
                onClick={(e) => { e.stopPropagation(); setEditingItem(item); setShowForm(true) }}
              >
                <Edit className="h-4 w-4" />
              </Button>
            )}
            {isArchived && (
              <Badge variant="outline" className="text-xs px-1.5 py-0 h-5 text-muted-foreground">Archivado</Badge>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground"
                  title="Más acciones"
                  aria-label="Más acciones"
                  onClick={(e) => e.stopPropagation()}
                >
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                <DropdownMenuItem onClick={() => setAnalyticsItem({ id: item.id, nombre: item.nombre })}>
                  <TrendingUp className="h-4 w-4 mr-2" />
                  Analytics
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setMovimientosItem({ id: item.id, nombre: item.nombre })}>
                  <History className="h-4 w-4 mr-2" />
                  Movimientos
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setAuditItem({ id: item.id, nombre: item.nombre })}>
                  <ScrollText className="h-4 w-4 mr-2" />
                  Historial de cambios
                </DropdownMenuItem>
                {!isArchived && (
                  <DropdownMenuItem onClick={() => setGaleriaItem({ id: item.id, nombre: item.nombre })}>
                    <Images className="h-4 w-4 mr-2" />
                    Galería
                  </DropdownMenuItem>
                )}
                {!isArchived && item.trackeaLotes && (
                  <DropdownMenuItem onClick={() => setLotesItem({ id: item.id, nombre: item.nombre })}>
                    <Calendar className="h-4 w-4 mr-2" />
                    Lotes / Vencimientos
                  </DropdownMenuItem>
                )}
                {!isArchived && item.trackeaSeries && (
                  <DropdownMenuItem onClick={() => setSeriesItem({ id: item.id, nombre: item.nombre })}>
                    <Hash className="h-4 w-4 mr-2" />
                    Números de serie
                  </DropdownMenuItem>
                )}
                {!isArchived && item.esKit && (
                  <DropdownMenuItem onClick={() => setKitItem({ id: item.id, nombre: item.nombre })}>
                    <Boxes className="h-4 w-4 mr-2" />
                    Componentes del kit
                  </DropdownMenuItem>
                )}
                {!isArchived && (
                  <DropdownMenuItem onClick={() => setTransferirItem({ id: item.id, nombre: item.nombre })}>
                    <ArrowLeftRight className="h-4 w-4 mr-2" />
                    Transferir stock
                  </DropdownMenuItem>
                )}
                {!isArchived && (
                  <DropdownMenuItem onClick={() => setMermaItem({ id: item.id, nombre: item.nombre, stock: item.stock || 0 })}>
                    <AlertCircle className="h-4 w-4 mr-2" />
                    Merma / Ajuste
                  </DropdownMenuItem>
                )}
                {!isArchived && (
                  <DropdownMenuItem onClick={() => setLabelItems([item])}>
                    <Tag className="h-4 w-4 mr-2" />
                    Imprimir etiqueta
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground hover:text-destructive-text"
              title="Eliminar"
              aria-label="Eliminar"
              onClick={(e) => { e.stopPropagation(); handleDelete(item.id, item.nombre) }}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        )
      },
    },
  ], [tiposDispositivo, umbralStockBajo, formatPrice, duplicateIds, duplicateGroupByItemId, costoRevisar])

  return (
    <PullToRefresh onRefresh={() => mutate()}>
    <div className="space-y-3 sm:space-y-4">
      <InventarioStats
        refreshKey={refreshKey}
        onFilterSinStock={() => { setBajoStock(true); setPage(1) }}
        onFilterBajoStock={() => { setBajoStock(true); setPage(1) }}
        onFilterCostoRevisar={() => { setCostoRevisar(true); setPage(1) }}
      />
      <div className="flex flex-col gap-2 sm:gap-4">
        <div className={`grid grid-cols-2 ${mostrarFiltroMoneda ? "lg:grid-cols-6" : "lg:grid-cols-5"} gap-2`}>
          <div className="col-span-2 flex items-center gap-1.5 lg:col-span-2">
          <div className="relative min-w-0 flex-1">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
            <Input
              placeholder="Buscar por nombre, código, descripción o proveedor..."
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
              className="pl-10 pr-9"
            />
            {search && (
              <button
                type="button"
                onClick={() => handleSearchChange("")}
                aria-label="Limpiar búsqueda"
                className="absolute right-2 top-1/2 -translate-y-1/2 h-6 w-6 rounded-md flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            )}
            {/* Phones: scan lives inside the search box, so the box keeps its width */}
            {!search && (
              <button
                type="button"
                onClick={() => setShowScanner(true)}
                aria-label="Escanear"
                title="Escanear"
                className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground sm:hidden"
              >
                <ScanLine className="h-4 w-4" />
              </button>
            )}
          </div>
          {/* Phones: filters, create and an overflow menu share the search row */}
          <div className="flex shrink-0 items-center gap-1.5 sm:hidden">
            <Button
              variant={filtrosMovilAbiertos ? "secondary" : "outline"}
              size="icon"
              className="relative"
              onClick={() => setFiltrosMovilAbiertos((v) => !v)}
              aria-label="Filtros"
              aria-expanded={filtrosMovilAbiertos}
            >
              <Filter className="h-4 w-4" />
              {filtrosActivos && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-primary" aria-hidden />}
            </Button>
            <Button onClick={() => setShowForm(true)} size="icon" aria-label="Nuevo ítem" title="Nuevo ítem">
              <Plus className="h-4 w-4" />
            </Button>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="icon" aria-label="Más opciones" title="Más opciones">
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-56 p-1 space-y-0.5">
                {onAnalisis && (
                  <Button onClick={onAnalisis} variant="ghost" className="w-full justify-start">
                    <BarChart3 className="h-4 w-4 mr-2" />
                    Análisis
                  </Button>
                )}
                <Button onClick={() => setShowBulkForm(true)} variant="ghost" className="w-full justify-start">
                  <ListPlus className="h-4 w-4 mr-2" />
                  Carga en lista
                </Button>
                <Button
                  onClick={() => setViewMode(viewMode === "list" ? "grid" : "list")}
                  variant="ghost"
                  className="w-full justify-start"
                >
                  {viewMode === "list" ? <LayoutGrid className="h-4 w-4 mr-2" /> : <LayoutList className="h-4 w-4 mr-2" />}
                  {viewMode === "list" ? "Ver en cuadrícula" : "Ver en lista"}
                </Button>
                <ExportButton
                  entity="inventario"
                  filters={filtrosExport}
                  variant="ghost"
                  label="Exportar"
                  className="w-full justify-start"
                />
                {allowImport && (
                  <>
                    <Button onClick={() => setShowImport(true)} variant="ghost" className="w-full justify-start">
                      <Upload className="h-4 w-4 mr-2" />
                      Importar productos
                    </Button>
                    <Button onClick={() => router.push("/inventario/importar-precios")} variant="ghost" className="w-full justify-start">
                      <FileSpreadsheet className="h-4 w-4 mr-2" />
                      Actualizar precios y stock
                    </Button>
                  </>
                )}
                <div className="my-1 border-t" />
                {allowImport && (
                  <Button onClick={() => setShowStockMinimo(true)} variant="ghost" className="w-full justify-start">
                    <Gauge className="h-4 w-4 mr-2" />
                    Stock mínimo sugerido
                  </Button>
                )}
                {allowImport && (
                  <Button onClick={abrirAjustePreciosFiltro} variant="ghost" className="w-full justify-start">
                    <Percent className="h-4 w-4 mr-2" />
                    Ajustar precios
                  </Button>
                )}
                {HERRAMIENTAS.map(({ href, icon: Icon, label }) => (
                  <Button key={href} asChild variant="ghost" className="w-full justify-start">
                    <Link href={href}>
                      <Icon className="h-4 w-4 mr-2" />
                      {label}
                    </Link>
                  </Button>
                ))}
                <div className="my-1 border-t" />
                <Button
                  onClick={() => setShowWipe(true)}
                  variant="ghost"
                  className="w-full justify-start text-destructive-text hover:text-destructive-text"
                >
                  <Trash2 className="h-4 w-4 mr-2" />
                  Vaciar inventario
                </Button>
              </PopoverContent>
            </Popover>
          </div>
          </div>
          <Select
            value={categoria || "all"}
            onValueChange={(value) => { setCategoria(value === "all" ? "" : value); setPage(1) }}
          >
            <SelectTrigger className={cn("w-full", ocultoEnMovil)}>
              <SelectValue placeholder="Todas las categorías" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas las categorías</SelectItem>
              {gruposCategoria.map((g) => (
                <SelectItem key={g.clave} value={g.clave}>
                  {g.etiqueta}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={tipoDispositivo || "all"}
            onValueChange={(value) => handleTipoChange(value === "all" ? "" : value as TipoDispositivo | "")}
            disabled={tiposLoading}
          >
            <SelectTrigger className={cn("w-full", ocultoEnMovil)}>
              <SelectValue placeholder="Todos los tipos" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos los tipos</SelectItem>
              {tiposDispositivo
                .filter((t) => t.codigo !== "TODOS")
                .map((tipo) => (
                  <SelectItem key={tipo.id} value={tipo.codigo}>
                    {tipo.nombre}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <Select
            value={proveedorId || "all"}
            onValueChange={(value) => { setProveedorId(value === "all" ? "" : value); setPage(1) }}
          >
            <SelectTrigger className={cn("w-full", ocultoEnMovil)}>
              <SelectValue placeholder="Todos los proveedores" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos los proveedores</SelectItem>
              <SelectItem value="none">Sin proveedor</SelectItem>
              {proveedoresActivos.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.nombre}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {mostrarFiltroMoneda && configMoneda && (
            <Select
              value={monedaFiltro || "all"}
              onValueChange={(value) => { setMonedaFiltro(value === "all" ? "" : (value as "local" | "divisa")); setPage(1) }}
            >
              <SelectTrigger className={cn("w-full", ocultoEnMovil)} aria-label="Moneda">
                <SelectValue placeholder="Todas las monedas" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas las monedas</SelectItem>
                <SelectItem value="local">Moneda local</SelectItem>
                <SelectItem value="divisa">{configMoneda.monedaExtranjera}</SelectItem>
              </SelectContent>
            </Select>
          )}
        </div>
        {proveedorId && (
          <InventarioProveedorStats
            proveedorId={proveedorId}
            proveedorNombre={
              proveedorId === "none"
                ? "Sin proveedor"
                : proveedores.find((p) => p.id === proveedorId)?.nombre || "Proveedor"
            }
            categorias={variantesCategoria}
            tipoDispositivo={tipoDispositivo || undefined}
            bajoStock={bajoStock}
            refreshKey={refreshKey}
          />
        )}
        {/* Phones keep only the filter toggles (and "Generar OC") of this row; the rest lives in the "⋯" menu. */}
        <div className={cn("flex flex-wrap gap-2", !bajoStock && !costoRevisar && ocultoEnMovil)}>
          <Button
            variant={bajoStock ? "default" : "outline"}
            size="sm"
            className="gap-1.5"
            onClick={() => { setBajoStock(!bajoStock); setPage(1) }}
          >
            <AlertCircle className="h-4 w-4" />
            Bajo stock
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5 max-sm:hidden"
            onClick={() => setShowScanner(true)}
          >
            <ScanLine className="h-4 w-4" />
            <span className="hidden sm:inline">Escanear</span>
          </Button>
          <Button
            variant={includeArchived ? "default" : "outline"}
            size="sm"
            className="gap-1.5"
            onClick={() => { setIncludeArchived(!includeArchived); setPage(1) }}
          >
            <ArchiveRestore className="h-4 w-4" />
            Archivados
          </Button>
          {(costoRevisar || (costosPorRevisar ?? 0) > 0) && (
            <Button
              variant={costoRevisar ? "default" : "outline"}
              size="sm"
              className={cn("gap-1.5", !costoRevisar && "border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-400")}
              onClick={() => { setCostoRevisar(!costoRevisar); setPage(1) }}
              title="Ítems sin costo o con un costo que no parece real"
            >
              <CircleDollarSign className="h-4 w-4" />
              Costo por revisar{costosPorRevisar ? ` (${costosPorRevisar})` : ""}
            </Button>
          )}
          {allowImport && categoriasParaUnificar.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-400"
              onClick={() => setShowUnificar(true)}
              title="Categorías escritas de más de una forma"
            >
              <Merge className="h-4 w-4" />
              Unificar categorías ({categoriasParaUnificar.length})
            </Button>
          )}
          {bajoStock && allowImport && (
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => setShowStockMinimo(true)}
              title="Fijar el mínimo de cada ítem según lo que se consume"
            >
              <Gauge className="h-4 w-4" />
              Ajustar mínimos
            </Button>
          )}
          {bajoStock && items.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => {
                // Build items for OC grouped by proveedor
                const ocItems = items
                  .filter(i => !i.deletedAt && i.stock <= (i.stockMinimo ?? umbralStockBajo))
                  .map(i => ({
                    inventarioId: i.id,
                    descripcion: `${i.nombre}${i.codigo ? ` (${i.codigo})` : ''}`,
                    codigo: i.codigo,
                    cantidadPedida: Math.max(1, (i.stockMaximo ?? (i.stockMinimo ?? umbralStockBajo) * 2) - i.stock),
                    // La OC va en moneda local: el costo en USD/EUR se pasa a la
                    // cotización de hoy (0 si no hay, para completarlo a mano).
                    precioUnitario:
                      precioOrdenCompraLocal(i.precioCompra, i.moneda ?? null, configMoneda, tipoCambio) || 0,
                  }))
                if (ocItems.length === 0) return
                // Navigate to OC with pre-filled items via sessionStorage
                sessionStorage.setItem("oc-draft-items", JSON.stringify(ocItems))
                window.location.href = "/ordenes-compra?draft=true"
              }}
            >
              <Truck className="h-4 w-4" />
              Generar OC ({items.filter(i => !i.deletedAt && i.stock <= (i.stockMinimo ?? umbralStockBajo)).length})
            </Button>
          )}
          <ExportButton
            entity="inventario"
            filters={filtrosExport}
            variant="outline"
            className="max-sm:hidden"
          />
          {allowImport && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="gap-2 max-sm:hidden">
                  <Upload className="h-4 w-4" />
                  <span>Importar</span>
                  <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuItem onClick={() => setShowImport(true)} className="gap-2">
                  <Package className="h-4 w-4" />
                  <div className="flex flex-col">
                    <span className="font-medium">Productos nuevos</span>
                    <span className="text-xs text-muted-foreground">Crear desde CSV / XLSX</span>
                  </div>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => router.push("/inventario/importar-precios")} className="gap-2">
                  <FileSpreadsheet className="h-4 w-4" />
                  <div className="flex flex-col">
                    <span className="font-medium">Actualizar precios y stock</span>
                    <span className="text-xs text-muted-foreground">Desde Excel, para productos existentes</span>
                  </div>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="gap-2 max-sm:hidden">
                <Wrench className="h-4 w-4" />
                <span>Herramientas</span>
                <ChevronDown className="h-3.5 w-3.5 opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              {allowImport && (
                <DropdownMenuItem onClick={() => setShowStockMinimo(true)} className="gap-2">
                  <Gauge className="h-4 w-4" />
                  <div className="flex flex-col">
                    <span className="font-medium">Stock mínimo sugerido</span>
                    <span className="text-xs text-muted-foreground">Mínimos según lo que se consume</span>
                  </div>
                </DropdownMenuItem>
              )}
              {allowImport && (
                <DropdownMenuItem onClick={abrirAjustePreciosFiltro} className="gap-2">
                  <Percent className="h-4 w-4" />
                  <div className="flex flex-col">
                    <span className="font-medium">Ajustar precios</span>
                    <span className="text-xs text-muted-foreground">Porcentaje y redondeo a los ítems filtrados</span>
                  </div>
                </DropdownMenuItem>
              )}
              {HERRAMIENTAS.map(({ href, icon: Icon, label, detalle }) => (
                <DropdownMenuItem key={href} onClick={() => router.push(href)} className="gap-2">
                  <Icon className="h-4 w-4" />
                  <div className="flex flex-col">
                    <span className="font-medium">{label}</span>
                    <span className="text-xs text-muted-foreground">{detalle}</span>
                  </div>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <div className="flex items-center border rounded-md max-sm:hidden">
            <Button aria-label="Vista de cuadrícula"
              variant={viewMode === "grid" ? "default" : "ghost"}
              size="sm"
              className="h-8 w-8 p-0 rounded-r-none"
              onClick={() => setViewMode("grid")}
            >
              <LayoutGrid className="h-4 w-4" />
            </Button>
            <Button aria-label="Vista de lista"
              variant={viewMode === "list" ? "default" : "ghost"}
              size="sm"
              className="h-8 w-8 p-0 rounded-l-none"
              onClick={() => setViewMode("list")}
            >
              <LayoutList className="h-4 w-4" />
            </Button>
          </div>
          <Button onClick={() => setShowBulkForm(true)} variant="outline" className="gap-2 max-sm:hidden">
            <ListPlus className="h-4 w-4" />
            <span className="hidden sm:inline">Carga en lista</span>
            <span className="sm:hidden">Lista</span>
          </Button>
          <Button onClick={() => setShowForm(true)} className="gap-2 max-sm:hidden">
            <Plus className="h-4 w-4" />
            Nuevo ítem
          </Button>
          <Button
            variant="destructive"
            onClick={() => setShowWipe(true)}
            className="gap-2 max-sm:hidden md:hidden"
            title="Eliminar todo el inventario"
          >
            <Trash2 className="h-4 w-4" />
            Vaciar
          </Button>
        </div>
      </div>

      <WipeInventarioDialog
        open={showWipe}
        onOpenChange={setShowWipe}
        onSuccess={() => setRefreshKey((k) => k + 1)}
      />

      {showBulkForm && (
        <InventarioBulkForm
          onClose={() => setShowBulkForm(false)}
          onSuccess={() => {
            setShowBulkForm(false)
            setRefreshKey(k => k + 1)
          }}
        />
      )}

      {showForm && (
        <InventarioForm
          item={editingItem}
          permiteVariantes
          initialBarcode={editingItem ? null : pendingBarcode}
          onClose={() => {
            setShowForm(false)
            setEditingItem(null)
            setPendingBarcode(null)
          }}
          onSuccess={() => {
            setShowForm(false)
            setEditingItem(null)
            setPendingBarcode(null)
            setRefreshKey(k => k + 1)
          }}
          onEditExisting={async (id) => {
            try {
              const res = await fetch(`/api/inventario/${id}`, { cache: "no-store" })
              if (!res.ok) throw new Error("No se pudo cargar el item")
              const existing: Inventario = await res.json()
              setEditingItem(existing)
            } catch (err) {
              console.error("Error cargando item existente:", err)
              await showError("No se pudo abrir el item existente")
            }
          }}
        />
      )}

      {ajustePrecios && (
        <AjustePreciosInventarioDialog
          open={!!ajustePrecios}
          onOpenChange={(o) => { if (!o) setAjustePrecios(null) }}
          alcance={ajustePrecios.alcance}
          cargar={ajustePrecios.cargar}
          onAplicado={() => {
            setSelectedKeys([])
            setRefreshKey((k) => k + 1)
          }}
        />
      )}

      {showStockMinimo && (
        <StockMinimoDialog
          open={showStockMinimo}
          onOpenChange={setShowStockMinimo}
          onAplicado={() => setRefreshKey((k) => k + 1)}
        />
      )}

      {showUnificar && (
        <UnificarCategoriasDialog
          open={showUnificar}
          onOpenChange={setShowUnificar}
          grupos={categoriasParaUnificar}
          onUnificado={() => {
            mutateCategorias()
            setRefreshKey((k) => k + 1)
          }}
        />
      )}

      {consolidateGroup && (
        <ConsolidateDuplicatesDialog
          open={!!consolidateGroup}
          onOpenChange={(o) => { if (!o) setConsolidateGroup(null) }}
          group={consolidateGroup}
          onSuccess={() => {
            setConsolidateGroup(null)
            setRefreshKey(k => k + 1)
          }}
        />
      )}

      {showImport && (
        <ImportModal
          entityType="INVENTARIO"
          onClose={() => setShowImport(false)}
          onSuccess={() => {
            setRefreshKey(k => k + 1)
          }}
        />
      )}

      {movimientosItem && (
        <MovimientosHistorial
          open={!!movimientosItem}
          onOpenChange={(open) => { if (!open) setMovimientosItem(null) }}
          inventarioId={movimientosItem.id}
          inventarioNombre={movimientosItem.nombre}
        />
      )}

      {analyticsItem && (
        <InventarioAnalyticsModal
          open={!!analyticsItem}
          onOpenChange={(open) => { if (!open) setAnalyticsItem(null) }}
          inventarioId={analyticsItem.id}
          inventarioNombre={analyticsItem.nombre}
        />
      )}

      {transferirItem && (
        <TransferirStockDialog
          open={!!transferirItem}
          onOpenChange={(open) => { if (!open) setTransferirItem(null) }}
          inventarioId={transferirItem.id}
          inventarioNombre={transferirItem.nombre}
          onSuccess={() => setRefreshKey((k) => k + 1)}
        />
      )}

      {mermaItem && (
        <MermaDialog
          open={!!mermaItem}
          onOpenChange={(open) => { if (!open) setMermaItem(null) }}
          itemId={mermaItem.id}
          itemNombre={mermaItem.nombre}
          currentStock={mermaItem.stock}
          onSuccess={() => setRefreshKey((k) => k + 1)}
        />
      )}

      {auditItem && (
        <AuditHistorial
          open={!!auditItem}
          onOpenChange={(open) => { if (!open) setAuditItem(null) }}
          inventarioId={auditItem.id}
          inventarioNombre={auditItem.nombre}
        />
      )}

      {galeriaItem && (
        <GaleriaImagenes
          open={!!galeriaItem}
          onOpenChange={(open) => { if (!open) setGaleriaItem(null) }}
          inventarioId={galeriaItem.id}
          inventarioNombre={galeriaItem.nombre}
          onChange={() => setRefreshKey((k) => k + 1)}
        />
      )}

      {lotesItem && (
        <LotesDialog
          open={!!lotesItem}
          onOpenChange={(open) => { if (!open) setLotesItem(null) }}
          inventarioId={lotesItem.id}
          inventarioNombre={lotesItem.nombre}
          onSuccess={() => setRefreshKey((k) => k + 1)}
        />
      )}

      {seriesItem && (
        <SeriesDialog
          open={!!seriesItem}
          onOpenChange={(open) => { if (!open) setSeriesItem(null) }}
          inventarioId={seriesItem.id}
          inventarioNombre={seriesItem.nombre}
          onSuccess={() => setRefreshKey((k) => k + 1)}
        />
      )}

      <AgruparDialog
        open={!!agruparItems}
        items={agruparItems ?? []}
        onClose={() => setAgruparItems(null)}
        onAgrupado={() => {
          setAgruparItems(null)
          setSelectedKeys([])
          setRefreshKey((k) => k + 1)
        }}
      />

      {kitItem && (
        <KitDialog
          open={!!kitItem}
          onOpenChange={(open) => { if (!open) setKitItem(null) }}
          inventarioId={kitItem.id}
          inventarioNombre={kitItem.nombre}
          onSuccess={() => setRefreshKey((k) => k + 1)}
        />
      )}

      {labelItems && (
        <LabelsPrintDialog
          open={!!labelItems}
          onOpenChange={(open) => { if (!open) setLabelItems(null) }}
          items={labelItems.map(i => ({
            id: i.id,
            nombre: i.nombre,
            codigo: i.codigo,
            barcode: i.barcode,
            precioVenta: i.precioVenta,
          }))}
        />
      )}

      <BarcodeScanner
        open={showScanner}
        onOpenChange={setShowScanner}
        onResult={async (result) => {
          if (result.found && result.item) {
            setEditingItem(result.item)
            // Si matcheó por codigo y barcode está vacío, sugerir persistir EAN
            // para evitar fallback en próximos escaneos.
            if (result.matchedByCodigo && !result.item.barcode) {
              setPendingBarcode(result.code)
            } else {
              setPendingBarcode(null)
            }
            setShowForm(true)
          } else {
            const crear = await confirm({
              title: "Código no encontrado",
              description: `El código "${result.code}" no está en el inventario. ¿Crear un nuevo producto con este código de barras?`,
              confirmText: "Crear producto",
              cancelText: "Cancelar",
            })
            if (crear) {
              setEditingItem(null)
              setPendingBarcode(result.code)
              setShowForm(true)
            }
          }
        }}
      />

      {selectedKeys.length > 0 && viewMode === "list" && (
        <InventarioBulkBar
          selectedCount={selectedKeys.length}
          selectedIds={selectedKeys}
          umbralGeneral={umbralStockBajo}
          onAjustarPrecios={() => {
            const seleccion = items.filter((i) => selectedKeys.includes(i.id) && !i.deletedAt).map(aItemAjustable)
            setAjustePrecios({
              alcance: `${seleccion.length === 1 ? "el ítem seleccionado" : `los ${seleccion.length} ítems seleccionados`}`,
              cargar: () => Promise.resolve(seleccion),
            })
          }}
          categoriasDisponibles={categoriasDisponibles}
          proveedores={proveedoresActivos}
          onClear={() => setSelectedKeys([])}
          onSuccess={() => setRefreshKey((k) => k + 1)}
          onGenerateLabels={() => {
            const selected = items.filter((i) => selectedKeys.includes(i.id))
            if (selected.length > 0) setLabelItems(selected)
          }}
          onAgrupar={() => {
            const selected = items.filter((i) => selectedKeys.includes(i.id))
            if (selected.length > 1) setAgruparItems(selected)
          }}
        />
      )}

      {isLoading ? (
        <div className="space-y-3">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="rounded-lg border bg-card p-4 flex gap-4">
              <div className="h-4 bg-muted animate-pulse rounded w-1/6" />
              <div className="h-4 bg-muted animate-pulse rounded w-1/3" />
              <div className="h-4 bg-muted animate-pulse rounded w-1/6" />
              <div className="h-4 bg-muted animate-pulse rounded w-1/6" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <Package className="h-10 w-10 mx-auto text-muted-foreground mb-3" />
            {costoRevisar ? (
              <>
                <p className="font-semibold mb-1">No quedan costos por revisar</p>
                <p className="text-sm text-muted-foreground mb-4">Todos los ítems de este filtro tienen un costo cargado.</p>
              </>
            ) : filtrosActivos || debouncedSearch ? (
              <>
                <p className="font-semibold mb-1">No hay ítems con estos filtros</p>
                <p className="text-sm text-muted-foreground mb-4">Probá con otra búsqueda o quitá algún filtro.</p>
              </>
            ) : (
              <>
                <p className="font-semibold mb-1">Todavía no hay productos en el inventario</p>
                <p className="text-sm text-muted-foreground mb-4">Agregá tu primer producto para controlar stock y precios</p>
              </>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          {costoRevisar && viewMode === "list" && (
            <p className="text-sm text-muted-foreground">
              Estos ítems no tienen costo o tienen uno que no parece real (la venta es más de 20 veces el costo), y
              eso distorsiona el valor a costo y el margen. Tocá el costo para corregirlo: al guardarlo, el ítem sale
              de la lista.
            </p>
          )}
          {viewMode === "list" ? (
            <DataTable
              data={items}
              columns={listColumns}
              keyExtractor={(item) => item.id}
              compact
              sortKey={sortBy}
              sortDirection={sortOrder}
              onSort={handleSort}
              selectable
              selectedKeys={selectedKeys}
              onSelectionChange={setSelectedKeys}
              onRowClick={(item) => { setEditingItem(item); setShowForm(true) }}
              rowClassName={(item) => {
                const isArchived = !!item.deletedAt
                const sinStock = item.stock === 0
                return `${sinStock && !isArchived ? "bg-destructive/5" : ""} ${isArchived ? "opacity-50" : ""}`
              }}
              renderMobileCard={(item) => {
                const itemThreshold = item.stockMinimo ?? umbralStockBajo
                const esStockBajo = item.stock <= itemThreshold
                const sinStock = item.stock === 0
                // Sin costo visible no se publica margen (ver columna Margen).
                const margen = item.precioCompra === null ? null : item.precioVenta - item.precioCompra
                return (
                  // Dense card: name on top, price · margin · code on a single second line.
                  // -m-1 trims DataTable's p-4 mobile wrapper to an effective p-3.
                  <div className="-m-1 flex items-center gap-2.5">
                    <div className="h-10 w-10 shrink-0 rounded-md overflow-hidden bg-muted/50 flex items-center justify-center border">
                      <FotoInventario item={item} iconClassName="h-5 w-5 text-muted-foreground/50" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-sm leading-tight flex items-center gap-1.5">
                        <span className="truncate">{item.nombre}</span>
                        <ChipVariante item={item} />
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-sm min-w-0">
                        <span className="font-semibold shrink-0"><PrecioEnMoneda monto={item.precioVenta} moneda={item.moneda ?? null} /></span>
                        {margen !== null && margen > 0 && (
                          <span className="shrink-0 text-xs text-emerald-600 dark:text-emerald-400">+<PrecioEnMoneda monto={margen} moneda={item.moneda ?? null} /></span>
                        )}
                        {item.codigo && <span className="truncate text-xs text-muted-foreground">· {item.codigo}</span>}
                      </div>
                      {item.moneda && <EquivalenteLocal monto={item.precioVenta} moneda={item.moneda} />}
                    </div>
                    <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
                      {item.deletedAt ? (
                        <span className="text-sm font-bold tabular-nums">{item.stock}</span>
                      ) : (
                        <QuickStockAdjust
                          itemId={item.id}
                          currentStock={item.stock}
                          esStockBajo={esStockBajo}
                          sinStock={sinStock}
                          onAdjusted={() => setRefreshKey((k) => k + 1)}
                        />
                      )}
                    </div>
                  </div>
                )
              }}
              pagination={total > pageSize ? {
                page,
                pageSize,
                total,
                onPageChange: setPage,
                onPageSizeChange: (size) => { setPageSize(size); setPage(1) },
              } : undefined}
            />
          ) : (
            <>
              <ListaAnimada ids={items.map((x) => x.id)} className="grid gap-2 sm:gap-3 md:grid-cols-2 lg:grid-cols-3">
                {items.map((item) => {
                  const itemThreshold = item.stockMinimo ?? umbralStockBajo
                  const esStockBajo = item.stock <= itemThreshold
                  const sinStock = item.stock === 0
                  // Sin costo visible no se publica margen (ver columna Margen).
                  const margen = item.precioCompra === null ? null : item.precioVenta - item.precioCompra
                  const tipoNombre = tiposDispositivo.find((t) => t.codigo === item.tipoDispositivo)?.nombre || item.tipoDispositivo
                  const isArchived = !!item.deletedAt

                  return (
                    <Card
                      key={item.id}
                      className={`overflow-hidden cursor-pointer transition-shadow hover:shadow-md hover:border-primary/40 ${sinStock && !isArchived ? "border-destructive/30 bg-destructive/5" : ""} ${isArchived ? "opacity-50" : ""}`}
                      onClick={() => { setEditingItem(item); setShowForm(true) }}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault()
                          setEditingItem(item)
                          setShowForm(true)
                        }
                      }}
                    >
                      {/* Hero image */}
                      <div className="aspect-[16/9] max-sm:aspect-[3/1] w-full bg-muted/40 flex items-center justify-center border-b">
                        <FotoInventario item={item} iconClassName="h-10 w-10 text-muted-foreground/40" />
                      </div>
                      <CardContent className="p-4 max-sm:p-3">
                        {/* Row 1: Name + Actions */}
                        <div className="flex items-start justify-between gap-2 mb-2">
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-sm leading-tight truncate flex items-center gap-1.5">
                              <span className="truncate">{item.nombre}</span>
                              <ChipVariante item={item} />
                              {duplicateIds.has(item.id) && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    const group = duplicateGroupByItemId.get(item.id)
                                    if (group) setConsolidateGroup(group)
                                  }}
                                  className="shrink-0"
                                  title={duplicateGroupByItemId.has(item.id) ? "Clic para consolidar los duplicados detectados en esta página." : "Se repite con una variante. Para unirlos, primero desagrupala."}
                                >
                                  <Badge
                                    variant="outline"
                                    className="h-4 px-1 text-xs leading-none font-normal border-amber-500/60 text-amber-800 dark:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 cursor-pointer"
                                  >
                                    Duplicado
                                  </Badge>
                                </button>
                              )}
                            </div>
                            <div className="text-xs text-muted-foreground">{item.codigo}</div>
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0">
                            {isArchived ? (
                              <Badge variant="outline" className="text-xs px-1.5 py-0 h-5 text-muted-foreground">
                                Archivado
                              </Badge>
                            ) : (
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label="Editar"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setEditingItem(item)
                                  setShowForm(true)
                                }}
                              >
                                <Edit className="h-4 w-4" />
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="icon"
                              className="text-muted-foreground hover:text-destructive-text"
                              title="Eliminar"
                              aria-label="Eliminar"
                              onClick={(e) => { e.stopPropagation(); handleDelete(item.id, item.nombre) }}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>

                        {/* Row 2: Badges */}
                        <div className="flex items-center gap-1.5 mb-3">
                          <Badge variant="outline" className="text-xs px-1.5 py-0 h-5">
                            {tipoNombre}
                          </Badge>
                          <Badge variant="secondary" className="text-xs px-1.5 py-0 h-5">
                            {item.categoria}
                          </Badge>
                          {item.proveedor && (
                            <span className="text-xs text-muted-foreground truncate">{item.proveedor}</span>
                          )}
                          {item.ubicacion && (
                            <span className="flex items-center gap-0.5 text-xs text-muted-foreground truncate" title={item.ubicacion}>
                              <MapPin className="h-2.5 w-2.5" />
                              {item.ubicacion}
                            </span>
                          )}
                        </div>

                        {/* Row 3: Stock + Price grid. Sin la celda de Costo la
                            fila queda en dos columnas, no con un hueco. */}
                        <div className={`grid ${item.precioCompra !== null ? "grid-cols-3" : "grid-cols-2"} gap-2 rounded-lg bg-muted/50 p-2.5`}>
                          {/* Stock */}
                          <div className="text-center">
                            <div className="text-xs uppercase tracking-wider text-muted-foreground mb-0.5">Stock</div>
                            <div className={`text-lg font-bold leading-none ${
                              sinStock ? "text-destructive-text" : esStockBajo ? "text-amber-600" : "text-foreground"
                            }`}>
                              {item.stock}
                            </div>
                            {esStockBajo && !isArchived && (
                              <div className="flex items-center justify-center gap-0.5 mt-0.5">
                                <AlertCircle className="h-2.5 w-2.5 text-amber-600" />
                                <span className="text-xs text-amber-600 font-medium">
                                  {sinStock ? "Sin stock" : "Bajo"}
                                </span>
                              </div>
                            )}
                            {item.stockMinimo != null && !isArchived && (
                              <div className="flex items-center justify-center gap-0.5 mt-0.5">
                                <Settings2 className="h-2 w-2 text-muted-foreground" />
                                <span className="text-xs text-muted-foreground">mín: {item.stockMinimo}</span>
                              </div>
                            )}
                            {item.stockReservado > 0 && !isArchived && (
                              <div className="text-xs text-amber-600 dark:text-amber-400 mt-0.5">
                                {item.stockReservado} reserv. · {item.stock - item.stockReservado} disp.
                              </div>
                            )}
                          </div>
                          {/* Costo — oculto cuando el rol no puede verlo */}
                          {item.precioCompra !== null && (
                            <div className="text-center border-x border-border/50">
                              <div className="text-xs uppercase tracking-wider text-muted-foreground mb-0.5">Costo</div>
                              <div className="text-sm font-medium leading-none text-muted-foreground">
                                <PrecioEnMoneda monto={item.precioCompra} moneda={item.moneda ?? null} />
                              </div>
                            </div>
                          )}
                          {/* Venta */}
                          <div className="text-center">
                            <div className="text-xs uppercase tracking-wider text-muted-foreground mb-0.5">Venta</div>
                            <div className="text-sm font-bold leading-none">
                              <PrecioEnMoneda monto={item.precioVenta} moneda={item.moneda ?? null} />
                            </div>
                            {margen !== null && margen > 0 && (
                              <div className="text-xs text-emerald-600 font-medium mt-0.5">
                                +<PrecioEnMoneda monto={margen} moneda={item.moneda ?? null} />
                              </div>
                            )}
                            {item.moneda && <EquivalenteLocal monto={item.precioVenta} moneda={item.moneda} />}
                          </div>
                        </div>

                        {/* Row 4: Actions */}
                        <div className="flex justify-end gap-1 mt-2">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 text-xs px-2 text-muted-foreground hover:text-foreground"
                            onClick={(e) => { e.stopPropagation(); setAnalyticsItem({ id: item.id, nombre: item.nombre }) }}
                          >
                            <TrendingUp className="mr-1 h-3 w-3" />
                            Analytics
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 text-xs px-2 text-muted-foreground hover:text-foreground"
                            onClick={(e) => { e.stopPropagation(); setMovimientosItem({ id: item.id, nombre: item.nombre }) }}
                          >
                            <History className="mr-1 h-3 w-3" />
                            Movimientos
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  )
                })}
              </ListaAnimada>
              {total > pageSize && (
                <div className="mt-3 sm:mt-4">
                  <DataTablePagination
                    page={page}
                    pageSize={pageSize}
                    total={total}
                    dataLength={items.length}
                    onPageChange={setPage}
                    onPageSizeChange={(size) => {
                      setPageSize(size)
                      setPage(1)
                    }}
                  />
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
    </PullToRefresh>
  )
}
