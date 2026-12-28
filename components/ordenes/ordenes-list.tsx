"use client"

import { useTelefonoClienteOculto } from "@/hooks/use-telefono-cliente-oculto"
import { useState, useCallback, useMemo, useRef, useEffect } from "react"
import useSWR from "swr"
import { PullToRefresh } from "@/components/ui/pull-to-refresh"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { DatePicker } from "@/components/ui/date-picker"
import { DataTable, DataTablePagination, type Column } from "@/components/ui/data-table"
import { Badge, OrderStatusBadge } from "@/components/ui/badge"
import { ESTADO_ORDEN_UI, ESTADOS_ORDEN, getEstadoOrdenLabel } from "@/lib/estado-orden-ui"
import {
  Plus,
  Search,
  Eye,
  Trash2,
  Filter,
  X,
  CheckSquare,
  Printer,
  DollarSign,
  Layers,
  MoreHorizontal,
} from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { toast } from "sonner"
import Link from "next/link"
import { useRouter, useSearchParams, usePathname } from "next/navigation"
import { OrdenForm } from "./orden-form"
import { CobrarMultipleDialog } from "./cobrar-multiple-dialog"
import { usePuedeCobrar } from "@/hooks/use-puede-cobrar"
import { useModal } from "@/contexts/modal-context"
import { textoConfirmarEliminar } from "@/lib/ordenes/bloqueos"
import { ExportButton } from "@/components/export/export-button"
import { OrdenMobileCard } from "./orden-mobile-card"
import { PrecioOrden } from "./precio-orden"
import { pendienteOrden } from "@/lib/ordenes/pendiente"
import { CobroResumen } from "@/components/ui/cobro-resumen"
import { PracticaBadge } from "@/components/onboarding/practica-badge"
import { useBorrarPractica } from "@/components/onboarding/use-borrar-practica"
import { Card, CardContent } from "@/components/ui/card"
import { useCurrency, useTerminologia } from "@/contexts/currency-context"
import type { OrdenServicio, EstadoOrden } from "@/types"
import { useSession } from "next-auth/react"
import {
  parseOrdenesFiltros,
  serializeOrdenesFiltros,
  urlListaConFiltros,
  ordenesHref,
  apiParamsDeFiltroRapido,
  guardarUltimaListaOrdenes,
  type FiltroRapido,
  type OrdenesFiltros,
  type OrdenesSort,
} from "@/lib/ordenes/filtros-url"

import { ordenVencida, ordenVenceHoy } from "@/lib/ordenes/vencimiento"
import { ListaAnimada } from "@/components/ui/lista-animada"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"
import type { TextosEquipo } from "@/lib/textos-equipo"
import { minusculaInicial } from "@/lib/terminologia"
import { getRubro } from "@/lib/rubros"
import { ejemplosEquipo } from "@/lib/rubros/ejemplos-equipo"

const estadoOptions = ESTADOS_ORDEN.map((estado) => ({
  value: estado as string,
  label: ESTADO_ORDEN_UI[estado].label,
}))

// Estados fuera del cambio masivo porque cada uno necesita su propio paso desde el
// detalle de la orden:
// - Entregas (ENTREGADO*): firmas, saldo pendiente, garantía. El backend también
//   las rechaza en el PUT.
// - REPARADO: requiere capturar el costo final del arreglo (modal de cierre de
//   precio); en masivo no hay dónde cargarlo y las órdenes sin costo fallarían.
const ESTADOS_NO_MASIVOS = ["REPARADO", "ENTREGADO", "ENTREGADO_SIN_REPARACION", "ENTREGADO_SIN_COBRO"]
const estadoOptionsBulk = estadoOptions.filter((opt) => !ESTADOS_NO_MASIVOS.includes(opt.value))

/** Ejemplos que rotan en el buscador, con las palabras y los modelos del rubro. */
function ejemplosBusqueda(te: TextosEquipo, serie: string, rubro: string | null | undefined): string[] {
  const esElectronica = getRubro(rubro).id === "electronica"
  // "Ej: Fiesta, Gol Trend" -> "Fiesta". Sin ejemplo propio del rubro no se inventa uno.
  const ejemplo = ejemplosEquipo("", rubro).modelo.match(/^Ej: ([^,]+)/)?.[1]
  return [
    `Buscar por número: ${esElectronica ? "CEL040" : "040"}...`,
    "Buscar por cliente: Diego Alanis...",
    `Buscar por ${te.equipo}${ejemplo ? `: ${ejemplo}` : ""}...`,
    "Buscar por teléfono: 351789...",
    ...(esElectronica ? ["Buscar por IMEI: 358273..."] : []),
    `Buscar por ${minusculaInicial(serie)}...`,
  ]
}

type QuickFilterKey = FiltroRapido

function tieneFiltrosDePanel(f: OrdenesFiltros): boolean {
  return Boolean(
    f.estado || f.estadoCobro || f.tecnicoId || f.tipoDispositivo || f.marca ||
    f.conPresupuesto || f.conSena || f.fechaDesde || f.fechaHasta ||
    f.fechaPrometidaDesde || f.fechaPrometidaHasta || f.fechaEntregaDesde || f.fechaEntregaHasta
  )
}

interface OrdenesListProps {
  canRecepcionMultiple?: boolean
}

export function OrdenesList({ canRecepcionMultiple = false }: OrdenesListProps = {}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const pathname = usePathname()
  const { formatPrice, formatDate, timezone, rubro } = useCurrency()
  const te = useTextosEquipo()
  const term = useTerminologia()
  // Vencimiento por día en la zona de la organización (no por instante: la fecha
  // prometida se guarda a las 9:00 de Argentina).
  const isUrgente = (orden: OrdenServicio) => ordenVencida(orden.fechaPrometida, orden.estado, timezone)
  const isProximaAVencer = (orden: OrdenServicio) => ordenVenceHoy(orden.fechaPrometida, orden.estado, timezone)
  const { data: session } = useSession()
  // Quien no ve teléfonos tampoco busca por teléfono: no se le sugiere.
  const telefonoOculto = useTelefonoClienteOculto()
  const placeholders = ejemplosBusqueda(te, term("serie"), rubro).filter(
    (p) => !telefonoOculto || !p.includes("teléfono")
  )
  const isTecnico = session?.user?.role === "TECNICO"
  const isAdmin = session?.user?.role === "ADMIN"
  const puedeCobrar = usePuedeCobrar()
  const [showForm, setShowForm] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [tomando, setTomando] = useState<string | null>(null)
  const { alert, confirm, showError } = useModal()

  // Si llega ?fromTurno=<id>, abrir form de creación con prefill desde turno
  const fromTurnoId = searchParams?.get("fromTurno") || null
  const clienteIdParam = searchParams?.get("clienteId") || null
  useEffect(() => {
    if (fromTurnoId || clienteIdParam) setShowForm(true)
  }, [fromTurnoId, clienteIdParam])

  // ?nueva=1 (quick action, onboarding CTAs): open the creation form once and drop
  // the param so a refresh or closing the modal does not reopen it.
  const nuevaParam = searchParams?.get("nueva") === "1"
  useEffect(() => {
    if (!nuevaParam) return
    setShowForm(true)
    const next = new URLSearchParams(searchParams?.toString() ?? "")
    next.delete("nueva")
    const qs = next.toString()
    router.replace(qs ? `${pathname}?${qs}` : pathname)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nuevaParam])

  // Placeholder rotativo cada 3 segundos
  const [placeholderIdx, setPlaceholderIdx] = useState(0)
  useEffect(() => {
    const interval = setInterval(() => {
      setPlaceholderIdx((prev) => (prev + 1) % 60)
    }, 3000)
    return () => clearInterval(interval)
  }, [])

  // Bulk actions
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [bulkUpdating, setBulkUpdating] = useState(false)
  const [showCobrarMultiple, setShowCobrarMultiple] = useState(false)

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleSelectAll = () => {
    if (seleccionadas.length === seleccionables.length) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(seleccionables.map((o) => o.id)))
    }
  }

  const handleBulkEstado = async (nuevoEstado: EstadoOrden) => {
    if (seleccionadas.length === 0) return
    // Un cambio masivo toca N órdenes de una y cada una puede avisarle a su
    // cliente: se confirma antes, con la cantidad y el estado a la vista.
    const ids = seleccionadas.map((o) => o.id)
    const n = ids.length
    const cuantas = `${n} ${n === 1 ? "orden" : "órdenes"}`
    const cancela = nuevoEstado === "CANCELADO"
    const confirmado = await confirm({
      title: cancela ? `Cancelar ${cuantas}` : `Cambiar ${cuantas} a ${getEstadoOrdenLabel(nuevoEstado)}`,
      description: `Se va a cambiar el estado de ${n === 1 ? "la orden seleccionada" : `las ${n} órdenes seleccionadas`}. Si tenés los avisos automáticos activos, cada cliente recibe la notificación del cambio.`,
      // "Cancelar" a secas acá no dice si cancela las órdenes o el diálogo.
      confirmText: cancela ? `Sí, cancelar ${cuantas}` : "Cambiar estado",
      cancelText: "Volver",
      ...(cancela ? { variant: "danger" as const } : {}),
    })
    if (!confirmado) return
    setBulkUpdating(true)
    try {
      // El endpoint expone PUT, no PATCH: con PATCH todas las requests devolvían
      // 405 y el contador de éxitos quedaba en cero, pero igual se mostraba un
      // toast de éxito ("0 órdenes actualizadas").
      const results = await Promise.all(
        ids.map(async (id) => {
          const res = await fetch(`/api/ordenes/${id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ estado: nuevoEstado }),
          })
          if (res.ok) return { ok: true, error: null }
          const body = await res.json().catch(() => null)
          return { ok: false, error: body?.error ?? null }
        })
      )

      const exitosas = results.filter((r) => r.ok).length
      const fallidas = results.filter((r) => !r.ok)
      const label = getEstadoOrdenLabel(nuevoEstado)
      const detalle = fallidas.find((r) => r.error)?.error

      if (fallidas.length === 0) {
        toast.success(`${exitosas} ${exitosas === 1 ? "orden actualizada" : "órdenes actualizadas"} a ${label}`)
      } else if (exitosas === 0) {
        toast.error(detalle || `No se pudo actualizar ninguna orden a ${label}`)
      } else {
        toast.warning(
          `${exitosas} de ${results.length} actualizadas a ${label}.${detalle ? ` ${detalle}` : ""}`
        )
      }

      setSelectedIds(new Set())
      mutate()
    } catch (error) {
      toast.error("Error al actualizar órdenes")
    } finally {
      setBulkUpdating(false)
    }
  }

  // Filters: arrancan desde la URL (links del dashboard, volver desde el detalle,
  // recargar) y se escriben de vuelta en ella más abajo.
  const [inicial] = useState(() => parseOrdenesFiltros(searchParams))
  const [search, setSearch] = useState(inicial.search)
  const [debouncedSearch, setDebouncedSearch] = useState(inicial.search)
  const [estado, setEstado] = useState<EstadoOrden | "">(inicial.estado)
  const [fechaDesde, setFechaDesde] = useState(inicial.fechaDesde)
  const [fechaHasta, setFechaHasta] = useState(inicial.fechaHasta)
  const [tecnicoIdFilter, setTecnicoIdFilter] = useState(inicial.tecnicoId)
  const [tipoDispositivoFilter, setTipoDispositivoFilter] = useState(inicial.tipoDispositivo)
  const [marcaFilter, setMarcaFilter] = useState(inicial.marca)
  const [estadoCobroFilter, setEstadoCobroFilter] = useState(inicial.estadoCobro)
  const [conPresupuestoFilter, setConPresupuestoFilter] = useState<OrdenesFiltros["conPresupuesto"]>(inicial.conPresupuesto)
  const [conSenaFilter, setConSenaFilter] = useState<OrdenesFiltros["conSena"]>(inicial.conSena)
  const [fechaPrometidaDesde, setFechaPrometidaDesde] = useState(inicial.fechaPrometidaDesde)
  const [fechaPrometidaHasta, setFechaPrometidaHasta] = useState(inicial.fechaPrometidaHasta)
  const [fechaEntregaDesde, setFechaEntregaDesde] = useState(inicial.fechaEntregaDesde)
  const [fechaEntregaHasta, setFechaEntregaHasta] = useState(inicial.fechaEntregaHasta)
  // Si se llega con un filtro del panel ya aplicado, el panel arranca abierto para que se vea.
  const [showFilters, setShowFilters] = useState(() => tieneFiltrosDePanel(inicial))

  // Quick filter for vencimiento (separate from estado quick filters)
  const [quickFilterActive, setQuickFilterActive] = useState<QuickFilterKey | "">(inicial.filtro)

  // Fetch técnicos for filter dropdown
  const { data: tecnicosData } = useSWR(!isTecnico ? "/api/tecnicos" : null, leerApi)
  const tecnicos: { id: string; nombre: string }[] = Array.isArray(tecnicosData) ? tecnicosData : []

  // Fetch tipos de dispositivo for filter dropdown
  const { data: tiposData } = useSWR("/api/tipos-dispositivo", leerApi)
  const tiposDispositivo: { id: string; nombre: string; codigo: string }[] = Array.isArray(tiposData) ? tiposData : []

  const tecnicoQuickFilters = isTecnico ? [
    { label: "Sin diagnóstico", value: "RECIBIDO" as EstadoOrden },
    { label: "En reparación", value: "EN_REPARACION" as EstadoOrden },
    { label: "Esperando repuesto", value: "ESPERANDO_REPUESTO" as EstadoOrden },
    { label: "Listo para entregar", value: "REPARADO" as EstadoOrden },
  ] : []

  const generalQuickFilters: { label: string; value: QuickFilterKey }[] = [
    { label: "En curso", value: "activas" },
    { label: "Vencidas", value: "vencidas" },
    { label: "Vence hoy", value: "venceHoy" },
    { label: "Pendientes de cobro", value: "pendientesCobro" },
    ...(!isTecnico ? [{ label: "Sin técnico", value: "sinTecnico" as QuickFilterKey }] : []),
  ]

  // Sorting: null = orden por defecto del rol (el técnico ve primero lo que vence
  // antes). Sólo un orden elegido a mano va a la URL.
  const [sort, setSort] = useState<OrdenesSort | null>(inicial.sort)
  const sortKey = sort?.key ?? (isTecnico ? "fechaPrometida" : "fechaIngreso")
  const sortDirection = sort?.direction ?? (isTecnico ? "asc" : "desc")

  // Pagination
  const [page, setPage] = useState(inicial.page)
  const [pageSize, setPageSize] = useState(inicial.pageSize)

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

  // --- Filtros <-> URL -------------------------------------------------------
  const filtrosActuales: OrdenesFiltros = useMemo(() => ({
    search: debouncedSearch,
    estado,
    estadoCobro: estadoCobroFilter,
    tecnicoId: tecnicoIdFilter,
    tipoDispositivo: tipoDispositivoFilter,
    marca: marcaFilter,
    conPresupuesto: conPresupuestoFilter,
    conSena: conSenaFilter,
    fechaDesde,
    fechaHasta,
    fechaPrometidaDesde,
    fechaPrometidaHasta,
    fechaEntregaDesde,
    fechaEntregaHasta,
    filtro: quickFilterActive,
    page,
    pageSize,
    sort,
  }), [debouncedSearch, estado, estadoCobroFilter, tecnicoIdFilter, tipoDispositivoFilter, marcaFilter, conPresupuestoFilter, conSenaFilter, fechaDesde, fechaHasta, fechaPrometidaDesde, fechaPrometidaHasta, fechaEntregaDesde, fechaEntregaHasta, quickFilterActive, page, pageSize, sort])
  const filtrosQs = serializeOrdenesFiltros(filtrosActuales).toString()
  const urlFiltrosQs = serializeOrdenesFiltros(parseOrdenesFiltros(searchParams)).toString()

  // Último qs (canónico) visto de cada lado, y los que escribimos y la URL todavía
  // no reflejó: evita que una URL intermedia pise un filtro más nuevo.
  const ultimoUrlQs = useRef(urlFiltrosQs)
  const ultimoEstadoQs = useRef(filtrosQs)
  const escritosPendientes = useRef<string[]>([])

  // URL -> estado: navegación que no desmonta la lista (link "Órdenes" del menú
  // estando filtrado, atrás/adelante del navegador).
  useEffect(() => {
    if (urlFiltrosQs === ultimoUrlQs.current) return
    ultimoUrlQs.current = urlFiltrosQs
    const idx = escritosPendientes.current.indexOf(urlFiltrosQs)
    if (idx >= 0) {
      escritosPendientes.current.splice(0, idx + 1)
      return
    }
    if (urlFiltrosQs === ultimoEstadoQs.current) return
    ultimoEstadoQs.current = urlFiltrosQs
    const f = parseOrdenesFiltros(searchParams)
    if (debounceTimer.current) clearTimeout(debounceTimer.current)
    setSearch(f.search)
    setDebouncedSearch(f.search)
    setEstado(f.estado)
    setEstadoCobroFilter(f.estadoCobro)
    setTecnicoIdFilter(f.tecnicoId)
    setTipoDispositivoFilter(f.tipoDispositivo)
    setMarcaFilter(f.marca)
    setConPresupuestoFilter(f.conPresupuesto)
    setConSenaFilter(f.conSena)
    setFechaDesde(f.fechaDesde)
    setFechaHasta(f.fechaHasta)
    setFechaPrometidaDesde(f.fechaPrometidaDesde)
    setFechaPrometidaHasta(f.fechaPrometidaHasta)
    setFechaEntregaDesde(f.fechaEntregaDesde)
    setFechaEntregaHasta(f.fechaEntregaHasta)
    setQuickFilterActive(f.filtro)
    setPage(f.page)
    setPageSize(f.pageSize)
    setSort(f.sort)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlFiltrosQs])

  // Estado -> URL: replace (sin ensuciar el historial) y sin saltar al tope.
  // También recuerda la lista para el "volver" del detalle de la orden.
  useEffect(() => {
    guardarUltimaListaOrdenes(ordenesHref(filtrosActuales))
    if (filtrosQs === ultimoEstadoQs.current) return
    ultimoEstadoQs.current = filtrosQs
    if (filtrosQs === urlFiltrosQs) return
    escritosPendientes.current.push(filtrosQs)
    router.replace(urlListaConFiltros(pathname, searchParams ?? new URLSearchParams(), filtrosActuales), { scroll: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtrosQs])

  // Los filtros puestos, sin página ni orden: los mismos para la lista y para exportar.
  const filtrosApi = useMemo(() => {
    const params = new URLSearchParams()
    if (debouncedSearch) params.append("search", debouncedSearch)
    if (estado) params.append("estado", estado)
    if (fechaDesde) params.append("fechaDesde", fechaDesde)
    if (fechaHasta) params.append("fechaHasta", fechaHasta)
    if (tecnicoIdFilter) params.append("tecnicoId", tecnicoIdFilter)
    if (tipoDispositivoFilter) params.append("tipoDispositivo", tipoDispositivoFilter)
    if (marcaFilter) params.append("marca", marcaFilter)
    if (estadoCobroFilter) params.append("estadoCobro", estadoCobroFilter)
    if (conPresupuestoFilter) params.append("conPresupuesto", conPresupuestoFilter)
    if (conSenaFilter) params.append("conSena", conSenaFilter)
    if (fechaPrometidaDesde) params.append("fechaPrometidaDesde", fechaPrometidaDesde)
    if (fechaPrometidaHasta) params.append("fechaPrometidaHasta", fechaPrometidaHasta)
    if (fechaEntregaDesde) params.append("fechaEntregaDesde", fechaEntregaDesde)
    if (fechaEntregaHasta) params.append("fechaEntregaHasta", fechaEntregaHasta)
    // Quick filters that map to backend params
    for (const [key, value] of Object.entries(apiParamsDeFiltroRapido(quickFilterActive))) {
      params.append(key, value)
    }
    return params.toString()
  }, [debouncedSearch, estado, fechaDesde, fechaHasta, tecnicoIdFilter, tipoDispositivoFilter, marcaFilter, estadoCobroFilter, conPresupuestoFilter, conSenaFilter, fechaPrometidaDesde, fechaPrometidaHasta, fechaEntregaDesde, fechaEntregaHasta, quickFilterActive])
  const filtrosExportar = useMemo(() => Object.fromEntries(new URLSearchParams(filtrosApi)), [filtrosApi])

  // Construir URL con parámetros para SWR
  const apiUrl = useMemo(() => {
    const params = new URLSearchParams(filtrosApi)
    params.append("page", page.toString())
    params.append("limit", pageSize.toString())
    params.append("sortBy", sortKey)
    params.append("sortOrder", sortDirection)
    return `/api/ordenes?${params.toString()}`
  }, [filtrosApi, page, pageSize, sortKey, sortDirection])

  // SWR para fetching con caché
  const { data, error, isLoading, mutate } = useSWR(apiUrl, leerApi, {
    revalidateOnFocus: false,
    dedupingInterval: 5000,
    keepPreviousData: true,
  })

  // Extraer datos de la respuesta
  const ordenes: OrdenServicio[] = data?.data || []
  const total = data?.total || 0
  const { borrar: borrarPractica, borrando: borrandoPractica } = useBorrarPractica(() => mutate())
  // The practice order never joins bulk state changes or cobros.
  const seleccionables = ordenes.filter((o) => !o.esPractica)
  // Solo cuenta lo que está a la vista: al filtrar, buscar o cambiar de página quedaban
  // marcadas órdenes que ya no se veían y el cambio masivo las tocaba igual.
  const seleccionadas = seleccionables.filter((o) => selectedIds.has(o.id))

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSort({ key, direction: sortDirection === "asc" ? "desc" : "asc" })
    } else {
      setSort({ key, direction: "asc" })
    }
  }

  const handlePrint = async (e: React.MouseEvent, orden: OrdenServicio) => {
    e.stopPropagation()
    try {
      const res = await fetch(`/api/ordenes/${orden.id}/pdf`)
      if (!res.ok) throw new Error("Error al generar PDF")
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const printWindow = window.open(url, "_blank")
      if (printWindow) {
        printWindow.addEventListener("load", () => {
          printWindow.print()
        })
      }
    } catch (error) {
      toast.error("Error al imprimir la orden")
    }
  }

  // A TECNICO takes an unassigned order (opt-in org permission). The server
  // decides; a 409 means somebody else got it first, so refresh either way.
  const handleTomar = async (e: React.MouseEvent, orden: OrdenServicio) => {
    e.stopPropagation()
    setTomando(orden.id)
    try {
      const res = await fetch(`/api/ordenes/${orden.id}/tomar`, { method: "POST" })
      if (res.ok) {
        toast.success("Tomaste la orden")
      } else {
        const error = await res.json().catch(() => ({}))
        toast.error(error.error || "Error al tomar la orden")
      }
      mutate()
    } catch {
      toast.error("Error al tomar la orden")
    } finally {
      setTomando(null)
    }
  }

  const handleDelete = async (e: React.MouseEvent, orden: OrdenServicio) => {
    e.stopPropagation()
    const codigoDisplay = orden.codigoOrden || `#${orden.numeroOrden}`
    const confirmed = await confirm({
      title: "Eliminar orden",
      description: textoConfirmarEliminar(codigoDisplay),
      confirmText: "Eliminar",
      cancelText: "Cancelar",
      variant: "danger",
    })

    if (!confirmed) return

    setDeleting(orden.id)
    try {
      const res = await fetch(`/api/ordenes/${orden.id}`, {
        method: "DELETE",
      })

      if (!res.ok) {
        const error = await res.json()
        await alert({
          title: res.status === 409 ? "No se puede eliminar" : "Error",
          description: error.error || "Error al eliminar la orden",
          variant: "error",
        })
        return
      }

      mutate() // Revalidar datos con SWR
    } catch (error) {
      console.error("Error deleting orden:", error)
      await showError("Error al eliminar la orden")
    } finally {
      setDeleting(null)
    }
  }

  const clearFilters = () => {
    setSearch("")
    setDebouncedSearch("")
    setEstado("")
    setFechaDesde("")
    setFechaHasta("")
    setTecnicoIdFilter("")
    setTipoDispositivoFilter("")
    setMarcaFilter("")
    setEstadoCobroFilter("")
    setConPresupuestoFilter("")
    setConSenaFilter("")
    setFechaPrometidaDesde("")
    setFechaPrometidaHasta("")
    setFechaEntregaDesde("")
    setFechaEntregaHasta("")
    setQuickFilterActive("")
    setPage(1)
  }

  const applyQuickFilter = (value: EstadoOrden) => {
    setEstado(estado === value ? "" : value)
    setPage(1)
  }

  const applyGeneralQuickFilter = (value: QuickFilterKey) => {
    setQuickFilterActive(quickFilterActive === value ? "" : value)
    setPage(1)
  }

  const hasActiveFilters = search || estado || fechaDesde || fechaHasta || tecnicoIdFilter || tipoDispositivoFilter || marcaFilter || estadoCobroFilter || conPresupuestoFilter || conSenaFilter || fechaPrometidaDesde || fechaPrometidaHasta || fechaEntregaDesde || fechaEntregaHasta || quickFilterActive

  const columns: Column<OrdenServicio>[] = [
    {
      key: "select",
      header: "",
      className: "w-[40px]",
      render: (orden) =>
        orden.esPractica ? null : (
          <input
            type="checkbox"
            checked={selectedIds.has(orden.id)}
            onChange={(e) => {
              e.stopPropagation()
              toggleSelect(orden.id)
            }}
            onClick={(e) => e.stopPropagation()}
            aria-label={`Seleccionar ${orden.codigoOrden || `#${orden.numeroOrden}`}`}
            className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary cursor-pointer"
          />
        ),
    },
    {
      key: "numeroOrden",
      header: "# Orden",
      sortable: true,
      className: "font-medium min-w-[100px]",
      render: (orden) => (
        <div className="flex flex-col items-start gap-1">
          <span className="text-primary font-semibold">
            {orden.codigoOrden || `#${orden.numeroOrden}`}
          </span>
          {orden.esPractica && <PracticaBadge conAviso className="max-w-[220px]" />}
          {isTecnico && !orden.tecnicoId && (
            <Badge variant="warningSoft">Sin asignar</Badge>
          )}
          {isTecnico && orden.puedeTomar && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              disabled={tomando === orden.id}
              onClick={(e) => handleTomar(e, orden)}
            >
              Tomar orden
            </Button>
          )}
        </div>
      ),
    },
    {
      key: "estado",
      header: "Estado",
      sortable: true,
      render: (orden) => (
        <div className="flex flex-col gap-0.5">
          <OrderStatusBadge status={orden.estado} showIcon />
          {isUrgente(orden) && (
            <span className="text-xs font-medium text-destructive-text">Vencida</span>
          )}
          {isProximaAVencer(orden) && (
            <span className="text-xs font-medium text-warning-text">Vence hoy</span>
          )}
        </div>
      ),
    },
    {
      key: "cliente",
      header: "Cliente",
      sortable: false,
      className: "min-w-[140px]",
      render: (orden) => (
        <div>
          <div className="font-medium">{orden.cliente?.nombre || "-"}</div>
          <div className="text-xs text-muted-foreground">
            {orden.cliente?.telefono}
          </div>
        </div>
      ),
    },
    {
      key: "dispositivo",
      header: te.Equipo,
      sortable: true,
      className: "min-w-[150px]",
      render: (orden) => (
        <div>
          <div>{orden.dispositivo}</div>
          <div className="text-xs text-muted-foreground">
            {orden.tipoDispositivo} {orden.marca && `• ${orden.marca}`}
          </div>
        </div>
      ),
    },
    {
      key: "tecnico",
      header: "Técnico",
      sortable: false,
      hideOnTablet: true,
      className: "min-w-[110px]",
      render: (orden) => orden.tecnico?.nombre || "-",
    },
    {
      key: "fechaIngreso",
      header: "Fecha de ingreso",
      sortable: true,
      hideOnTablet: true,
      className: "min-w-[110px]",
      render: (orden) => formatDate(orden.fechaIngreso),
    },
    {
      key: "presupuesto",
      header: "Presupuesto",
      sortable: true,
      headerClassName: "text-right",
      className: "text-right min-w-[120px]",
      hideOnMobile: true,
      render: (orden) => <PrecioOrden orden={orden} />,
    },
    {
      key: "cobro",
      header: "Cobro",
      sortable: false,
      hideOnMobile: true,
      className: "min-w-[120px]",
      render: (orden) => (
        <CobroResumen estadoPago={orden.estadoPago} saldoPendiente={orden.saldoPendiente} montoEstado={orden.montoEstado} />
      ),
    },
    {
      key: "actions",
      header: "",
      className: "w-auto sm:w-[130px]",
      render: (orden) => (
        <div role="group" className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <Link href={`/ordenes/${orden.id}`}>
            <Button variant="ghost" size="icon" aria-label="Ver orden">
              <Eye className="h-4 w-4" />
            </Button>
          </Link>
          {orden.esPractica ? (
            isAdmin && (
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground hover:text-destructive-text"
                onClick={(e) => {
                  // DataTable row clicks do not stop propagation: without this the row opens the order.
                  e.stopPropagation()
                  void borrarPractica()
                }}
                disabled={borrandoPractica}
              >
                <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Borrar práctica
              </Button>
            )
          ) : (
            <>
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground hover:text-primary"
                onClick={(e) => handlePrint(e, orden)}
                title="Imprimir"
                aria-label="Imprimir"
              >
                <Printer className="h-4 w-4" />
              </Button>
              {!isTecnico && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-destructive-text"
                  onClick={(e) => handleDelete(e, orden)}
                  disabled={deleting === orden.id}
                  aria-label="Eliminar"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </>
          )}
        </div>
      ),
    },
  ]

  const visibleColumns = isTecnico ? columns.filter(c => c.key !== "tecnico") : columns

  return (
    <>
    <PullToRefresh onRefresh={() => mutate()} disabled={showForm}>
    <div className="space-y-4">
      {/* Header */}
      {/* Phones: search, filters and an overflow menu share ONE row */}
      <div className="flex flex-row gap-2 sm:gap-4 items-center justify-between">
        <div className="flex-1 w-full sm:w-auto">
          <div className="relative w-full sm:max-w-sm">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              aria-label="Buscar órdenes"
              placeholder={
                placeholders[placeholderIdx % placeholders.length]
              }
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
              className="pl-10 pr-9 w-full"
            />
            {search && (
              <button
                type="button"
                onClick={() => handleSearchChange("")}
                aria-label="Limpiar búsqueda"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 sm:w-auto flex-nowrap">
          {/* Phones: icon-only filter toggle with a dot when filters apply */}
          <Button
            variant={showFilters ? "secondary" : "outline"}
            size="icon"
            onClick={() => setShowFilters(!showFilters)}
            className="relative sm:hidden"
            aria-label="Filtros"
            aria-expanded={showFilters}
          >
            <Filter className="h-4 w-4" />
            {hasActiveFilters && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-primary" aria-hidden />}
          </Button>
          {(!isTecnico || canRecepcionMultiple) && (
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="icon" className="sm:hidden" aria-label="Más opciones" title="Más opciones">
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-56 p-1 space-y-1">
                {canRecepcionMultiple && (
                  <Button asChild variant="ghost" className="w-full justify-start">
                    <Link href="/ordenes/recepcion">
                      <Layers className="h-4 w-4 mr-2" />
                      Recibir {te.g("varios", "varias")} {te.equipos}
                    </Link>
                  </Button>
                )}
                {!isTecnico && (
                  <ExportButton
                    entity="ordenes"
                    filters={filtrosExportar}
                    variant="ghost"
                    className="w-full justify-start"
                  />
                )}
              </PopoverContent>
            </Popover>
          )}
          <Button
            variant={showFilters ? "secondary" : "outline"}
            size="sm"
            onClick={() => setShowFilters(!showFilters)}
            className="gap-2 max-sm:hidden"
          >
            <Filter className="h-4 w-4" />
            Filtros
            {hasActiveFilters && (
              <span className="ml-1 rounded-full bg-primary text-primary-foreground text-xs px-1.5">
                !
              </span>
            )}
          </Button>
          {!isTecnico && (
            <div className="max-sm:hidden">
            <ExportButton
              entity="ordenes"
              filters={filtrosExportar}
              variant="outline"
              size="sm"
            />
            </div>
          )}
          {canRecepcionMultiple && (
            <Button asChild variant="outline" size="sm" className="gap-1.5 max-sm:hidden">
              <Link href="/ordenes/recepcion">
                <Layers className="h-4 w-4" />
                Recibir {te.g("varios", "varias")} {te.equipos}
              </Link>
            </Button>
          )}
          {/* Phones: the floating "Nueva orden" button below replaces this one */}
          <Button onClick={() => setShowForm(true)} size="sm" className="gap-1.5 ml-auto max-sm:hidden">
            <Plus className="h-4 w-4" />
            Nueva
          </Button>
        </div>
      </div>

      {/* Quick filter chips */}
      <div className="flex gap-2 overflow-x-auto snap-x snap-mandatory scroll-px-4 -mx-4 px-4 pb-1 [&::-webkit-scrollbar]:hidden sm:overflow-visible sm:mx-0 sm:px-0 sm:flex-wrap">
        {/* Estado quick filters for tecnico */}
        {isTecnico && tecnicoQuickFilters.map((qf) => (
          <button
            key={qf.value}
            type="button"
            aria-pressed={estado === qf.value}
            onClick={() => applyQuickFilter(qf.value)}
            className={`snap-start shrink-0 inline-flex items-center rounded-full px-3 py-1 text-xs font-medium transition-colors border ${
              estado === qf.value
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-background text-muted-foreground border-border hover:border-primary/50 hover:text-foreground"
            }`}
          >
            {qf.label}
          </button>
        ))}
        {/* General quick filters for all roles */}
        {generalQuickFilters.map((qf) => (
          <button
            key={qf.value}
            type="button"
            aria-pressed={quickFilterActive === qf.value}
            onClick={() => applyGeneralQuickFilter(qf.value)}
            className={`snap-start shrink-0 inline-flex items-center rounded-full px-3 py-1 text-xs font-medium transition-colors border ${
              quickFilterActive === qf.value
                ? qf.value === "vencidas" ? "bg-destructive text-destructive-foreground border-destructive"
                  : qf.value === "venceHoy" ? "bg-warning text-warning-foreground border-warning"
                  : "bg-primary text-primary-foreground border-primary"
                : "bg-background text-muted-foreground border-border hover:border-primary/50 hover:text-foreground"
            }`}
          >
            {qf.label}
          </button>
        ))}
      </div>

      {/* Filters Panel */}
      {showFilters && (
        <div className="space-y-3 p-4 bg-muted/30 rounded-lg border">
          {/* Row 1: Estado, Técnico, Tipo dispositivo */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
            <Select
              value={estado || "all"}
              onValueChange={(value) => {
                setEstado(value === "all" ? "" : value as EstadoOrden)
                setPage(1)
              }}
            >
              <SelectTrigger aria-label="Filtrar por estado">
                <SelectValue placeholder="Todos los estados" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los estados</SelectItem>
                {estadoOptions.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {!isTecnico && (
              <Select
                value={tecnicoIdFilter || "all"}
                onValueChange={(value) => {
                  setTecnicoIdFilter(value === "all" ? "" : value)
                  setPage(1)
                }}
              >
                <SelectTrigger aria-label="Filtrar por técnico">
                  <SelectValue placeholder="Todos los técnicos" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos los técnicos</SelectItem>
                  {tecnicos.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.nombre}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <Select
              value={tipoDispositivoFilter || "all"}
              onValueChange={(value) => {
                setTipoDispositivoFilter(value === "all" ? "" : value)
                setPage(1)
              }}
            >
              <SelectTrigger aria-label={`Filtrar por tipo de ${te.equipo}`}>
                <SelectValue placeholder="Todos los tipos" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los tipos</SelectItem>
                {tiposDispositivo.map((t) => (
                  <SelectItem key={t.id || t.codigo} value={t.codigo}>
                    {t.nombre}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Input
              aria-label="Filtrar por marca"
              placeholder="Filtrar por marca..."
              value={marcaFilter}
              onChange={(e) => {
                setMarcaFilter(e.target.value)
                setPage(1)
              }}
              className="h-9"
            />
          </div>

          {/* Row 2: Estado cobro, Presupuesto, Seña, Fechas ingreso */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
            <Select
              value={estadoCobroFilter || "all"}
              onValueChange={(value) => {
                setEstadoCobroFilter(value === "all" ? "" : value)
                setPage(1)
              }}
            >
              <SelectTrigger aria-label="Filtrar por estado de cobro">
                <SelectValue placeholder="Estado de cobro" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los cobros</SelectItem>
                <SelectItem value="PENDIENTE">Pendiente</SelectItem>
                <SelectItem value="PARCIAL">Parcial</SelectItem>
                <SelectItem value="COBRADO">Cobrado</SelectItem>
              </SelectContent>
            </Select>

            <Select
              value={conPresupuestoFilter || "all"}
              onValueChange={(value) => {
                setConPresupuestoFilter(value === "si" || value === "no" ? value : "")
                setPage(1)
              }}
            >
              <SelectTrigger aria-label="Filtrar por presupuesto">
                <SelectValue placeholder="Presupuesto" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Con/sin presupuesto</SelectItem>
                <SelectItem value="si">Con presupuesto</SelectItem>
                <SelectItem value="no">Sin presupuesto</SelectItem>
              </SelectContent>
            </Select>

            <Select
              value={conSenaFilter || "all"}
              onValueChange={(value) => {
                setConSenaFilter(value === "si" || value === "no" ? value : "")
                setPage(1)
              }}
            >
              <SelectTrigger aria-label="Filtrar por seña">
                <SelectValue placeholder="Seña" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Con/sin seña</SelectItem>
                <SelectItem value="si">Con seña</SelectItem>
                <SelectItem value="no">Sin seña</SelectItem>
              </SelectContent>
            </Select>

            <DatePicker
              placeholder="Ingreso desde"
              value={fechaDesde}
              onChange={(value) => {
                setFechaDesde(value)
                setPage(1)
              }}
            />
          </div>

          {/* Row 3: Fechas */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
            <DatePicker
              placeholder="Ingreso hasta"
              value={fechaHasta}
              onChange={(value) => {
                setFechaHasta(value)
                setPage(1)
              }}
            />

            <DatePicker
              placeholder="Prometida desde"
              value={fechaPrometidaDesde}
              onChange={(value) => {
                setFechaPrometidaDesde(value)
                setPage(1)
              }}
            />

            <DatePicker
              placeholder="Prometida hasta"
              value={fechaPrometidaHasta}
              onChange={(value) => {
                setFechaPrometidaHasta(value)
                setPage(1)
              }}
            />

            <DatePicker
              placeholder="Entrega desde"
              value={fechaEntregaDesde}
              onChange={(value) => {
                setFechaEntregaDesde(value)
                setPage(1)
              }}
            />

            <DatePicker
              placeholder="Entrega hasta"
              value={fechaEntregaHasta}
              onChange={(value) => {
                setFechaEntregaHasta(value)
                setPage(1)
              }}
            />

            {hasActiveFilters && (
              <Button
                variant="ghost"
                size="sm"
                onClick={clearFilters}
                className="gap-1 text-muted-foreground h-9"
              >
                <X className="h-4 w-4" />
                Limpiar filtros
              </Button>
            )}
          </div>
        </div>
      )}

      {showForm && (
        <OrdenForm
          inSheet
          fromTurnoId={fromTurnoId || undefined}
          initialClienteId={clienteIdParam || undefined}
          onClose={() => {
            setShowForm(false)
            if (fromTurnoId || clienteIdParam) router.replace(pathname)
          }}
          onSuccess={() => {
            setShowForm(false)
            if (fromTurnoId || clienteIdParam) router.replace(pathname)
            mutate()
          }}
        />
      )}

      {/* Cobro múltiple de órdenes seleccionadas */}
      {showCobrarMultiple && (
        <CobrarMultipleDialog
          open={showCobrarMultiple}
          onOpenChange={(open) => setShowCobrarMultiple(open)}
          ordenesPreseleccionadas={seleccionadas
            .map(o => ({
              id: o.id,
              numeroOrden: o.numeroOrden,
              codigoOrden: o.codigoOrden,
              dispositivo: o.dispositivo,
              costoFinal: o.costoFinal || 0,
              totalCobrado: o.totalCobrado || 0,
              descuentoCobro: o.descuentoCobro || 0,
              pendiente: Math.max(0, pendienteOrden({
                costoFinal: o.costoFinal || 0,
                totalCobrado: o.totalCobrado || 0,
                descuentoCobro: o.descuentoCobro || 0,
                aplicadoNotasCredito: o.aplicadoNotasCredito ?? 0,
              })),
              estadoCobro: o.estadoCobro || "PENDIENTE",
              estado: o.estado,
            }))
            .filter(o => o.pendiente > 0)
          }
          onSuccess={() => {
            setShowCobrarMultiple(false)
            setSelectedIds(new Set())
            mutate()
          }}
        />
      )}

      {/* Total count + bulk actions */}
      {!isLoading && total > 0 && (
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {seleccionables.length > 0 && (
              <button
                type="button"
                onClick={toggleSelectAll}
                className="flex items-center gap-1.5 text-xs sm:text-sm text-muted-foreground hover:text-foreground transition-colors"
              >
                <CheckSquare className="h-4 w-4" />
                {seleccionadas.length > 0
                  ? `${seleccionadas.length} seleccionada${seleccionadas.length > 1 ? "s" : ""}`
                  : "Seleccionar"}
              </button>
            )}
            {seleccionadas.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value=""
                  onValueChange={(value) => handleBulkEstado(value as EstadoOrden)}
                  disabled={bulkUpdating}
                >
                  <SelectTrigger
                    className="h-8 w-full sm:w-auto sm:min-w-[180px] text-xs"
                    aria-label="Cambiar el estado de las seleccionadas"
                  >
                    <SelectValue placeholder="Cambiar estado a..." />
                  </SelectTrigger>
                  <SelectContent>
                    {estadoOptionsBulk.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {puedeCobrar && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs gap-1.5"
                    onClick={() => setShowCobrarMultiple(true)}
                  >
                    <DollarSign className="h-3.5 w-3.5" />
                    Cobrar
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedIds(new Set())}
                  className="h-8 text-xs"
                >
                  Quitar selección
                </Button>
              </div>
            )}
          </div>
          <div className="text-xs text-muted-foreground sm:text-sm">
            Mostrando {ordenes.length} de {total} órdenes
            {hasActiveFilters && " (filtradas)"}
          </div>
        </div>
      )}

      {error && !isLoading && (
        <ErrorDeCarga que="las órdenes" error={error} conDatos={!!data} onReintentar={() => mutate()} />
      )}

      {!(error && !data && !isLoading) && (
        <>
          {/* Desktop: Data Table */}
          <div className="hidden sm:block">
            <DataTable
              data={ordenes}
              columns={visibleColumns}
              keyExtractor={(orden) => orden.id}
              loading={isLoading}
              emptyMessage={
                hasActiveFilters
                  ? "Ninguna orden coincide con los filtros"
                  : "No hay órdenes registradas. Creá tu primera orden con el botón + Nueva"
              }
              emptyAction={hasActiveFilters ? { label: "Limpiar filtros", onClick: clearFilters } : undefined}
              sortKey={sortKey}
              sortDirection={sortDirection}
              onSort={handleSort}
              onRowClick={(orden) => router.push(`/ordenes/${orden.id}`)}
              rowClassName={(orden) =>
                isUrgente(orden)
                  ? "border-l-3 border-l-red-400 dark:border-l-red-500 bg-red-50/30 dark:bg-red-950/10"
                  : isProximaAVencer(orden)
                    ? "border-l-3 border-l-orange-400 dark:border-l-orange-500 bg-orange-50/30 dark:bg-orange-950/10"
                    : ""
              }
              pagination={{
                page,
                pageSize,
                total,
                onPageChange: setPage,
                onPageSizeChange: (size) => {
                  setPageSize(size)
                  setPage(1)
                },
              }}
            />
          </div>

          {/* Mobile: Cards (pb: room so the floating "Nueva orden" never covers the last one) */}
          <div className="sm:hidden pb-16">
            {isLoading ? (
              <div className="space-y-3">
                {[...Array(3)].map((_, i) => (
                  <Card key={`skeleton-${i}`}>
                    <CardContent className="p-4">
                      <div className="h-4 bg-muted animate-pulse rounded w-1/3 mb-3" />
                      <div className="h-3 bg-muted animate-pulse rounded w-2/3 mb-2" />
                      <div className="h-3 bg-muted animate-pulse rounded w-1/2" />
                    </CardContent>
                  </Card>
                ))}
              </div>
            ) : ordenes.length === 0 && hasActiveFilters ? (
              <Card>
                <CardContent className="py-8 text-center">
                  <p className="text-sm text-muted-foreground mb-3">Ninguna orden coincide con los filtros</p>
                  <Button size="sm" variant="outline" onClick={clearFilters}>
                    Limpiar filtros
                  </Button>
                </CardContent>
              </Card>
            ) : ordenes.length === 0 ? (
              <Card>
                <CardContent className="py-8 text-center">
                  <p className="text-sm text-muted-foreground mb-3">No hay órdenes registradas</p>
                  <div className="flex flex-col items-center gap-2">
                    <Button size="sm" onClick={() => setShowForm(true)} className="gap-1.5">
                      <Plus className="h-4 w-4" />
                      Crear primera orden
                    </Button>
                    {canRecepcionMultiple && (
                      <Button asChild variant="outline" size="sm" className="gap-1.5">
                        <Link href="/ordenes/recepcion">
                          <Layers className="h-4 w-4" />
                          Recibir {te.g("varios", "varias")} {te.equipos}
                        </Link>
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ) : (
              <>
                <ListaAnimada ids={ordenes.map((x) => x.id)} className="space-y-2">
                  {ordenes.map((orden) => (
                    <OrdenMobileCard
                      key={orden.id}
                      orden={orden}
                      onDelete={handleDelete}
                      onPrint={handlePrint}
                      deleting={deleting === orden.id}
                      onClick={() => router.push(`/ordenes/${orden.id}`)}
                      hideDelete={isTecnico}
                      onBorrarPractica={isAdmin ? () => void borrarPractica() : undefined}
                      borrandoPractica={borrandoPractica}
                    />
                  ))}
                </ListaAnimada>
                {total > pageSize && (
                  <div className="mt-4">
                    <DataTablePagination
                      page={page}
                      pageSize={pageSize}
                      total={total}
                      dataLength={ordenes.length}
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
          </div>
        </>
      )}
    </div>
    </PullToRefresh>

    {/* Phones/app: creating an order is the main action, so it floats above
        the bottom nav and is always one tap away, whatever the scroll.
        Outside PullToRefresh: its pull transform would drag a fixed child. */}
    {!showForm && (
      <Button
        onClick={() => setShowForm(true)}
        className="sm:hidden fixed right-4 bottom-[calc(4rem+env(safe-area-inset-bottom,0px)+1rem)] z-40 h-12 gap-2 rounded-full px-5 text-sm font-semibold shadow-lg"
      >
        <Plus className="h-5 w-5" />
        Nueva orden
      </Button>
    )}
    </>
  )
}
