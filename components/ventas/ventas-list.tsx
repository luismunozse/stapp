"use client"

import { useTelefonoClienteOculto } from "@/hooks/use-telefono-cliente-oculto"
import { useState, useMemo, useCallback, useRef, useEffect } from "react"
import useSWR from "swr"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { DatePicker } from "@/components/ui/date-picker"
import { DataTable, DataTablePagination, type Column } from "@/components/ui/data-table"
import { CobroResumen } from "@/components/ui/cobro-resumen"
import { VentaEstadoBadge } from "@/components/ventas/venta-estado-badge"
import { EmptyState } from "@/components/ui/empty-state"
import {
  Search,
  Eye,
  FileText,
  Filter,
  X,
  ShoppingCart,
  Monitor,
  MoreHorizontal,
  ShieldCheck,
  HandCoins,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useModal } from "@/contexts/modal-context"
import { ExportButton } from "@/components/export/export-button"
import { VentaMobileCard } from "./venta-mobile-card"
import { Card, CardContent } from "@/components/ui/card"
import { useCurrency } from "@/contexts/currency-context"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { useSession } from "next-auth/react"
import { CobrarVentaDialog, type VentaACobrar } from "./cobrar-venta-dialog"
import { productosQueCoinciden } from "@/lib/ventas/productos-que-coinciden"
import { RANGOS_RAPIDOS, hoyLocal, rangoRapido, rangoRapidoActivo } from "@/lib/ventas/rangos-rapidos"
import { ListaAnimada } from "@/components/ui/lista-animada"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"

interface VentaListItem {
  id: string
  numeroVenta: number
  clienteId?: string | null
  clienteNombre: string
  clienteTelefono?: string | null
  vendedor?: { nombre: string } | null
  items: Array<{ descripcion: string; cantidad: number }>
  total: number
  montoAbonado: number
  /** Lo que falta cobrar (total − cobrado − lo que descontaron las devoluciones). */
  saldoPendiente?: number
  estadoPago: string
  metodoPago: string
  estado: string
  garantias: Array<{ id: string }>
  createdAt: string
}

const estadoOptions = [
  { value: "COMPLETADA", label: "Completada" },
  { value: "ANULADA", label: "Anulada" },
]

const cobroOptions = [
  { value: "pendiente", label: "Con saldo pendiente" },
  { value: "sin_cobrar", label: "Sin cobrar" },
  { value: "parcial", label: "Cobrado en parte" },
]

const metodoPagoLabels: Record<string, string> = {
  EFECTIVO: "Efectivo",
  TRANSFERENCIA: "Transferencia",
  TARJETA: "Tarjeta",
  TARJETA_DEBITO: "T. Débito",
  TARJETA_CREDITO: "T. Crédito",
  MERCADOPAGO: "MercadoPago",
  OTRO: "Otro",
}

export function VentasList() {
  const telefonoOculto = useTelefonoClienteOculto()
  const router = useRouter()
  const { formatPrice, formatDate } = useCurrency()
  const { showError } = useModal()

  // Filters
  const [search, setSearch] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [estado, setEstado] = useState<string>("")
  /** Filtro de cobro (ver lib/ventas/cobro-pendiente): "", "pendiente", "sin_cobrar" o "parcial". */
  const [cobro, setCobro] = useState<string>("")
  const [metodoPago, setMetodoPago] = useState<string>("")
  const [vendedorId, setVendedorId] = useState<string>("")
  const [ventaACobrar, setVentaACobrar] = useState<VentaACobrar | null>(null)
  const { data: session } = useSession()
  // Registrar cobros es de ADMIN (igual que en el detalle y en la API).
  const puedeCobrar = session?.user?.role === "ADMIN"
  const [fechaDesde, setFechaDesde] = useState("")
  const [fechaHasta, setFechaHasta] = useState("")
  const [showFilters, setShowFilters] = useState(false)

  // Pagination
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)

  // Debounce search
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const handleSearchChange = useCallback((value: string) => {
    setSearch(value)
    setPage(1)
    if (debounceTimer.current) clearTimeout(debounceTimer.current)
    debounceTimer.current = setTimeout(() => setDebouncedSearch(value), 300)
  }, [])
  useEffect(() => {
    return () => { if (debounceTimer.current) clearTimeout(debounceTimer.current) }
  }, [])

  // Filtros como query string: los usan la lista y sus totales.
  const filtrosQuery = useMemo(() => {
    const params = new URLSearchParams()
    if (debouncedSearch) params.append("search", debouncedSearch)
    if (estado) params.append("estado", estado)
    if (cobro) params.append("cobro", cobro)
    if (metodoPago) params.append("metodoPago", metodoPago)
    if (vendedorId) params.append("vendedorId", vendedorId)
    if (fechaDesde) params.append("fechaDesde", fechaDesde)
    if (fechaHasta) params.append("fechaHasta", fechaHasta)
    return params.toString()
  }, [debouncedSearch, estado, cobro, metodoPago, vendedorId, fechaDesde, fechaHasta])

  // Build API URL for SWR
  const apiUrl = useMemo(() => {
    const params = new URLSearchParams(filtrosQuery)
    params.append("page", page.toString())
    params.append("limit", pageSize.toString())
    return `/api/ventas?${params.toString()}`
  }, [filtrosQuery, page, pageSize])

  // SWR for fetching with cache
  const { data, error, isLoading, mutate } = useSWR(apiUrl, leerApi, {
    revalidateOnFocus: false,
    dedupingInterval: 5000,
    keepPreviousData: true,
  })

  // Extract data from response
  const ventas: VentaListItem[] = data?.data || (Array.isArray(data) ? data : [])
  const total = data?.total || (Array.isArray(data) ? data.length : 0)

  // Aviso de lo que falta cobrar (mismo alcance que la lista).
  const { data: pendientes, mutate: mutatePendientes } = useSWR<{ cantidad: number; saldo: number }>(
    "/api/ventas/pendientes",
    leerApi,
    { revalidateOnFocus: false }
  )
  // Totales de lo filtrado (sin filtros serían los de toda la historia: no se piden).
  const { data: totales, mutate: mutateTotales } = useSWR<{
    cantidad: number
    total: number
    cobrado: number
    pendiente: number
    anuladas: number
  }>(filtrosQuery ? `/api/ventas/totales?${filtrosQuery}` : null, leerApi, {
    revalidateOnFocus: false,
    keepPreviousData: true,
  })

  // Vendedores para el filtro: solo el admin filtra por vendedor (los demás ven solo sus ventas).
  const { data: vendedoresData } = useSWR<{ vendedores: { id: string; nombre: string }[] }>(
    puedeCobrar ? "/api/ventas/vendedores" : null,
    leerApi,
    { revalidateOnFocus: false }
  )
  const vendedores = vendedoresData?.vendedores ?? []

  const hoy = hoyLocal()
  const rangoActivo = rangoRapidoActivo(fechaDesde, fechaHasta, hoy)
  const elegirRango = (clave: (typeof RANGOS_RAPIDOS)[number]["clave"]) => {
    if (rangoActivo === clave) {
      setFechaDesde("")
      setFechaHasta("")
    } else {
      const r = rangoRapido(clave, hoy)
      setFechaDesde(r.desde)
      setFechaHasta(r.hasta)
    }
    setPage(1)
  }

  const verPendientes = () => {
    setCobro("pendiente")
    setEstado("")
    setPage(1)
  }

  const clearFilters = () => {
    setSearch("")
    setDebouncedSearch("")
    setEstado("")
    setCobro("")
    setMetodoPago("")
    setVendedorId("")
    setFechaDesde("")
    setFechaHasta("")
    setPage(1)
  }

  const hasActiveFilters = search || estado || cobro || metodoPago || vendedorId || fechaDesde || fechaHasta

  const columns: Column<VentaListItem>[] = [
    {
      key: "numeroVenta",
      header: "# Venta",
      sortable: true,
      render: (venta) => (
        <span className="font-mono font-medium text-primary">
          V{String(venta.numeroVenta).padStart(4, "0")}
        </span>
      ),
    },
    {
      key: "createdAt",
      header: "Fecha",
      sortable: true,
      hideOnMobile: true,
      render: (venta) => formatDate(venta.createdAt),
    },
    {
      key: "clienteNombre",
      header: "Cliente",
      sortable: true,
      render: (venta) => (
        <div>
          <div className="font-medium">{venta.clienteNombre}</div>
          {venta.clienteTelefono && (
            <div className="text-xs text-muted-foreground">{venta.clienteTelefono}</div>
          )}
        </div>
      ),
    },
    {
      key: "items",
      header: "Productos",
      hideOnMobile: true,
      render: (venta) => {
        // Buscando un producto, se muestra cuál de la venta coincidió.
        const coinciden = debouncedSearch ? productosQueCoinciden(venta.items, debouncedSearch) : []
        return (
          <div className="min-w-0 text-sm">
            {venta.items.length} producto{venta.items.length !== 1 ? "s" : ""}
            {coinciden.length > 0 && (
              <div className="max-w-[220px] truncate text-xs font-medium text-primary" title={coinciden.join(", ")}>
                {coinciden[0]}
                {coinciden.length > 1 && ` +${coinciden.length - 1}`}
              </div>
            )}
          </div>
        )
      },
    },
    {
      key: "total",
      header: "Total",
      sortable: true,
      render: (venta) => (
        <span className="font-medium">{formatPrice(venta.total)}</span>
      ),
    },
    {
      key: "metodoPago",
      header: "Pago",
      hideOnTablet: true,
      render: (venta) => (
        <span className="text-sm">{metodoPagoLabels[venta.metodoPago] || venta.metodoPago}</span>
      ),
    },
    {
      key: "estadoPago",
      header: "Cobro",
      // Una venta anulada no le debe nada a nadie, y "Cobrado" al lado de
      // "Anulada" se leía como plata que entró: va un guion.
      render: (venta) =>
        venta.estado === "ANULADA" ? (
          <span className="text-muted-foreground" title="Venta anulada">—</span>
        ) : (
          <CobroResumen estadoPago={venta.estadoPago} saldoPendiente={venta.saldoPendiente} />
        ),
    },
    {
      key: "estado",
      header: "Estado",
      render: (venta) => (
        <VentaEstadoBadge estado={venta.estado} />
      ),
    },
    {
      key: "garantias",
      header: "Garantías",
      hideOnMobile: true,
      render: (venta) => (
        <span className={venta.garantias.length > 0 ? "text-success-text font-medium" : "text-muted-foreground"}>
          {venta.garantias.length > 0 ? `${venta.garantias.length} cert.` : "-"}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      render: (venta) => (
        <div className="flex flex-nowrap items-center gap-1">
          {puedeCobrar && venta.estado !== "ANULADA" && (venta.saldoPendiente ?? 0) > 0 && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 shrink-0 gap-1 px-2 xl:px-3"
              aria-label="Cobrar"
              onClick={(e) => {
                e.stopPropagation()
                setVentaACobrar({
                  id: venta.id,
                  numeroVenta: venta.numeroVenta,
                  total: venta.total,
                  montoAbonado: venta.montoAbonado || 0,
                  saldoPendiente: venta.saldoPendiente ?? 0,
                  clienteId: venta.clienteId ?? null,
                })
              }}
              title="Registrar cobro"
            >
              <HandCoins className="h-3.5 w-3.5" />
              {/* En pantallas angostas solo el ícono: con el texto se cortaba el del PDF. */}
              <span className="hidden xl:inline">Cobrar</span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={(e) => {
              e.stopPropagation()
              router.push(`/ventas/${venta.id}`)
            }}
            title="Ver detalle"
          >
            <Eye className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={async (e) => {
              e.stopPropagation()
              window.open(`/api/ventas/${venta.id}/pdf`, "_blank")
            }}
            title="Descargar comprobante"
          >
            <FileText className="h-4 w-4" />
          </Button>
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-4">
      {/* Header (desktop only: on phones the page title and the tab already say "Ventas") */}
      <div className="hidden gap-4 sm:flex sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <ShoppingCart className="h-6 w-6 text-primary" />
          <h2 className="text-xl font-semibold">Ventas</h2>
        </div>
        <div className="flex items-center gap-2">
          <ExportButton
            entity="ventas"
            filters={{
              ...(estado && { estado }),
              ...(cobro && { cobro }),
              ...(metodoPago && { metodoPago }),
              ...(vendedorId && { vendedorId }),
              ...(fechaDesde && { desde: fechaDesde }),
              ...(fechaHasta && { hasta: fechaHasta }),
            }}
            variant="outline"
            size="default"
          />
          <Link href="/pos">
            <Button>
              <Monitor className="mr-2 h-4 w-4" />
              Ir al POS
            </Button>
          </Link>
        </div>
      </div>

      {/* Search and Filters */}
      <div className="flex flex-row items-center gap-2 sm:gap-4">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Buscar ventas"
            placeholder={telefonoOculto ? "Buscar por cliente, producto, nro de venta..." : "Buscar por cliente, producto, teléfono, nro de venta..."}
            className="pl-9"
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
          />
        </div>
        {/* Mobile: search, filters, POS and an overflow menu share one row */}
        <div className="flex shrink-0 items-center gap-1.5 sm:hidden">
          <Button
            variant={showFilters ? "secondary" : "outline"}
            size="icon"
            className="relative"
            onClick={() => setShowFilters(!showFilters)}
            aria-label="Filtros"
            aria-expanded={showFilters}
          >
            <Filter className="h-4 w-4" />
            {hasActiveFilters && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-primary" aria-hidden />}
          </Button>
          <Button asChild size="icon" title="Ir al POS">
            <Link href="/pos" aria-label="Ir al POS">
              <Monitor className="h-4 w-4" />
            </Link>
          </Button>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="icon" aria-label="Más opciones" title="Más opciones">
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-56 p-1 space-y-1">
              <ExportButton
                entity="ventas"
                filters={{
                  ...(estado && { estado }),
                  ...(cobro && { cobro }),
                  ...(metodoPago && { metodoPago }),
                  ...(vendedorId && { vendedorId }),
                  ...(fechaDesde && { desde: fechaDesde }),
                  ...(fechaHasta && { hasta: fechaHasta }),
                }}
                variant="ghost"
                label="Exportar"
                className="w-full justify-start"
              />
              <Button asChild variant="ghost" className="w-full justify-start">
                <Link href="/garantias?origen=VENTA">
                  <ShieldCheck className="h-4 w-4 mr-2" aria-hidden="true" />
                  Garantías de ventas
                </Link>
              </Button>
            </PopoverContent>
          </Popover>
        </div>
        <Button
          variant="outline"
          onClick={() => setShowFilters(!showFilters)}
          className={cn("hidden sm:inline-flex", showFilters && "bg-muted")}
        >
          <Filter className="mr-2 h-4 w-4" />
          Filtros
          {hasActiveFilters && (
            <span className="ml-2 rounded-full bg-primary px-2 py-0.5 text-xs text-primary-foreground">
              {[search, estado, cobro, metodoPago, vendedorId, fechaDesde, fechaHasta].filter(Boolean).length}
            </span>
          )}
        </Button>
      </div>

      {/* Atajos de fecha: un click filtra, otro click lo saca. */}
      <div className="-mt-1 flex flex-wrap items-center gap-1.5" role="group" aria-label="Atajos de fecha">
        {RANGOS_RAPIDOS.map((r) => (
          <Button
            key={r.clave}
            type="button"
            size="sm"
            variant={rangoActivo === r.clave ? "secondary" : "ghost"}
            aria-pressed={rangoActivo === r.clave}
            className={cn("h-7 rounded-full px-3 text-xs", rangoActivo === r.clave && "ring-1 ring-primary/40")}
            onClick={() => elegirRango(r.clave)}
          >
            {r.label}
          </Button>
        ))}
      </div>

      {/* Expanded Filters */}
      {showFilters && (
        <div className="rounded-lg border bg-card p-3 sm:p-4">
          <div className="grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-4">
            <div className="col-span-2 sm:col-span-1">
              <label htmlFor="venta-filter-estado" className="mb-1.5 block text-sm font-medium">Estado</label>
              <Select
                value={estado || "all"}
                onValueChange={(value) => {
                  setEstado(value === "all" ? "" : value)
                  // Un filtro nuevo vuelve a la página 1: quedarse en la 3 de un
                  // resultado más corto mostraba la lista vacía.
                  setPage(1)
                }}
              >
                <SelectTrigger id="venta-filter-estado">
                  <SelectValue placeholder="Todos" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  {estadoOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label htmlFor="venta-filter-cobro" className="mb-1.5 block text-sm font-medium">Cobro</label>
              <Select
                value={cobro || "all"}
                onValueChange={(value) => {
                  setCobro(value === "all" ? "" : value)
                  setPage(1)
                }}
              >
                <SelectTrigger id="venta-filter-cobro">
                  <SelectValue placeholder="Todos" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  {cobroOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label htmlFor="venta-filter-metodo" className="mb-1.5 block text-sm font-medium">Método de pago</label>
              <Select
                value={metodoPago || "all"}
                onValueChange={(value) => {
                  setMetodoPago(value === "all" ? "" : value)
                  setPage(1)
                }}
              >
                <SelectTrigger id="venta-filter-metodo">
                  <SelectValue placeholder="Todos" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  {Object.entries(metodoPagoLabels).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {puedeCobrar && vendedores.length > 0 && (
              <div className="col-span-2 sm:col-span-1">
                <label htmlFor="venta-filter-vendedor" className="mb-1.5 block text-sm font-medium">Vendedor</label>
                <Select
                  value={vendedorId || "all"}
                  onValueChange={(value) => {
                    setVendedorId(value === "all" ? "" : value)
                    setPage(1)
                  }}
                >
                  <SelectTrigger id="venta-filter-vendedor">
                    <SelectValue placeholder="Todos" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos</SelectItem>
                    {vendedores.map((v) => (
                      <SelectItem key={v.id} value={v.id}>
                        {v.nombre}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div>
              <label htmlFor="venta-filter-desde" className="mb-1.5 block text-sm font-medium">Desde</label>
              <DatePicker
                id="venta-filter-desde"
                value={fechaDesde}
                onChange={(date) => {
                  setFechaDesde(date || "")
                  setPage(1)
                }}
              />
            </div>
            <div>
              <label htmlFor="venta-filter-hasta" className="mb-1.5 block text-sm font-medium">Hasta</label>
              <DatePicker
                id="venta-filter-hasta"
                value={fechaHasta}
                onChange={(date) => {
                  setFechaHasta(date || "")
                  setPage(1)
                }}
              />
            </div>
            <div className={cn("col-span-2 flex items-end sm:col-span-1", !hasActiveFilters && "max-sm:hidden")}>
              {hasActiveFilters && (
                <Button variant="ghost" onClick={clearFilters} className="w-full">
                  <X className="mr-2 h-4 w-4" />
                  Limpiar filtros
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Totales de lo filtrado */}
      {hasActiveFilters && totales && !("error" in totales) && (
        <p className="text-sm text-muted-foreground" aria-live="polite">
          <span className="font-medium text-foreground">
            {totales.cantidad} venta{totales.cantidad !== 1 ? "s" : ""}
          </span>
          {" · "}
          <span className="font-semibold text-foreground tabular-nums">{formatPrice(totales.total)}</span>
          {totales.cantidad > 0 && (
            <>
              {" · cobrado "}
              <span className="tabular-nums">{formatPrice(totales.cobrado)}</span>
              {totales.pendiente > 0 && (
                <>
                  {" · pendiente "}
                  <span className="font-medium text-warning-text tabular-nums">{formatPrice(totales.pendiente)}</span>
                </>
              )}
            </>
          )}
          {totales.anuladas > 0 && ` · ${totales.anuladas} anulada${totales.anuladas !== 1 ? "s" : ""} (no suman)`}
        </p>
      )}

      {/* Lo que falta cobrar: a la vista, con un atajo al filtro. */}
      {cobro ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/30 bg-warning-50 px-3 py-2 text-sm text-warning-text dark:bg-warning/10">
          <span>
            Mostrando ventas {cobroOptions.find((o) => o.value === cobro)?.label.toLowerCase()}
            {cobro === "pendiente" && pendientes && pendientes.saldo > 0 && (
              <> · deben <span className="font-semibold">{formatPrice(pendientes.saldo)}</span></>
            )}
          </span>
          <Button variant="ghost" size="sm" className="h-7" onClick={() => { setCobro(""); setPage(1) }}>
            <X className="mr-1 h-3.5 w-3.5" />
            Ver todas
          </Button>
        </div>
      ) : (
        pendientes && pendientes.cantidad > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/30 bg-warning-50 px-3 py-2 text-sm text-warning-text dark:bg-warning/10">
            <span className="flex items-center gap-2">
              <HandCoins className="h-4 w-4 shrink-0" />
              <span>
                {pendientes.cantidad === 1 ? "1 venta tiene" : `${pendientes.cantidad} ventas tienen`} saldo por cobrar
                {" · "}
                <span className="font-semibold">{formatPrice(pendientes.saldo)}</span>
              </span>
            </span>
            <Button variant="outline" size="sm" className="h-7 border-warning/40 bg-transparent" onClick={verPendientes}>
              Ver {pendientes.cantidad === 1 ? "la venta" : "las ventas"}
            </Button>
          </div>
        )
      )}

      <CobrarVentaDialog
        venta={ventaACobrar}
        onClose={() => setVentaACobrar(null)}
        onCobrado={() => {
          setVentaACobrar(null)
          mutate()
          mutatePendientes()
          mutateTotales()
        }}
      />

      {error && !isLoading && (
        <ErrorDeCarga que="las ventas" error={error} conDatos={!!data} onReintentar={() => mutate()} />
      )}

      {!(error && !data && !isLoading) && (
        <>
          {/* Desktop: Data Table */}
          <div className="hidden sm:block">
            <DataTable
              data={ventas}
              columns={columns}
              loading={isLoading}
              emptyMessage={hasActiveFilters ? "Ninguna venta coincide con los filtros" : "No hay ventas registradas"}
              emptyAction={hasActiveFilters ? { label: "Limpiar filtros", onClick: clearFilters } : undefined}
              keyExtractor={(venta) => venta.id}
              onRowClick={(venta) => router.push(`/ventas/${venta.id}`)}
              pagination={{
                page,
                pageSize,
                total,
                onPageChange: setPage,
                onPageSizeChange: setPageSize,
              }}
            />
          </div>

          {/* Mobile: Cards */}
          <div className="sm:hidden">
            {isLoading ? (
              <div className="space-y-2">
                {[...Array(3)].map((_, i) => (
                  <Card key={`skeleton-${i}`}>
                    <CardContent className="p-3">
                      <div className="h-4 bg-muted animate-pulse rounded w-1/3 mb-3" />
                      <div className="h-3 bg-muted animate-pulse rounded w-2/3 mb-2" />
                      <div className="h-3 bg-muted animate-pulse rounded w-1/2" />
                    </CardContent>
                  </Card>
                ))}
              </div>
            ) : ventas.length === 0 ? (
              hasActiveFilters ? (
                <EmptyState
                  icon={ShoppingCart}
                  title="Ninguna venta coincide con los filtros"
                  variant="search"
                  action={{ label: "Limpiar filtros", onClick: clearFilters }}
                />
              ) : (
                <EmptyState icon={ShoppingCart} title="Sin ventas" description="No hay ventas registradas todavía" variant="search" />
              )
            ) : (
              <>
                <ListaAnimada ids={ventas.map((x) => x.id)} className="space-y-2">
                  {ventas.map((venta) => (
                    <VentaMobileCard
                      key={venta.id}
                      venta={venta}
                      busqueda={debouncedSearch}
                      onClick={() => router.push(`/ventas/${venta.id}`)}
                    />
                  ))}
                </ListaAnimada>
                {total > pageSize && (
                  <div className="mt-4">
                    <DataTablePagination
                      page={page}
                      pageSize={pageSize}
                      total={total}
                      dataLength={ventas.length}
                      onPageChange={setPage}
                      onPageSizeChange={setPageSize}
                    />
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}

    </div>
  )
}
