"use client"

import { useState, useRef, useEffect, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { MoneyInput } from "@/components/ui/money-input"
import { Badge } from "@/components/ui/badge"
import {
  Trash2,
  Minus,
  Plus,
  User,
  Search,
  ShoppingCart,
  CreditCard,
  Pause,
  RotateCcw,
  X,
  ChevronDown,
  ChevronUp,
  Shield,
  WifiOff,
  Pencil,
  Store,
} from "lucide-react"
import { AvisoFallo } from "@/components/ventas/aviso-fallo"
import { leerApi } from "@/lib/pedir-api"
import { cn } from "@/lib/utils"
import { useCurrency } from "@/contexts/currency-context"
import { lineasIva } from "@/lib/ventas/lineas-iva"
import { autoSelectSeries, computeVentaTotals } from "./pos-types"
import { TipoPrecioBadge } from "@/components/clientes/tipo-precio-badge"
import { descuentoClientePct } from "@/lib/precios"
import type { PosCartItem, PosCliente, SerieDisponible, DescuentoConfig, TipoDescuento, FiscalConfig } from "./pos-types"
import { EmptyState } from "@/components/ui/empty-state"
import { TotalRow } from "@/components/pos/total-row"
import { formatDivisa } from "@/lib/currency/formato-divisa"
import { parseCantidad } from "@/lib/parse-money"

interface PosCartProps {
  items: PosCartItem[]
  cliente: PosCliente
  onUpdateQuantity: (lineId: string, delta: number) => void
  onRemoveItem: (lineId: string) => void
  onSetGarantia: (lineId: string, dias: number) => void
  onSetSerieIds: (lineId: string, serieIds: string[]) => void
  /** `descuentoPct`: % del cliente elegido si es mayorista (sin él, 0). */
  onSetCliente: (cliente: PosCliente, descuentoPct?: number) => void
  onCheckout: () => void
  /** When set, the checkout button is disabled and shows this reason (e.g. offline). */
  checkoutDisabledReason?: string
  onHoldSale: () => void
  onRecallSale: () => void
  onClearCart: () => void
  heldCount: number
  showClienteSearch: boolean
  onToggleClienteSearch: () => void
  descuentoGlobal: DescuentoConfig | null
  descuentoMotivo: string
  onSetItemDescuento: (lineId: string, d: { tipo: TipoDescuento; valor: number }) => void
  onSetDescuentoGlobal: (d: DescuentoConfig | null) => void
  onSetDescuentoMotivo: (m: string) => void
  /** In a foreign-currency line the price is the origin one, in its currency (the terminal reconverts it). */
  onSetPrecio: (lineId: string, precio: number) => void
  /** Exchange-rate chip shown above the cart (the terminal decides when). */
  chipCotizacion?: ReactNode
  fiscal?: FiscalConfig | null
  /** Sucursal the sale will actually draw stock from, when resolved (see pos-terminal.tsx). */
  ventaSucursalNombre?: string | null
  /**
   * True when the sale spans the whole org despite a concrete sucursal being
   * selected — see derivarAvisoAlcanceOrg in lib/sucursal.ts. Mutually
   * exclusive with a resolved `ventaSucursalNombre`: in this state there is no
   * single sucursal to name.
   */
  ventaAlcanceOrg?: boolean
}

interface ClienteResult {
  id: string
  nombre: string
  telefono: string
  tipoPrecio?: string | null
  descuentoPct?: number | null
}

export function PosCart({
  items,
  cliente,
  onUpdateQuantity,
  onRemoveItem,
  onSetGarantia,
  onSetSerieIds,
  onSetCliente,
  onCheckout,
  checkoutDisabledReason,
  onHoldSale,
  onRecallSale,
  onClearCart,
  heldCount,
  showClienteSearch,
  onToggleClienteSearch,
  descuentoGlobal,
  descuentoMotivo,
  onSetItemDescuento,
  onSetDescuentoGlobal,
  onSetDescuentoMotivo,
  onSetPrecio,
  chipCotizacion,
  fiscal,
  ventaSucursalNombre = null,
  ventaAlcanceOrg = false,
}: PosCartProps) {
  const { formatPrice } = useCurrency()
  // No gating here on purpose: whether this indicator disambiguates anything
  // depends on the httpOnly sucursal cookie and the org's sucursal count, neither
  // of which the browser can see. The server sends a name only when it is worth
  // showing (resolverIndicadorVenta in lib/sucursal.ts), so a name is the signal.
  const showVentaSucursal = !!ventaSucursalNombre
  const [clienteQuery, setClienteQuery] = useState("")
  const [clienteResults, setClienteResults] = useState<ClienteResult[]>([])
  const [clienteFallo, setClienteFallo] = useState(false)
  const [clienteIntento, setClienteIntento] = useState(0)
  const [clienteLoading, setClienteLoading] = useState(false)
  const [editingQtyId, setEditingQtyId] = useState<string | null>(null)
  // Mobile/app: the global-discount controls stay folded so the item list keeps
  // the screen. They open on demand, and always while a discount is applied.
  const [descuentoMovilAbierto, setDescuentoMovilAbierto] = useState(false)
  const [editingQtyValue, setEditingQtyValue] = useState("")
  const [expandedItem, setExpandedItem] = useState<string | null>(null)
  const [garantiaDraft, setGarantiaDraft] = useState<string>("")
  const [seriesDisp, setSeriesDisp] = useState<Record<string, SerieDisponible[]>>({})
  const [seriesFallo, setSeriesFallo] = useState<string | null>(null)
  const [seriesIntento, setSeriesIntento] = useState(0)
  const [seriesLoading, setSeriesLoading] = useState<string | null>(null)
  // Per-item discount drafts (tipo toggle + value input)
  const [itemDescTipo, setItemDescTipo] = useState<Record<string, TipoDescuento>>({})
  const clienteInputRef = useRef<HTMLInputElement>(null)

  // Global discount local draft state
  const [globalDescTipo, setGlobalDescTipo] = useState<TipoDescuento>(descuentoGlobal?.tipo ?? "PORCENTAJE")
  const [globalDescValor, setGlobalDescValor] = useState<number | null>(descuentoGlobal ? descuentoGlobal.valor : null)

  // Último valor que ESTE componente subió al padre (null incluido). Se usa
  // para distinguir un cambio externo real de `descuentoGlobal` (venta
  // completada, vaciar carrito, F2) de la vuelta como prop de algo que el
  // propio cajero acaba de tipear.
  // "Recuperar apartado" NO es un caso de restaurar el descuento del
  // apartado: `recallSale` pisa `descuentoGlobal` a `null` sin condición y
  // `HeldSale` ni siquiera lo persiste, así que llega acá como un reset más
  // (mismo camino que vaciar carrito), no como un valor externo distinto.
  const lastEmittedDescuentoRef = useRef<DescuentoConfig | null>(descuentoGlobal)

  const emitDescuentoGlobal = (d: DescuentoConfig | null) => {
    lastEmittedDescuentoRef.current = d
    onSetDescuentoGlobal(d)
  }

  // Resincroniza el draft cuando el padre cambia `descuentoGlobal` desde
  // afuera (venta completada, vaciar carrito): sin esto, el toggle %/$ y el
  // valor quedaban mostrando el descuento del cliente anterior hasta que
  // alguien tocaba el campo, y ahí reaplicaba ese descuento viejo sobre la
  // venta nueva.
  // No alcanza con comparar el prop entrante contra el draft actual: cada
  // tecla que el cajero tipea sube un `descuentoGlobal` NUEVO (por ejemplo
  // `null` al borrar el dígito para reemplazarlo) y ese valor sí es un
  // cambio real, así que el efecto se reejecutaría y pisaría lo que el
  // cajero recién tipeó antes de que termine de escribir el siguiente
  // carácter. Por eso comparamos por REFERENCIA con lo último que ESTE
  // componente emitió: `onSetDescuentoGlobal` baja exactamente el mismo
  // objeto que subimos (el padre lo guarda en un `useState` y lo devuelve
  // tal cual, sin clonarlo), así que la identidad ya detecta cualquier eco
  // genuino. No se compara tipo/valor a propósito: eso ensancharía "eco" a
  // cualquier escritura externa que coincida en valor con la última emitida
  // (hoy inalcanzable porque todo escritor externo manda `null`, pero sería
  // una trampa para la próxima feature que setee un descuento no nulo desde
  // afuera) y, en ese caso, el efecto se saltearía tanto la resincronización
  // como la actualización de esta ref.
  useEffect(() => {
    const last = lastEmittedDescuentoRef.current
    const isEcho = last === descuentoGlobal
    if (isEcho) return
    lastEmittedDescuentoRef.current = descuentoGlobal
    setGlobalDescTipo(descuentoGlobal?.tipo ?? "PORCENTAJE")
    setGlobalDescValor(descuentoGlobal ? descuentoGlobal.valor : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [descuentoGlobal?.tipo, descuentoGlobal?.valor])

  // Focus client search when toggled
  useEffect(() => {
    if (showClienteSearch) {
      setTimeout(() => clienteInputRef.current?.focus(), 100)
    }
  }, [showClienteSearch])

  // Client search
  useEffect(() => {
    if (!clienteQuery.trim()) {
      setClienteResults([])
      setClienteFallo(false)
      return
    }
    const timer = setTimeout(async () => {
      setClienteLoading(true)
      try {
        const data = await leerApi(`/api/clientes?search=${encodeURIComponent(clienteQuery)}&limit=8`)
        const items = data.data ?? (Array.isArray(data) ? data : [])
        setClienteResults(items)
        setClienteFallo(false)
      } catch {
        setClienteResults([])
        setClienteFallo(true)
      } finally {
        setClienteLoading(false)
      }
    }, 250)
    return () => clearTimeout(timer)
  }, [clienteQuery, clienteIntento])

  // Cargar series DISPONIBLE cuando se expande una línea serializada.
  useEffect(() => {
    if (!expandedItem) return
    const item = items.find((i) => i.lineId === expandedItem)
    if (!item || !item.trackeaSeries || !item.inventarioId) return
    const cached = seriesDisp[item.lineId]
    if (cached) {
      // Lista ya cargada: re-autoseleccionar FIFO si la selección quedó vacía
      // (p.ej. tras cambiar la cantidad, que limpia serieIds).
      if (item.serieIds.length === 0 && item.cantidad > 0) {
        onSetSerieIds(item.lineId, autoSelectSeries(cached, item.cantidad))
      }
      return
    }

    let cancelled = false
    setSeriesLoading(item.lineId)
    setSeriesFallo(null)
    leerApi(`/api/inventario/${item.inventarioId}/series?estado=DISPONIBLE&limit=500&order=asc`)
      .then((data) => {
        if (cancelled) return
        const list: SerieDisponible[] = (data.data ?? []).map((s: any) => ({
          id: s.id, numeroSerie: s.numero_serie,
        }))
        setSeriesDisp((prev) => ({ ...prev, [item.lineId]: list }))
        if (item.serieIds.length === 0) {
          onSetSerieIds(item.lineId, autoSelectSeries(list, item.cantidad))
        }
      })
      .catch(() => { if (!cancelled) setSeriesFallo(item.lineId) })
      .finally(() => { if (!cancelled) setSeriesLoading(null) })
    return () => { cancelled = true }
  }, [expandedItem, items, seriesDisp, seriesIntento, onSetSerieIds])

  const selectCliente = (c: ClienteResult) => {
    onSetCliente({ id: c.id, nombre: c.nombre, telefono: c.telefono }, descuentoClientePct(c))
    setClienteQuery("")
    setClienteResults([])
    onToggleClienteSearch()
  }

  return (
    <div className="flex flex-col h-full bg-background">
      {/* Header */}
      <div className="p-3 border-b space-y-2">
        {/* Title row: desktop only — on mobile the bottom tab already says "Carrito" */}
        <div className="flex items-center justify-between max-lg:hidden">
          <div className="flex items-center gap-2">
            <ShoppingCart className="h-5 w-5 text-primary" />
            <h2 className="font-semibold text-lg">Carrito</h2>
            {items.length > 0 && (
              <Badge variant="secondary" className="text-xs">
                {items.reduce((sum, i) => sum + i.cantidad, 0)}
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-1">
            {items.length > 0 && (
              <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive-text" onClick={onClearCart} title="Vaciar carrito">
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>

        {chipCotizacion && <div className="flex">{chipCotizacion}</div>}

        {/* Selling-from indicator — only when "todas las sucursales" would otherwise hide it */}
        {showVentaSucursal && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Store className="h-3.5 w-3.5 shrink-0" />
            Vendiendo desde: <span className="font-medium text-foreground">{ventaSucursalNombre}</span>
          </p>
        )}

        {/* Alcance ensanchado: el selector muestra una sucursal, pero la venta
            toma stock de toda la organización. Sin esto, la única explicación
            en pantalla sería el chip del selector, que dice lo contrario. */}
        {ventaAlcanceOrg && (
          <p className="flex items-start gap-1.5 text-xs text-warning-text">
            <Store className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>
              Vendiendo desde <span className="font-medium">todas las sucursales</span>: la
              sucursal seleccionada no tiene depósito principal.
            </span>
          </p>
        )}

        {/* Cliente */}
        <div className="flex items-center gap-2">
          <Button
            variant={cliente.id ? "secondary" : "outline"}
            size="sm"
            className="flex-1 justify-start h-9 text-sm"
            onClick={onToggleClienteSearch}
          >
            <User className="h-3.5 w-3.5 mr-1.5 shrink-0" />
            {cliente.nombre ? (
              <span className="truncate">{cliente.nombre}</span>
            ) : (
              <span className="text-muted-foreground">Cliente (F7)</span>
            )}
          </Button>
          {cliente.id && (
            <IconButton
              label="Quitar cliente"
              variant="ghost"
              className="h-8 w-8 shrink-0"
              onClick={() => onSetCliente({ id: null, nombre: "", telefono: "" })}
            >
              <X className="h-3.5 w-3.5" />
            </IconButton>
          )}
          {items.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-9 shrink-0 px-2 text-xs text-destructive-text lg:hidden"
              onClick={onClearCart}
            >
              Vaciar
            </Button>
          )}
        </div>

        {/* Client search dropdown */}
        {showClienteSearch && (
          <div className="space-y-2 p-2 rounded-lg border bg-muted/30">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={clienteInputRef}
                value={clienteQuery}
                onChange={(e) => setClienteQuery(e.target.value)}
                aria-label="Buscar cliente"
                placeholder="Buscar cliente..."
                className="pl-8 h-8 text-sm"
                onKeyDown={(e) => {
                  if (e.key === "Escape") onToggleClienteSearch()
                  if (e.key === "Enter" && clienteResults.length === 1) selectCliente(clienteResults[0])
                }}
              />
            </div>
            {/* Manual entry */}
            {!clienteQuery.trim() && (
              <div className="grid grid-cols-2 gap-2">
                <Input
                  aria-label="Nombre del cliente"
                  placeholder="Nombre"
                  className="h-8 text-sm"
                  value={cliente.nombre && !cliente.id ? cliente.nombre : ""}
                  onChange={(e) => onSetCliente({ id: null, nombre: e.target.value, telefono: cliente.telefono })}
                />
                <Input
                  aria-label="Teléfono del cliente"
                  placeholder="Teléfono"
                  className="h-8 text-sm"
                  value={cliente.telefono && !cliente.id ? cliente.telefono : ""}
                  onChange={(e) => onSetCliente({ id: null, nombre: cliente.nombre, telefono: e.target.value })}
                />
              </div>
            )}
            {clienteFallo && (
              <AvisoFallo onReintentar={() => setClienteIntento((n) => n + 1)} className="text-xs">
                No pudimos buscar los clientes.
              </AvisoFallo>
            )}
            {clienteResults.length > 0 && (
              <div className="max-h-32 overflow-y-auto rounded border bg-background">
                {clienteResults.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="w-full px-3 py-1.5 text-left text-sm hover:bg-muted flex justify-between"
                    onClick={() => selectCliente(c)}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="font-medium truncate">{c.nombre}</span>
                      <TipoPrecioBadge tipoPrecio={c.tipoPrecio} descuentoPct={c.descuentoPct} className="shrink-0" />
                    </span>
                    <span className="text-xs text-muted-foreground shrink-0 ml-2">{c.telefono}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Cart items */}
      <div className="flex-1 overflow-y-auto">
        {items.length === 0 ? (
          <EmptyState
            icon={ShoppingCart}
            title="Carrito vacío"
            description="Buscá o escaneá un producto para empezar"
          />
        ) : (
          <div className="divide-y">
            {items.map((item) => {
              const isExpanded = expandedItem === item.lineId
              return (
                <div key={item.lineId} className="px-3 py-2">
                  {/* Sin ancho para todo (celular, notebook chica) el producto ocupa su propio
                      renglón y los controles bajan al siguiente. */}
                  <div className="flex flex-wrap items-start gap-2">
                    {/* Product info */}
                    <button
                      type="button"
                      className="min-w-0 flex-1 basis-40 text-left"
                      onClick={() => {
                        if (isExpanded) {
                          setExpandedItem(null)
                        } else {
                          setExpandedItem(item.lineId)
                          setGarantiaDraft(String(item.diasGarantia))
                        }
                      }}
                    >
                      <div className="flex items-center gap-1">
                        <span className="min-w-0 break-words text-sm font-medium line-clamp-2">{item.nombre}</span>
                        {item.diasGarantia > 0 && (
                          <Shield className="h-3 w-3 text-success-text shrink-0" />
                        )}
                        {isExpanded ? (
                          <ChevronUp className="h-3 w-3 text-muted-foreground shrink-0" />
                        ) : (
                          <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0" />
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                        <span>
                          {item.moneda && item.precioOrigen != null
                            ? `${formatDivisa(item.precioOrigen, item.moneda)} → ${formatPrice(item.precioUnitario)}`
                            : formatPrice(item.precioUnitario)}{" "}
                          c/u
                        </span>
                        {item.codigo && <span className="font-mono">{item.codigo}</span>}
                        {item.stockDisponible <= 3 && (
                          <span className="text-destructive-text">Stock: {item.stockDisponible}</span>
                        )}
                      </div>
                    </button>

                    <div className="ml-auto flex shrink-0 items-start gap-2">
                      {/* Quantity controls - tap span to edit, +/- for increments */}
                      <div className="flex items-center gap-1 shrink-0">
                        <IconButton
                          label="Restar uno"
                          variant="outline"
                          className="h-8 w-8 sm:h-7 sm:w-7 active:scale-90 active:bg-accent/60 transition-transform"
                          onClick={() => onUpdateQuantity(item.lineId, -1)}
                        >
                          <Minus className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                        </IconButton>
                        {editingQtyId === item.lineId ? (
                          <input
                            type="number"
                            aria-label={`Cantidad de ${item.nombre}`}
                            className="w-10 text-center text-sm font-semibold tabular-nums border rounded h-7 focus:outline-none focus:ring-1 focus:ring-primary bg-background"
                            value={editingQtyValue}
                            autoFocus
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => setEditingQtyValue(e.target.value)}
                            onBlur={() => {
                              const parsed = parseCantidad(editingQtyValue)
                              if (parsed !== null && parsed > 0) {
                                const maxQty = item.inventarioId ? item.stockDisponible : 9999
                                const clamped = Math.min(parsed, maxQty)
                                const delta = clamped - item.cantidad
                                if (delta !== 0) onUpdateQuantity(item.lineId, delta)
                              }
                              setEditingQtyId(null)
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") (e.target as HTMLInputElement).blur()
                              if (e.key === "Escape") setEditingQtyId(null)
                            }}
                            min={1}
                            max={item.inventarioId ? item.stockDisponible : 9999}
                          />
                        ) : (
                          <button
                            type="button"
                            className="w-8 text-center text-sm font-semibold tabular-nums cursor-pointer hover:bg-muted rounded transition-colors h-7 flex items-center justify-center"
                            onClick={() => {
                              setEditingQtyId(item.lineId)
                              setEditingQtyValue(String(item.cantidad))
                            }}
                            title="Tocá para cambiar la cantidad"
                          >
                            {item.cantidad}
                          </button>
                        )}
                        <IconButton
                          label="Sumar uno"
                          variant="outline"
                          className="h-8 w-8 sm:h-7 sm:w-7 active:scale-90 active:bg-accent/60 transition-transform"
                          onClick={() => onUpdateQuantity(item.lineId, 1)}
                          disabled={item.inventarioId !== null && item.cantidad >= item.stockDisponible}
                        >
                          <Plus className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                        </IconButton>
                      </div>

                      {/* Line total */}
                      <div className="text-right shrink-0 w-20">
                        {(() => {
                          const gross = item.precioUnitario * item.cantidad
                          const lineDesc =
                            item.tipoDescuento === "PORCENTAJE"
                              ? gross * ((item.porcentajeDescuento || 0) / 100)
                              : Math.min(item.descuento || 0, gross)
                          const net = gross - lineDesc
                          return lineDesc > 0 ? (
                            <>
                              <div className="text-xs text-muted-foreground line-through">{formatPrice(gross)}</div>
                              <span className="text-sm font-semibold text-success-text">{formatPrice(net)}</span>
                            </>
                          ) : (
                            <span className="text-sm font-semibold">{formatPrice(gross)}</span>
                          )
                        })()}
                      </div>

                      {/* Edit price / warranty / discount */}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 sm:h-7 px-2 gap-1 text-xs text-muted-foreground shrink-0"
                        aria-expanded={isExpanded}
                        onClick={() => {
                          if (isExpanded) {
                            setExpandedItem(null)
                          } else {
                            setExpandedItem(item.lineId)
                            setGarantiaDraft(String(item.diasGarantia))
                          }
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span className="sr-only sm:not-sr-only">Editar</span>
                      </Button>

                      {/* Remove */}
                      <IconButton
                        label="Quitar del carrito"
                        variant="ghost"
                        className="h-8 w-8 sm:h-7 sm:w-7 text-destructive-text shrink-0"
                        onClick={() => onRemoveItem(item.lineId)}
                      >
                        <Trash2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                      </IconButton>
                    </div>
                  </div>

                  {/* Expanded options */}
                  {isExpanded && (
                    <div className="mt-2 pl-1 flex flex-col gap-2 text-xs">
                      <label className="flex items-center gap-1.5">
                        <Shield className="h-3 w-3 text-muted-foreground" />
                        <span className="text-muted-foreground">Garantía (días):</span>
                        <Input
                          type="number"
                          min={0}
                          value={garantiaDraft}
                          onChange={(e) => {
                            setGarantiaDraft(e.target.value)
                            onSetGarantia(item.lineId, parseInt(e.target.value, 10) || 0)
                          }}
                          className="h-7 w-16 text-xs text-center"
                        />
                      </label>

                      {/* Per-line unit price override; a foreign line edits its origin price */}
                      <label className="flex items-center gap-1.5">
                        <span className="text-muted-foreground">Precio unit.:</span>
                        {item.moneda ? (
                          <>
                            <span className="font-medium text-muted-foreground">{item.moneda}</span>
                            <MoneyInput
                              aria-label={`Precio unitario en ${item.moneda}`}
                              value={item.precioOrigen ?? null}
                              onValueChange={(v) => {
                                if (v !== null && v > 0) onSetPrecio(item.lineId, v)
                              }}
                              className="h-7 w-24 text-xs text-center"
                            />
                          </>
                        ) : (
                          <MoneyInput
                            value={item.precioUnitario}
                            onValueChange={(v) => {
                              if (v !== null && v > 0) onSetPrecio(item.lineId, v)
                            }}
                            className="h-7 w-24 text-xs text-center"
                          />
                        )}
                      </label>

                      {/* Per-line discount */}
                      <div className="flex items-center gap-1.5">
                        <span className="text-muted-foreground shrink-0">Descuento:</span>
                        <div className="flex items-center rounded-md border overflow-hidden h-7">
                          {(["PORCENTAJE", "MONTO"] as TipoDescuento[]).map((t) => {
                            const currentTipo = itemDescTipo[item.lineId] ?? (item.tipoDescuento ?? "PORCENTAJE")
                            return (
                              <button
                                key={t}
                                type="button"
                                onClick={() => {
                                  setItemDescTipo((prev) => ({ ...prev, [item.lineId]: t }))
                                  const val = t === "PORCENTAJE" ? (item.porcentajeDescuento ?? 0) : (item.descuento ?? 0)
                                  onSetItemDescuento(item.lineId, { tipo: t, valor: val })
                                }}
                                className={cn(
                                  "px-2 h-full text-xs font-medium transition-colors",
                                  currentTipo === t
                                    ? "bg-primary text-primary-foreground"
                                    : "bg-background text-muted-foreground hover:bg-muted"
                                )}
                              >
                                {t === "PORCENTAJE" ? "%" : "$"}
                              </button>
                            )
                          })}
                        </div>
                        <MoneyInput
                          aria-label="Descuento del producto"
                          value={(() => {
                            const tipo = itemDescTipo[item.lineId] ?? (item.tipoDescuento ?? "PORCENTAJE")
                            return (tipo === "PORCENTAJE" ? item.porcentajeDescuento : item.descuento) || null
                          })()}
                          onValueChange={(v) => {
                            const tipo = itemDescTipo[item.lineId] ?? (item.tipoDescuento ?? "PORCENTAJE")
                            onSetItemDescuento(item.lineId, { tipo, valor: v ?? 0 })
                          }}
                          className="h-7 w-20 text-xs text-center"
                          placeholder="0"
                        />
                      </div>

                      {item.trackeaSeries && (
                        <div className="rounded border bg-muted/30 p-2 space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground font-medium">
                              Series ({item.serieIds.length}/{item.cantidad})
                            </span>
                            {item.serieIds.length !== item.cantidad && (
                              <span className="text-destructive-text">
                                Seleccioná {item.cantidad}
                              </span>
                            )}
                          </div>
                          {seriesLoading === item.lineId ? (
                            <span className="text-muted-foreground">Cargando series…</span>
                          ) : seriesFallo === item.lineId ? (
                            <AvisoFallo onReintentar={() => setSeriesIntento((n) => n + 1)} className="text-xs">
                              No pudimos cargar los números de serie.
                            </AvisoFallo>
                          ) : (
                            <div className="max-h-40 overflow-y-auto grid grid-cols-2 gap-1">
                              {(seriesDisp[item.lineId] ?? []).map((s) => {
                                const checked = item.serieIds.includes(s.id)
                                return (
                                  <label
                                    key={s.id}
                                    className="flex items-center gap-2 cursor-pointer min-h-[40px] px-2 rounded hover:bg-muted/50 transition-colors"
                                  >
                                    <input
                                      type="checkbox"
                                      className="h-4 w-4 rounded shrink-0"
                                      checked={checked}
                                      onChange={() => {
                                        if (checked) {
                                          onSetSerieIds(item.lineId, item.serieIds.filter((id) => id !== s.id))
                                        } else if (item.serieIds.length < item.cantidad) {
                                          onSetSerieIds(item.lineId, [...item.serieIds, s.id])
                                        }
                                      }}
                                    />
                                    <span className="font-mono text-xs truncate">{s.numeroSerie}</span>
                                  </label>
                                )
                              })}
                              {(seriesDisp[item.lineId] ?? []).length === 0 && (
                                <span className="text-destructive-text col-span-2 text-xs px-2 py-2">Sin series disponibles</span>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Footer: Totals + Actions */}
      <div className="border-t bg-muted/30 shrink-0">
        {/* Global discount control */}
        {items.length > 0 && !descuentoGlobal && (
          <button
            type="button"
            onClick={() => setDescuentoMovilAbierto((v) => !v)}
            aria-expanded={descuentoMovilAbierto}
            className="flex w-full items-center gap-1 px-4 pt-2 text-xs font-medium text-primary lg:hidden"
          >
            {descuentoMovilAbierto ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            Descuento global
          </button>
        )}
        {items.length > 0 && (
          <div
            className={cn(
              "px-4 pt-2 space-y-1.5 lg:pt-3",
              !descuentoMovilAbierto && !descuentoGlobal && "max-lg:hidden"
            )}
          >
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs text-muted-foreground shrink-0">Descuento global:</span>
              <div className="flex items-center rounded-md border overflow-hidden h-7">
                {(["PORCENTAJE", "MONTO"] as TipoDescuento[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setGlobalDescTipo(t)
                      const val = globalDescValor ?? 0
                      if (val > 0) emitDescuentoGlobal({ tipo: t, valor: val })
                    }}
                    className={cn(
                      "px-2 h-full text-xs font-medium transition-colors",
                      globalDescTipo === t
                        ? "bg-primary text-primary-foreground"
                        : "bg-background text-muted-foreground hover:bg-muted"
                    )}
                  >
                    {t === "PORCENTAJE" ? "%" : "$"}
                  </button>
                ))}
              </div>
              <MoneyInput
                aria-label="Descuento global"
                value={globalDescValor}
                onValueChange={(v) => {
                  setGlobalDescValor(v)
                  const val = v ?? 0
                  if (val > 0) {
                    emitDescuentoGlobal({ tipo: globalDescTipo, valor: val })
                  } else {
                    emitDescuentoGlobal(null)
                  }
                }}
                className="h-7 w-20 text-xs text-center"
                placeholder="0"
              />
            </div>
            <Input
              value={descuentoMotivo}
              onChange={(e) => onSetDescuentoMotivo(e.target.value)}
              aria-label="Motivo del descuento"
              placeholder="Motivo del descuento (opcional)"
              className={cn("h-7 text-xs", !descuentoGlobal && !descuentoMotivo && "max-lg:hidden")}
            />
          </div>
        )}

        {/* Totals */}
        {items.length > 0 && (
          <div className="px-4 pt-2 space-y-1">
            {(() => {
              const t = computeVentaTotals(items, descuentoGlobal, fiscal)
              const unidades = items.reduce((s, i) => s + i.cantidad, 0)
              return (
                <>
                  {/* Mobile: subtotal only when something sits between it and the total */}
                  <div className={cn(t.descuentoTotal === 0 && t.iva === 0 && "max-lg:hidden")}>
                    <TotalRow
                      label={`Subtotal (${unidades} ${unidades === 1 ? "producto" : "productos"})`}
                      amount={formatPrice(t.subtotal)}
                    />
                  </div>
                  {t.descuentoTotal > 0 && (
                    <TotalRow
                      label="Descuento"
                      amount={`- ${formatPrice(t.descuentoTotal)}`}
                      tone="success"
                    />
                  )}
                  {t.iva > 0 && (
                    <>
                      <TotalRow
                        label="Neto"
                        amount={formatPrice(t.neto)}
                      />
                      {lineasIva(t.porTasa).map((f) => (
                        <TotalRow key={f.label} label={f.label} amount={formatPrice(f.monto)} />
                      ))}
                    </>
                  )}
                  <TotalRow
                    label="TOTAL"
                    amount={formatPrice(t.total)}
                    emphasis
                  />
                </>
              )
            })()}
          </div>
        )}

        {/* Action buttons */}
        <div className="p-3 space-y-2">
          {/* Mobile: Apartar / Recuperar ride next to Cobrar as icons (one row, not two) */}
          <div className="flex gap-2">
            <IconButton
              label="Apartar venta"
              variant="outline"
              className="h-12 w-12 shrink-0 lg:hidden"
              disabled={items.length === 0}
              onClick={onHoldSale}
            >
              <Pause className="h-4 w-4" />
            </IconButton>
            <IconButton
              label="Recuperar venta"
              variant="outline"
              className={cn("relative h-12 w-12 shrink-0 lg:hidden", heldCount > 0 && "border-warning text-warning-text")}
              onClick={onRecallSale}
            >
              <RotateCcw className="h-4 w-4" />
              {heldCount > 0 && (
                <span className="absolute -right-1.5 -top-1.5 min-w-5 rounded-full bg-warning px-1 text-center text-xs font-semibold leading-5 text-warning-foreground">
                  {heldCount}
                </span>
              )}
            </IconButton>
            <Button
              className="flex-1 h-12 text-lg font-semibold"
              disabled={items.length === 0 || !!checkoutDisabledReason}
              onClick={onCheckout}
              title={checkoutDisabledReason}
            >
              <CreditCard className="mr-2 h-5 w-5" />
              Cobrar <span className="hidden lg:inline">(F8)</span>
            </Button>
          </div>
          {checkoutDisabledReason && (
            <p className="flex items-center justify-center gap-1.5 text-xs font-medium text-warning-text">
              <WifiOff className="h-3.5 w-3.5 shrink-0" />
              {checkoutDisabledReason}
            </p>
          )}
          <div className="grid grid-cols-2 gap-2 max-lg:hidden">
            <Button
              variant="outline"
              size="sm"
              disabled={items.length === 0}
              onClick={onHoldSale}
              className="h-9"
            >
              <Pause className="mr-1.5 h-3.5 w-3.5" />
              Apartar (F5)
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={onRecallSale}
              className={cn("h-9", heldCount > 0 && "border-warning text-warning-text")}
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              Recuperar (F6)
              {heldCount > 0 && (
                <Badge variant="secondary" className="ml-1.5 text-xs px-1.5">
                  {heldCount}
                </Badge>
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
