"use client"

import { useState, useEffect, useRef, useCallback, useMemo, forwardRef, useImperativeHandle } from "react"
import { Input } from "@/components/ui/input"
import { MoneyInput } from "@/components/ui/money-input"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Search, Package, Layers, Plus, Barcode, PenLine, X, ScanLine, MapPin } from "lucide-react"
import type { InventarioResult } from "./pos-types"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { AvisoFallo } from "@/components/ventas/aviso-fallo"
import { leerApi, pedirApi } from "@/lib/pedir-api"
import { agruparResultados } from "@/lib/pos-agrupar"
import { PosVariantesSheet, type GrupoAbierto } from "./pos-variantes-sheet"
import { PrecioEnMoneda } from "@/components/moneda/precio-en-moneda"
import { cn } from "@/lib/utils"
import { AroCarga } from "@/components/ui/spinner"

interface ManualProduct {
  nombre: string
  precioUnitario: number
  costo?: number
}

/** The sucursal a POS sale will actually draw stock from — resolved server-side. */
export interface VentaSucursalInfo {
  id: string | null
  nombre: string | null
  /**
   * True when the sale spans the WHOLE org even though the selector shows a
   * concrete sucursal: la elegida no tiene depósito principal y el RPC drena de
   * cualquiera. `nombre` viene vacío justamente en ese estado (no hay una sola
   * sucursal que nombrar sin mentir), así que este es el único dato que le
   * permite al POS explicar la diferencia entre el chip y la grilla.
   */
  alcanceOrg: boolean
}

/**
 * Qué pasó con lo escrito al apretar Enter. En "desconocida" y "error" el aviso ya se mostró;
 * "varios" lo avisa el buscador, que tiene la lista a la vista.
 */
export type ResultadoLectura = "resuelta" | "varios" | "desconocida" | "error"

interface PosProductSearchProps {
  onAddProduct: (product: InventarioResult) => void
  /** Enter en el buscador: resuelve lo escrito como código (así escribe el lector) y lo agrega. */
  onEnter?: (texto: string) => Promise<ResultadoLectura>
  onAddManualProduct: (product: ManualProduct) => void
  onOpenScanner?: () => void
  scanSuccess?: { nombre: string } | null
  /** Reports the sale's resolved sucursal once, from the initial products load. */
  onVentaSucursal?: (info: VentaSucursalInfo) => void
  /** Groups the variants of one product into a single card (default). False lists every variant on its own. */
  agruparVariantes?: boolean
  /** Why a product priced in a foreign currency cannot be sold now (null = it can). */
  noVendible?: (product: InventarioResult) => string | null
}

/** Reads the X-Venta-* headers set by search/route.ts under scope=venta. */
function readVentaSucursalHeaders(res: Response): VentaSucursalInfo {
  const nombreRaw = res.headers?.get("X-Venta-Sucursal-Nombre")
  return {
    id: res.headers?.get("X-Venta-Sucursal-Id") || null,
    nombre: nombreRaw ? decodeURIComponent(nombreRaw) : null,
    alcanceOrg: res.headers?.get("X-Venta-Alcance") === "org",
  }
}

export interface PosProductSearchRef {
  focusSearch: () => void
  /** Abre el formulario de producto manual (sin inventario). */
  openManual: () => void
}

// ─── Cross-sucursal stock popover ───────────────────────────────────────────

interface DepositoStockRow {
  depositoId: string
  depositoNombre: string
  sucursalNombre: string | null
  stock: number
  disponible: number
}

interface StockOtrasSucursalesProps {
  inventarioId: string
  productName: string
}

function StockOtrasSucursales({ inventarioId, productName }: StockOtrasSucursalesProps) {
  const [rows, setRows] = useState<DepositoStockRow[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [fallo, setFallo] = useState(false)
  const [open, setOpen] = useState(false)

  const loadStock = useCallback(async () => {
    if (rows !== null) return // already loaded
    setLoading(true)
    setFallo(false)
    try {
      const json = await leerApi(`/api/inventario/${inventarioId}/depositos`)
      setRows((json.data || []) as DepositoStockRow[])
    } catch {
      setFallo(true)
    } finally {
      setLoading(false)
    }
  }, [inventarioId, rows])

  const handleOpen = (isOpen: boolean) => {
    setOpen(isOpen)
    if (isOpen) loadStock()
  }

  return (
    <Popover open={open} onOpenChange={handleOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
          }}
          className="absolute top-2 right-2 flex items-center gap-0.5 rounded px-1 py-0.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors z-10"
          title="Ver stock en otras sucursales"
          aria-label="Ver stock en otras sucursales"
        >
          <MapPin className="h-3 w-3" />
          <span className="hidden sm:inline">Otras</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        className="w-72 p-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-2">
          <p className="text-xs font-semibold truncate">{productName}</p>
          <p className="text-xs text-muted-foreground">Stock por sucursal / depósito</p>
          {loading ? (
            <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
              <AroCarga className="h-3.5 w-3.5" />
              Cargando...
            </div>
          ) : fallo ? (
            <AvisoFallo onReintentar={loadStock} className="text-xs">No pudimos leer el stock.</AvisoFallo>
          ) : !rows || rows.length === 0 ? (
            <p className="text-xs text-muted-foreground py-2">Sin datos de stock por depósito.</p>
          ) : (
            <div className="space-y-1">
              {rows.map((row) => (
                <div
                  key={row.depositoId}
                  className="flex items-center justify-between text-xs py-1 border-b border-border/50 last:border-0"
                >
                  <div className="min-w-0">
                    <span className="font-medium truncate block">
                      {row.sucursalNombre ?? row.depositoNombre}
                    </span>
                    {row.sucursalNombre && (
                      <span className="text-xs text-muted-foreground block truncate">
                        {row.depositoNombre}
                      </span>
                    )}
                  </div>
                  <span
                    className={`ml-2 shrink-0 font-semibold tabular-nums ${
                      row.disponible > 0 ? "text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    {row.disponible}
                  </span>
                </div>
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground pt-1">
            Solo lectura — para transferir usá el módulo de transferencias.
          </p>
        </div>
      </PopoverContent>
    </Popover>
  )
}

// ─── Main component ──────────────────────────────────────────────────────────

export const PosProductSearch = forwardRef<PosProductSearchRef, PosProductSearchProps>(
  function PosProductSearch({ onAddProduct, onEnter, onAddManualProduct, onOpenScanner, scanSuccess, onVentaSucursal, agruparVariantes = true, noVendible }, ref) {
    const inputRef = useRef<HTMLInputElement>(null)
    const manualNameRef = useRef<HTMLInputElement>(null)
    const manualPriceRef = useRef<HTMLInputElement>(null)
    const [query, setQuery] = useState("")
    const [results, setResults] = useState<InventarioResult[]>([])
    const [loading, setLoading] = useState(false)
    const [recentProducts, setRecentProducts] = useState<InventarioResult[]>([])
    const [initialLoad, setInitialLoad] = useState(true)
    // Se incrementa en cada revalidacion que trajo datos nuevos. La busqueda
    // activa depende de este contador para volver a correr — ver el efecto del
    // debounce mas abajo.
    const [revalidacion, setRevalidacion] = useState(0)
    // El montaje y la revalidación escriben las MISMAS dos cosas
    // (`recentProducts` y el indicador) con pedidos idénticos que pueden estar
    // en vuelo a la vez: `ultima` arranca en 0, así que un `focus` apenas
    // montado pasa el throttle de inmediato. Sin este orden gana el que llega
    // último y no el que se pidió último — y cuando el lento es el del montaje,
    // la grilla vuelve a la sucursal anterior sin ningún evento posterior que
    // lo corrija.
    const pedidoCatalogo = useRef(0)
    const catalogoAplicado = useRef(0)
    // Sin esto, un error se veía como "Sin productos" o "Sin resultados".
    const [falloInicial, setFalloInicial] = useState<unknown>(null)
    const [falloBusqueda, setFalloBusqueda] = useState<unknown>(null)
    const [intentoInicial, setIntentoInicial] = useState(0)
    const [intentoBusqueda, setIntentoBusqueda] = useState(0)
    const [showManualForm, setShowManualForm] = useState(false)
    const [grupoAbierto, setGrupoAbierto] = useState<GrupoAbierto | null>(null)
    const [manualNombre, setManualNombre] = useState("")
    const [manualPrecio, setManualPrecio] = useState<number | null>(null)
    const [manualCosto, setManualCosto] = useState<number | null>(null)

    // Load initial/popular products. scope=venta keeps stock consistent with what
    // a sale can actually decrement (see app/api/inventario/search/route.ts);
    // ventaInfo=true also resolves the sucursal name for the "selling from"
    // indicator — asked for only here, since this fetch always runs on mount and
    // it is the only one whose response headers are read.
    //
    // PosProductSearch is mounted twice (desktop + mobile), so two of these run
    // per POS load and both report into the same parent state. Only an `ok`
    // response is reported: an error body still parses as JSON and would carry
    // no X-Venta-Sucursal-* headers, so reporting it would clear the sucursal
    // the other mount already resolved. A resolved-but-empty header is a real
    // answer (drain mode / fail-closed, "hide the indicator") and is reported.
    useEffect(() => {
      const loadInitial = async () => {
        const pedido = ++pedidoCatalogo.current
        try {
          const res = await pedirApi(
            "/api/inventario/search?q=&limit=20&scope=venta&ventaInfo=true",
            undefined,
            "No pudimos cargar los productos."
          )
          const data = await res.json()
          setFalloInicial(null)
          // Ver `pedidoCatalogo`: una revalidación que ya llegó describe una
          // sucursal más nueva que la de este response.
          if (pedido < catalogoAplicado.current) return
          catalogoAplicado.current = pedido
          if (Array.isArray(data)) {
            setRecentProducts(data)
          }
          onVentaSucursal?.(readVentaSucursalHeaders(res))
        } catch (err) {
          setFalloInicial(err)
        } finally {
          setInitialLoad(false)
        }
      }
      loadInitial()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [intentoInicial])

    // Revalidación al volver a la pestaña.
    //
    // La cookie de sucursal activa la comparten TODAS las pestañas, pero solo la
    // que hace el cambio recarga. Sin esto, un ADMIN con el POS abierto en la
    // pestaña 1 que cambia de sucursal en la pestaña 2 sigue leyendo "Vendiendo
    // desde: <sucursal vieja>" mientras /api/ventas atribuye y descuenta de la
    // nueva: el indicador pasa de informar a desinformar, que es justo lo que
    // `derivarLecturaVenta` evita ocultándolo cuando no puede afirmar de dónde
    // sale el stock.
    //
    // Se revalida, NO se recarga: el cambio lo hizo otra pestaña y acá puede
    // haber un carrito a medio armar que el operador no pidió perder.
    //
    // Se refresca el indicador Y la grilla, con el mismo pedido que el montaje.
    // Traer solo los headers haría que la pantalla mienta MÁS fuerte: el título
    // diría "Vendiendo desde: Sucursal Nueva" mientras `recentProducts` —lo que
    // se ve con el buscador vacío— sigue listando el catálogo y el stock por
    // depósito de la sucursal anterior, y esas filas se pueden clickear al
    // carrito. El listado ya venía en el mismo response: descartarlo no ahorra
    // un request, solo deja la mitad de la pantalla desactualizada.
    //
    // Con texto en el buscador la grilla visible NO es `recentProducts` sino
    // `results`, que sale de otro request: por eso la revalidación además
    // incrementa `revalidacion`, y el efecto del debounce vuelve a correr la
    // búsqueda activa contra la sucursal nueva. Se re-consulta en vez de
    // vaciar `results` porque vaciar cambia una grilla desactualizada por una
    // vacía que contradice el "N resultados" de arriba y obliga a re-tipear;
    // re-consultar deja un solo lugar dueño de qué significa `results`.
    useEffect(() => {
      let cancelado = false
      // `focus` y `visibilitychange` llegan juntos al volver a la pestaña (y
      // varias veces al volver de un diálogo del sistema): sin esta ventana,
      // cada vuelta cuesta varias consultas por cada montaje del buscador.
      let ultima = 0
      const MIN_ENTRE_REVALIDACIONES = 5000

      const revalidar = async () => {
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return
        const ahora = Date.now()
        if (ahora - ultima < MIN_ENTRE_REVALIDACIONES) return
        ultima = ahora
        const pedido = ++pedidoCatalogo.current
        try {
          const res = await fetch("/api/inventario/search?q=&limit=20&scope=venta&ventaInfo=true")
          // Mismo criterio que el montaje: un error también parsea como JSON y
          // no trae headers, así que reportarlo apagaría un indicador que ya
          // estaba bien resuelto y vaciaría la grilla. Se sale ANTES de tomar
          // el turno: una revalidación que no escribió nada no tiene por qué
          // descartar a la que venía en camino.
          if (cancelado || !res.ok) return
          const data = await res.json()
          if (pedido < catalogoAplicado.current) return
          catalogoAplicado.current = pedido
          if (Array.isArray(data)) {
            setRecentProducts(data)
            setFalloInicial(null)
          }
          onVentaSucursal?.(readVentaSucursalHeaders(res))
          // Solo con una revalidación que trajo datos: una que falló no tiene
          // por qué hacer parpadear la búsqueda activa.
          setRevalidacion((n) => n + 1)
        } catch {
          // Sin red se conserva lo último resuelto.
        }
      }

      window.addEventListener("focus", revalidar)
      document.addEventListener("visibilitychange", revalidar)
      return () => {
        cancelado = true
        window.removeEventListener("focus", revalidar)
        document.removeEventListener("visibilitychange", revalidar)
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // Debounced search.
    //
    // Depende también de `revalidacion`: al volver a la pestaña, la sucursal
    // activa puede ser otra, y los resultados en pantalla son los de la
    // anterior. `cancelado` hace que solo escriba la corrida vigente — sin él,
    // el request de la sucursal vieja que quedó en vuelo puede llegar último y
    // pisar el de la nueva.
    useEffect(() => {
      setFalloBusqueda(null)
      if (!query.trim()) {
        setResults([])
        return
      }

      let cancelado = false
      const timer = setTimeout(async () => {
        setLoading(true)
        try {
          const data = await leerApi(`/api/inventario/search?q=${encodeURIComponent(query)}&limit=20&scope=venta`)
          if (!cancelado) setResults(Array.isArray(data) ? data : [])
        } catch (err) {
          if (!cancelado) {
            setResults([])
            setFalloBusqueda(err)
          }
        } finally {
          if (!cancelado) setLoading(false)
        }
      }, 200)

      return () => {
        cancelado = true
        clearTimeout(timer)
      }
    }, [query, revalidacion, intentoBusqueda])

    // Cambia con cada tecla: dice si lo que hay escrito sigue siendo lo que se mandó a resolver.
    const edicion = useRef(0)

    const handleAdd = useCallback((product: InventarioResult) => {
      edicion.current++
      onAddProduct(product)
      setQuery("")
      setResults([])
      inputRef.current?.focus()
    }, [onAddProduct])

    const handleAddManual = useCallback(() => {
      const nombre = manualNombre.trim()
      const precio = manualPrecio ?? 0
      if (!nombre || !(precio > 0)) return
      onAddManualProduct({
        nombre,
        precioUnitario: precio,
        costo: manualCosto ?? undefined,
      })
      setManualNombre("")
      setManualPrecio(null)
      setManualCosto(null)
      setShowManualForm(false)
      setQuery("")
      setResults([])
      inputRef.current?.focus()
    }, [manualNombre, manualPrecio, manualCosto, onAddManualProduct])

    const openManualForm = useCallback(() => {
      setShowManualForm(true)
      setManualNombre("")
      setManualPrecio(null)
      setManualCosto(null)
      setTimeout(() => manualNameRef.current?.focus(), 100)
    }, [])

    useImperativeHandle(ref, () => ({
      focusSearch: () => {
        inputRef.current?.focus()
        inputRef.current?.select()
      },
      openManual: openManualForm,
    }), [openManualForm])

    const enCurso = useRef<number | null>(null)
    const [resolviendo, setResolviendo] = useState(false)
    const [sinCodigoExacto, setSinCodigoExacto] = useState<string | null>(null)

    // El lector escribe el código y manda Enter antes de que vuelva cualquier búsqueda, así que
    // se resuelve lo escrito y no los resultados en pantalla (que pueden ser de otro texto).
    const handleKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key !== "Enter" || !onEnter) return
      e.preventDefault()
      const texto = e.currentTarget.value.trim()
      const pedida = edicion.current
      // Hay lectores que mandan dos Enter por lectura.
      if (!texto || enCurso.current === pedida) return
      enCurso.current = pedida
      // Queda seleccionado: la próxima lectura lo reemplaza en vez de escribirse atrás.
      e.currentTarget.select()
      setSinCodigoExacto(null)
      setResolviendo(true)
      const resultado = await onEnter(texto)
      if (enCurso.current === pedida) {
        enCurso.current = null
        setResolviendo(false)
      }
      // Ya se está escribiendo otra cosa: no se toca.
      if (edicion.current !== pedida) return
      if (resultado === "resuelta") {
        edicion.current++
        setQuery("")
        setResults([])
      } else if (resultado === "varios") {
        setSinCodigoExacto(texto)
      }
    }

    const fallo = query.trim() ? falloBusqueda : falloInicial
    const displayProducts = query.trim() ? results : recentProducts
    const tarjetas = useMemo(
      () => agruparResultados(displayProducts, { agrupar: agruparVariantes }),
      [displayProducts, agruparVariantes]
    )

    return (
      <div className="flex flex-col h-full">
        {/* Search bar + Manual button */}
        <div className="p-3 border-b bg-background sticky top-0 z-10 space-y-2">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={inputRef}
                type="search"
                value={query}
                onChange={(e) => {
                  edicion.current++
                  setSinCodigoExacto(null)
                  setQuery(e.target.value)
                }}
                onKeyDown={handleKeyDown}
                aria-label="Buscar producto o escanear código"
                placeholder="Buscar producto o escanear código..."
                className="pl-10 pr-10 h-12 text-base sm:text-lg"
                autoFocus
              />
              {(loading || resolviendo) && (
                <AroCarga className="absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
              )}
              {!loading && !resolviendo && query && (
                <Barcode className="absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground/40" />
              )}
            </div>
            {/* Scan barcode button (manual trigger — useful on touch/mobile) */}
            {onOpenScanner && (
              <Button
                variant="outline"
                className="h-12 shrink-0 gap-1.5 px-3"
                onClick={onOpenScanner}
                title="Escanear código de barras"
              >
                <ScanLine className="h-4 w-4" />
                <span className="hidden sm:inline text-sm">Escanear</span>
              </Button>
            )}
            {/* Always-visible manual product button */}
            <Button
              variant={showManualForm ? "default" : "outline"}
              className="h-12 shrink-0 gap-1.5 px-3"
              onClick={() => {
                if (showManualForm) {
                  setShowManualForm(false)
                } else {
                  openManualForm()
                }
              }}
              title="Agregar producto manual (sin inventario)"
            >
              <PenLine className="h-4 w-4" />
              <span className="hidden sm:inline text-sm">Manual</span>
            </Button>
          </div>
          {/* Item 5: scan feedback — brief green flash when barcode adds a product */}
          {scanSuccess && (
            <div className="flex items-center gap-1.5 px-1 py-1 rounded-md bg-success/10 border border-success/20 text-success-text text-xs font-medium animate-in fade-in slide-in-from-top-1 duration-150">
              <span className="text-success-text">✓</span>
              <span className="truncate">{scanSuccess.nombre}</span>
            </div>
          )}
          {!query.trim() && !showManualForm && (
            <p className="text-xs text-muted-foreground px-1">
              Productos disponibles en stock
            </p>
          )}
          {sinCodigoExacto !== null && (
            <p role="status" className="px-1 text-xs font-medium text-warning-text">
              Ningún producto tiene el código “{sinCodigoExacto}”. Elegí uno de la lista.
            </p>
          )}
          {query.trim() && !loading && !showManualForm && !fallo && (
            <p className="text-xs text-muted-foreground px-1">
              {results.length} resultado{results.length !== 1 ? "s" : ""}
              {results.length === 1 && " — Enter para agregar"}
            </p>
          )}
        </div>

        {/* Manual product form - slides in above grid */}
        {showManualForm && (
          <div className="border-b bg-muted/30 p-3">
            <div className="max-w-lg mx-auto space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium">Producto manual (sin inventario)</p>
                <IconButton
                  label="Cerrar producto manual"
                  variant="ghost"
                  className="h-7 w-7"
                  onClick={() => setShowManualForm(false)}
                >
                  <X className="h-4 w-4" />
                </IconButton>
              </div>
              <div className="flex gap-2">
                <div className="flex-1">
                  <Input
                    ref={manualNameRef}
                    value={manualNombre}
                    onChange={(e) => setManualNombre(e.target.value)}
                    aria-label="Descripción del producto"
                    placeholder="Descripción del producto"
                    className="h-11"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        manualPriceRef.current?.focus()
                      }
                    }}
                  />
                </div>
                <div className="w-28">
                  <MoneyInput
                    ref={manualPriceRef}
                    value={manualPrecio}
                    onValueChange={(v) => setManualPrecio(v)}
                    placeholder="Precio"
                    aria-label="Precio"
                    className="h-11 text-base font-medium"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        handleAddManual()
                      }
                    }}
                  />
                </div>
                <div className="w-24">
                  <MoneyInput
                    value={manualCosto}
                    onValueChange={(v) => setManualCosto(v)}
                    placeholder="Costo"
                    aria-label="Costo"
                    className="h-11 text-sm"
                    title="Costo (opcional) — para margen correcto en reportes"
                  />
                </div>
                <Button
                  className="h-11 px-4"
                  onClick={handleAddManual}
                  disabled={!manualNombre.trim() || !((manualPrecio ?? 0) > 0)}
                >
                  <Plus className="h-4 w-4 sm:mr-1.5" />
                  <span className="sr-only sm:not-sr-only">Agregar</span>
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Product grid */}
        <div className="flex-1 overflow-y-auto p-3 max-h-[70dvh] lg:max-h-none">
          {initialLoad ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
              {[...Array(8)].map((_, i) => (
                <div key={i} className="h-24 rounded-lg bg-muted animate-pulse" />
              ))}
            </div>
          ) : tarjetas.length === 0 && fallo ? (
            <ErrorDeCarga
              que="los productos"
              error={fallo}
              onReintentar={() =>
                query.trim() ? setIntentoBusqueda((n) => n + 1) : setIntentoInicial((n) => n + 1)
              }
            />
          ) : tarjetas.length === 0 ? (
            <EmptyState
              icon={Package}
              title={query.trim() ? "Sin resultados" : "Sin productos"}
              description={query.trim() ? "No se encontraron productos en inventario" : "Sin productos en inventario"}
              variant="search"
              action={query.trim() && !loading && !showManualForm ? { label: "Agregar manualmente", onClick: openManualForm } : undefined}
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-2 pb-20 lg:pb-0">
              {tarjetas.map((tarjeta) => {
                if (tarjeta.tipo === "grupo") {
                  // "desde" solo si todas las variantes tienen precio en la misma moneda.
                  const monedaGrupo = tarjeta.miembros[0]?.moneda ?? null
                  const mismaMoneda = tarjeta.miembros.every((m) => (m.moneda ?? null) === monedaGrupo)
                  return (
                    <button
                      key={`grupo-${tarjeta.grupoId}`}
                      type="button"
                      onClick={() => setGrupoAbierto({ grupoId: tarjeta.grupoId, nombre: tarjeta.nombre })}
                      className="group relative flex flex-col items-start rounded-xl border bg-card p-3 text-left transition-all hover:border-primary hover:shadow-md active:scale-[0.97] min-h-[5.5rem]"
                    >
                      <div className="flex items-center gap-1.5 mb-1">
                        <Layers className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        <span className="text-xs font-medium text-muted-foreground">Variantes</span>
                      </div>
                      <span className="text-sm font-medium line-clamp-2 leading-tight mb-auto">{tarjeta.nombre}</span>
                      <span className="mt-2 text-sm font-bold text-primary">
                        {`${tarjeta.cantidad} variantes`}
                        {mismaMoneda && (
                          <>
                            {" · desde "}
                            <PrecioEnMoneda monto={tarjeta.desde} moneda={monedaGrupo} />
                          </>
                        )}
                      </span>
                    </button>
                  )
                }
                const product = tarjeta.producto
                const motivoNoVendible = noVendible?.(product) ?? null
                return (
                // The stock popover button sits next to (over) the card, not
                // inside it: a <button> inside a <button> is invalid HTML and
                // touch devices may route the tap to the wrong one.
                <div key={product.id} className="relative flex">
                <button
                  type="button"
                  disabled={motivoNoVendible !== null}
                  onClick={() => handleAdd(product)}
                  className={cn(
                    "group relative flex w-full flex-col items-start rounded-xl border bg-card p-3 sm:p-3 text-left transition-all hover:border-primary hover:shadow-md active:scale-[0.97] min-h-[5.5rem]",
                    motivoNoVendible !== null && "cursor-not-allowed bg-muted/40 hover:border-border hover:shadow-none active:scale-100"
                  )}
                >

                  <div className="flex items-center gap-1.5 mb-1">
                    <Package className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    <span className="text-xs font-mono text-muted-foreground truncate">
                      {product.codigo}
                    </span>
                  </div>
                  <span className="text-sm font-medium line-clamp-2 leading-tight mb-auto">
                    {product.nombre}
                  </span>
                  <div className="flex items-center justify-between w-full mt-2">
                    <span className={cn("text-sm sm:text-base font-bold", motivoNoVendible !== null ? "text-muted-foreground" : "text-primary")}>
                      <PrecioEnMoneda monto={product.precioVenta} moneda={product.moneda ?? null} />
                    </span>
                    <span className={`text-xs font-medium px-1.5 py-0.5 rounded ${
                      product.stock <= 3
                        ? "bg-destructive/10 text-destructive-text"
                        : "bg-muted text-muted-foreground"
                    }`}>
                      Stock: {product.stock}
                    </span>
                  </div>
                  {motivoNoVendible !== null && (
                    <span className="mt-1 text-xs text-muted-foreground">{motivoNoVendible}</span>
                  )}
                  {/* Quick add overlay - desktop only */}
                  {motivoNoVendible === null && (
                  <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-primary/5 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none hidden sm:flex">
                    <div className="bg-primary text-primary-foreground rounded-full p-1.5">
                      <Plus className="h-4 w-4" />
                    </div>
                  </div>
                  )}
                </button>
                {/* Cross-sucursal stock popover — read only, no add-to-cart */}
                <StockOtrasSucursales
                  inventarioId={product.id}
                  productName={product.nombre}
                />
                </div>
                )
              })}
            </div>
          )}
        </div>
        <PosVariantesSheet grupo={grupoAbierto} onClose={() => setGrupoAbierto(null)} onAdd={handleAdd} devolverFoco={() => inputRef.current?.focus()} noVendible={noVendible} />
      </div>
    )
  }
)
