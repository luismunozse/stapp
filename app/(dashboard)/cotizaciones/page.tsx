"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { useSearchParams, useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import useSWR from "swr"
import { puedeEditar } from "@/lib/cotizacion-puede-revisar"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { StatusPill } from "@/components/ui/status-pill"
import { estadoConfig } from "@/components/cotizaciones/estado-config"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  Receipt,
  Plus,
  Send,
  Edit,
  Trash2,
  CheckCircle,
  XCircle,
  Clock,
  Mail,
  PenTool,
  Download,
  Link2,
  Search,
  Copy,
  ChevronLeft,
  ChevronRight,
  ShoppingCart,
  Eye,
  BookmarkPlus,
  LayoutGrid,
  LayoutList,
  FileText,
  Wrench,
  ArrowLeftRight,
  Paperclip,
  Filter,
  MoreHorizontal,
  CalendarPlus,
} from "lucide-react"

import { WhatsAppIcon } from "@/components/icons/whatsapp-icon"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useCurrency } from "@/contexts/currency-context"
import { generateWhatsAppUrl } from "@/lib/notifications/whatsapp-templates"
import { CotizacionForm } from "@/components/cotizaciones/cotizacion-form"
import { CambiarCotizacionPresupuesto, CotizacionPresupuesto } from "@/components/cotizaciones/cotizacion-presupuesto"
import { puedeRecotizar } from "@/lib/currency/presupuesto-divisa"
import { CotizacionApprovalDialog } from "@/components/cotizaciones/cotizacion-approval-dialog"
import { ConvertirVentaDialog } from "@/components/cotizaciones/convertir-venta-dialog"
import { puedeVenderCotizacion } from "@/lib/cotizaciones/puede-vender"
import { OrdenSelector, type OrdenLite } from "@/components/cotizaciones/orden-selector"
import { SignatureDisplay } from "@/components/firma/signature-display"
import { GuardarPlantillaDialog } from "@/components/cotizaciones/guardar-plantilla-dialog"
import { AVISO_SIGUE_EN_BORRADOR } from "@/lib/cotizaciones-aviso-borrador"
import { useModal } from "@/contexts/modal-context"
import { toast } from "sonner"
import { PageShell } from "@/components/ui/page-shell"
import { EmptyState } from "@/components/ui/empty-state"
import { useHasFeature } from "@/hooks/use-subscription"
import Link from "next/link"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { TurnoFormDialog, type TurnoPrefill } from "@/components/agenda/turno-form-dialog"

interface Cotizacion {
  id: string
  numeroCotizacion: string
  estado: string
  fechaVencimiento: string | null
  notas: string | null
  subtotal: number
  iva: number
  total: number
  createdAt: string
  publicToken: string | null
  firmaAprobacion: string | null
  firmaMime: string | null
  fechaAprobacion: string | null
  clienteNombre?: string | null
  clienteEmail?: string | null
  clienteTelefono?: string | null
  clienteId?: string | null
  ordenId?: string | null
  ordenNumero?: number | null
  sectorId?: string | null
  terminos?: string | null
  descuentoGlobalTipo?: string | null
  descuentoGlobalValor?: number | null
  ivaPorcentaje?: number | null
  vistoAt?: string | null
  vistoCount?: number
  motivoRechazo?: string | null
  origen?: string | null
  tipo?: "ORDEN" | "PRESUPUESTO"
  equipo?: {
    dispositivo: string
    tipoDispositivoId?: string | null
    tipoDispositivo?: string | null
    marca?: string | null
    modelo?: string | null
    color?: string | null
    imei?: string | null
    numeroSerie?: string | null
    sinRevisar?: boolean
    problemaReportado: string
  } | null
  checklist?: {
    templateId: string
    tipoDispositivoId?: string | null
    valores: Record<string, boolean | string | null>
    notas?: string | null
  } | null
  convertidaAOrdenId?: string | null
  ventaId?: string | null
  reemplazadaPor?: string | null
  items: {
    id: string
    descripcion: string
    cantidad: number
    precioUnitario: number
    subtotal: number
    unidad?: string
    descuentoTipo?: string
    descuentoValor?: number
    /** Solo en líneas en divisa (S7). */
    monedaOrigen?: "USD" | "EUR" | null
    precioOrigen?: number | null
    tipoCambio?: number | null
  }[]
}

interface PaginatedResponse {
  data: Cotizacion[]
  total: number
  page: number
  limit: number
  totalPages: number
}


const fetcher = (url: string) => fetch(url).then(res => res.json())

export default function CotizacionesPage() {
  const { formatPrice, formatDate, pais, moduloAgenda } = useCurrency()
  // Turno que se está agendando desde un presupuesto (null = diálogo cerrado).
  const [turnoDesde, setTurnoDesde] = useState<TurnoPrefill | null>(null)
  const { data: session } = useSession()
  // Cost/margin data is ADMIN-only (see components/ordenes/orden-detail.tsx's isAdmin gate).
  const mostrarCostos = session?.user?.role === "ADMIN"
  const [showForm, setShowForm] = useState(false)
  const [showTipoSelector, setShowTipoSelector] = useState(false)
  const [formTipo, setFormTipo] = useState<"ORDEN" | "PRESUPUESTO">("ORDEN")
  const [nuevoClienteId, setNuevoClienteId] = useState<string | null>(null)
  const [editingCotizacion, setEditingCotizacion] = useState<Cotizacion | null>(null)
  const [sendingId, setSendingId] = useState<string | null>(null)
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null)
  const [convertingOrdenId, setConvertingOrdenId] = useState<string | null>(null)
  const [approvingCotizacion, setApprovingCotizacion] = useState<Cotizacion | null>(null)
  const [convertingCotizacion, setConvertingCotizacion] = useState<Cotizacion | null>(null)
  const [linkingCotizacion, setLinkingCotizacion] = useState<Cotizacion | null>(null)
  const [linkOrdenId, setLinkOrdenId] = useState<string | null>(null)
  const [plantillaDesde, setPlantillaDesde] = useState<Cotizacion | null>(null)
  const [savingPlantilla, setSavingPlantilla] = useState(false)
  const [linkLoading, setLinkLoading] = useState(false)
  const formRef = useRef<HTMLDivElement | null>(null)
  const [search, setSearch] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [estadoFilter, setEstadoFilter] = useState("TODOS")
  const [page, setPage] = useState(1)
  const [viewMode, setViewMode] = useState<"cards" | "list">("cards")
  // Mobile/app: the status filter stays folded behind an icon until asked for.
  const [filtrosMovilAbiertos, setFiltrosMovilAbiertos] = useState(false)
  const { hasFeature: hasCotizaciones, loading: cotizacionesLoading } = useHasFeature("cotizaciones_online")
  const canCrear = cotizacionesLoading || hasCotizaciones

  // Convertir a ORDEN de servicio es de ADMIN, y siempre lo fue. El botón, en
  // cambio, nunca miró el rol: al técnico se le dibujaba igual y sólo se
  // enteraba al apretarlo, contra un 403. Un botón que siempre falla es una
  // mentira en pantalla, así que acá se esconde.
  const puedeConvertirAOrden = session?.user?.role === "ADMIN"

  // Convertir a VENTA (el cobro) es de ADMIN, más el TECNICO cuyo taller
  // habilitó `tecnicos_cobran_cotizaciones` (migración 322). El flag vive en la
  // BD, así que hay que ir a buscarlo; para el ADMIN no hay nada que preguntar.
  //
  // Sólo un `false` EXPLÍCITO esconde el botón. Un chequeo que no se pudo
  // completar —503, la columna todavía sin migrar— NO es una negativa, y
  // tratarlo como tal le sacaría el cobro a un técnico que sí tiene el permiso
  // (la misma denegación fabricada que ya se corrigió en /api/org/features y en
  // el gate del POS). Dejarlo visible no abre nada: el POST sigue pasando por
  // requireCotizacionCobroAccess(), que es fail-closed del lado del servidor.
  const role = session?.user?.role
  const [tecnicoCobraCotizaciones, setTecnicoCobraCotizaciones] = useState(true)
  useEffect(() => {
    if (role !== "TECNICO") return
    let cancelado = false
    fetch("/api/org/features", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelado || !d) return
        setTecnicoCobraCotizaciones(!!d.tecnicosCobranCotizaciones)
      })
      .catch(() => {})
    return () => {
      cancelado = true
    }
  }, [role])
  const puedeConvertirAVenta = role === "ADMIN" || (role === "TECNICO" && tecnicoCobraCotizaciones)

  // Persistir preferencia de vista
  useEffect(() => {
    const saved = typeof window !== "undefined" ? localStorage.getItem("cotizaciones-view-mode") : null
    if (saved === "list" || saved === "cards") setViewMode(saved)
  }, [])
  useEffect(() => {
    if (typeof window !== "undefined") localStorage.setItem("cotizaciones-view-mode", viewMode)
  }, [viewMode])
  const { alert, confirm, showError, showSuccess, showWarning } = useModal()

  // Debounce search 300ms
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search)
      setPage(1) // reset to page 1 on new search
    }, 300)
    return () => clearTimeout(timer)
  }, [search])

  // Reset page when estado filter changes
  useEffect(() => {
    setPage(1)
  }, [estadoFilter])

  // Scroll form into view when opening create/edit
  useEffect(() => {
    if (showForm || editingCotizacion) {
      requestAnimationFrame(() => {
        formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
      })
    }
  }, [showForm, editingCotizacion])

  const openEditForm = useCallback((cotizacion: Cotizacion) => {
    setShowForm(false)
    setShowTipoSelector(false)
    setEditingCotizacion(cotizacion)
  }, [])

  const openCreateForm = useCallback((tipo: "ORDEN" | "PRESUPUESTO") => {
    setEditingCotizacion(null)
    setNuevoClienteId(null)
    setFormTipo(tipo)
    setShowTipoSelector(false)
    setShowForm(true)
  }, [])

  const swrKey = `/api/cotizaciones?page=${page}&limit=20&estado=${estadoFilter}&search=${encodeURIComponent(debouncedSearch)}`
  const { data: response, isLoading: loading, mutate } = useSWR<PaginatedResponse>(
    swrKey,
    fetcher,
    {
      revalidateOnFocus: true,
      dedupingInterval: 5000,
      // Polling cada 30s mientras el tab esté visible — captura nuevas
      // cotizaciones del catálogo público sin esperar focus o F5.
      refreshInterval: 30000,
      refreshWhenHidden: false,
      refreshWhenOffline: false,
    }
  )

  // Auto-abrir cotización cuando llega ?abrir=<id> (deeplink de notificaciones).
  // Fetcha individualmente porque puede no estar en la página actual.
  const searchParams = useSearchParams()
  const router = useRouter()
  const abrirIdRef = useRef<string | null>(null)
  useEffect(() => {
    const abrirId = searchParams?.get("abrir")
    if (!abrirId || abrirIdRef.current === abrirId) return
    abrirIdRef.current = abrirId
    void (async () => {
      try {
        const res = await fetch(`/api/cotizaciones/${abrirId}`)
        if (!res.ok) {
          return
        }
        const cot = await res.json()
        setEditingCotizacion(cot as Cotizacion)
      } catch {
        /* silent */
      } finally {
        // Limpiar query param para que no se reabra en próximos renders
        const params = new URLSearchParams(searchParams?.toString() ?? "")
        params.delete("abrir")
        router.replace(`/cotizaciones${params.toString() ? `?${params.toString()}` : ""}`, { scroll: false })
      }
    })()
  }, [searchParams, router])

  // Auto-abrir form nuevo (Presupuesto) con cliente precargado cuando llega ?clienteId=
  const clienteParamRef = useRef<string | null>(null)
  useEffect(() => {
    const clienteIdParam = searchParams?.get("clienteId")
    if (!clienteIdParam || clienteParamRef.current === clienteIdParam) return
    // Esperar a que resuelva la suscripción antes de decidir (evita la carrera del loading).
    if (cotizacionesLoading) return
    clienteParamRef.current = clienteIdParam
    // Solo abrir el form si el plan permite crear cotizaciones; si no, se limpia el param y no se abre nada.
    if (hasCotizaciones) {
      setNuevoClienteId(clienteIdParam)
      setEditingCotizacion(null)
      setFormTipo("PRESUPUESTO")
      setShowForm(true)
    }
    const params = new URLSearchParams(searchParams?.toString() ?? "")
    params.delete("clienteId")
    router.replace(`/cotizaciones${params.toString() ? `?${params.toString()}` : ""}`, { scroll: false })
  }, [searchParams, router, cotizacionesLoading, hasCotizaciones])

  const cotizaciones = response?.data || []
  const totalPages = response?.totalPages || 1
  const total = response?.total || 0

  const handleSend = async (cotizacion: Cotizacion) => {
    if (!cotizacion.clienteEmail) {
      await showWarning("El cliente no tiene email registrado")
      return
    }

    const confirmed = await confirm({
      title: "Enviar presupuesto",
      description: "¿Enviar el presupuesto al cliente por email?",
      confirmText: "Enviar",
      cancelText: "Cancelar",
      variant: "info",
    })
    if (!confirmed) return

    setSendingId(cotizacion.id)
    try {
      const res = await fetch(`/api/cotizaciones/${cotizacion.id}/enviar`, { method: "POST" })
      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "No se pudo enviar el presupuesto")
        return
      }
      await showSuccess("Presupuesto enviado")
      mutate()
    } catch {
      await showError("No se pudo enviar el presupuesto")
    } finally {
      setSendingId(null)
    }
  }

  const handleDelete = async (cotizacionId: string) => {
    const confirmed = await confirm({
      title: "Eliminar presupuesto",
      description: "Esta acción no se puede deshacer.",
      confirmText: "Eliminar",
      cancelText: "Cancelar",
      variant: "danger",
    })
    if (!confirmed) return

    try {
      const res = await fetch(`/api/cotizaciones/${cotizacionId}`, { method: "DELETE" })
      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "Error al eliminar")
        return
      }
      const { aviso } = await res.json().catch(() => ({}))
      mutate()
      if (aviso) await showWarning(aviso)
    } catch {
      await showError("No se pudo eliminar el presupuesto")
    }
  }

  const puedeVender = (c: Cotizacion) => puedeVenderCotizacion(c, puedeConvertirAVenta)

  const [recotizandoId, setRecotizandoId] = useState<string | null>(null)
  const [aprobandoParaVenta, setAprobandoParaVenta] = useState<string | null>(null)

  const handleConvertirAVenta = async (c: Cotizacion) => {
    if (c.estado === "ENVIADA") {
      // Primero se acepta (reserva el stock); si se cancela la venta, queda
      // aceptada y se puede convertir más tarde.
      if (aprobandoParaVenta) return
      setAprobandoParaVenta(c.id)
      try {
        const res = await fetch(`/api/cotizaciones/${c.id}/aprobar`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        })
        if (!res.ok) {
          const error = await res.json().catch(() => ({}))
          await showError(error.error || "No se pudo aceptar el pedido")
          return
        }
        mutate()
      } catch {
        await showError("No se pudo aceptar el pedido")
        return
      } finally {
        setAprobandoParaVenta(null)
      }
    }
    setConvertingCotizacion(c)
  }

  const handleUpdateEstado = async (cotizacionId: string, estado: string) => {
    try {
      const res = await fetch(`/api/cotizaciones/${cotizacionId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estado }),
      })
      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "Error al actualizar estado")
        return
      }
      const { aviso } = await res.json().catch(() => ({}))
      mutate()
      if (aviso) await showWarning(aviso)
    } catch {
      await showError("Error al actualizar estado")
    }
  }

  const handleShare = async (cotizacion: Cotizacion) => {
    if (!cotizacion.publicToken) return
    const url = `${window.location.origin}/cotizacion/${cotizacion.publicToken}`
    try {
      await navigator.clipboard.writeText(url)
      await showSuccess("Link copiado al portapapeles")
    } catch {
      // Sin permiso de portapapeles: mostramos el link para copiarlo a mano.
      await alert({ title: "Copiá este link", description: url, variant: "info" })
    }
  }

  const handleShareWhatsApp = async (cotizacion: Cotizacion) => {
    if (!cotizacion.publicToken) return
    const url = `${window.location.origin}/cotizacion/${cotizacion.publicToken}`
    const nombre = cotizacion.clienteNombre || "cliente"
    const total = formatPrice(Number(cotizacion.total || 0))
    const mensaje =
      `Hola ${nombre}, te comparto el presupuesto ${cotizacion.numeroCotizacion}. ` +
      `Total: ${total}. ` +
      `Podés verlo acá: ${url}`

    let sigueEnBorrador = false
    if (cotizacion.estado === "BORRADOR") {
      const res = await fetch(`/api/cotizaciones/${cotizacion.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estado: "ENVIADA" }),
      }).catch(() => null)
      sigueEnBorrador = !res?.ok
      if (!sigueEnBorrador) mutate()
    }

    const telefono = (cotizacion.clienteTelefono || "").replace(/\D/g, "")
    let waUrl: string
    if (telefono) {
      waUrl = generateWhatsAppUrl(telefono, mensaje, pais)
    } else {
      waUrl = `https://wa.me/?text=${encodeURIComponent(mensaje)}`
    }
    window.open(waUrl, "_blank", "noopener,noreferrer")
    if (sigueEnBorrador) await showWarning(AVISO_SIGUE_EN_BORRADOR)
  }

  const handleDownloadPDF = async (cotizacion: Cotizacion) => {
    try {
      const res = await fetch(`/api/cotizaciones/${cotizacion.id}/pdf`)
      if (!res.ok) {
        await showError("Error al abrir PDF")
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      window.open(url, "_blank")
    } catch {
      await showError("Error al abrir PDF")
    }
  }

  const handleDuplicate = async (cotizacion: Cotizacion) => {
    setDuplicatingId(cotizacion.id)
    try {
      const res = await fetch(`/api/cotizaciones/${cotizacion.id}/duplicar`, { method: "POST" })
      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "No se pudo duplicar el presupuesto")
        return
      }
      const data = await res.json()
      await showSuccess(`Presupuesto ${data.numeroCotizacion} creado como borrador`)
      mutate()
    } catch {
      await showError("No se pudo duplicar el presupuesto")
    } finally {
      setDuplicatingId(null)
    }
  }

  // "Agendar turno" desde un presupuesto independiente: el turno arranca con el
  // cliente y el equipo del presupuesto, y la nota dice de qué presupuesto viene.
  const agendarTurnoDesde = (c: Pick<Cotizacion, "numeroCotizacion" | "clienteId" | "equipo">) => {
    const e = c.equipo
    setTurnoDesde({
      clienteId: c.clienteId || null,
      tipoDispositivo: e?.tipoDispositivo ? nombreDeCodigo(e.tipoDispositivo) : null,
      marca: e?.marca || null,
      modelo: e?.modelo || null,
      numeroSerie: e?.numeroSerie || e?.imei || null,
      problemaReportado: e?.problemaReportado || null,
      notas: `Presupuesto ${c.numeroCotizacion}`,
    })
  }

  const handleConvertirOrden = async (cotizacion: Cotizacion) => {
    const confirmed = await confirm({
      title: "Convertir a orden",
      description: `Se creará una nueva orden de servicio con los datos de ${cotizacion.numeroCotizacion}. ¿Continuar?`,
      confirmText: "Crear orden",
      cancelText: "Cancelar",
      variant: "info",
    })
    if (!confirmed) return

    setConvertingOrdenId(cotizacion.id)
    try {
      const res = await fetch(`/api/cotizaciones/${cotizacion.id}/convertir-orden`, {
        method: "POST",
      })
      if (!res.ok) {
        const err = await res.json()
        await showError(err.error || "Error al convertir en orden")
        return
      }
      const data = await res.json()
      await showSuccess(`Orden ${data.codigoOrden} creada`)
      mutate()
    } catch {
      await showError("Error al convertir en orden")
    } finally {
      setConvertingOrdenId(null)
    }
  }

  const handleVincularOrden = async () => {
    if (!linkingCotizacion || !linkOrdenId) return
    setLinkLoading(true)
    try {
      const res = await fetch(`/api/cotizaciones/${linkingCotizacion.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ordenId: linkOrdenId }),
      })
      if (!res.ok) {
        const err = await res.json()
        await showError(err.error || "Error al vincular orden")
        return
      }
      await showSuccess("Presupuesto vinculado a la orden")
      setLinkingCotizacion(null)
      setLinkOrdenId(null)
      mutate()
    } catch {
      await showError("Error al vincular orden")
    } finally {
      setLinkLoading(false)
    }
  }

  const handleSaveAsTemplate = async (nombre: string): Promise<boolean> => {
    const cotizacion = plantillaDesde
    if (!cotizacion) return false
    setSavingPlantilla(true)
    try {
      const res = await fetch("/api/cotizacion-templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nombre,
          items: cotizacion.items.map((item) => ({
            descripcion: item.descripcion,
            cantidad: item.cantidad,
            precioUnitario: item.precioUnitario,
            unidad: item.unidad,
            descuentoTipo: item.descuentoTipo,
            descuentoValor: item.descuentoValor,
          })),
          notas: cotizacion.notas || undefined,
          terminos: cotizacion.terminos || undefined,
          descuentoGlobalTipo: cotizacion.descuentoGlobalTipo || undefined,
          descuentoGlobalValor: cotizacion.descuentoGlobalValor || undefined,
          ivaPorcentaje: cotizacion.ivaPorcentaje || undefined,
        }),
      })
      if (!res.ok) {
        const err = await res.json()
        await showError(err.error || "Error al guardar plantilla")
        return false
      }
      toast.success(`Plantilla "${nombre}" guardada`)
      return true
    } catch {
      await showError("Error al guardar plantilla")
      return false
    } finally {
      setSavingPlantilla(false)
    }
  }

  return (
    <div className="container py-6 max-sm:py-0">
      <PageShell
        title="Presupuestos"
        icon={Receipt}
        className="space-y-4"
        actions={!showForm && !editingCotizacion && canCrear ? (
          // Phones: a "+" next to the search replaces it, so the header stays one row.
          <Button onClick={() => setShowTipoSelector(true)} className="hidden sm:inline-flex">
            <Plus className="mr-2 h-4 w-4" />
            Nuevo presupuesto
          </Button>
        ) : undefined}
      >

      {!cotizacionesLoading && !hasCotizaciones && (
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">Los presupuestos online son parte del plan Profesional</p>
            <p className="text-xs text-muted-foreground">
              Podés seguir viendo y cerrando los que ya tenés. Para crear nuevos, pasate a Profesional.
            </p>
          </div>
          <Link href="/precios">
            <Button size="sm">Ver planes</Button>
          </Link>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-row flex-wrap gap-2 max-sm:items-center sm:flex-nowrap sm:gap-3">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Buscar por número o cliente..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        {/* Mobile: filters and "new" share the search row */}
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
            {estadoFilter !== "TODOS" && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-primary" aria-hidden />}
          </Button>
          {!showForm && !editingCotizacion && canCrear && (
            <Button size="icon" onClick={() => setShowTipoSelector(true)} aria-label="Nuevo presupuesto" title="Nuevo presupuesto">
              <Plus className="h-4 w-4" />
            </Button>
          )}
        </div>
        <Select value={estadoFilter} onValueChange={setEstadoFilter}>
          <SelectTrigger className={cn("w-full sm:w-[180px]", !filtrosMovilAbiertos && "max-sm:hidden")}>
            <SelectValue placeholder="Estado" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="TODOS">Todos</SelectItem>
            <SelectItem value="BORRADOR">Borrador</SelectItem>
            <SelectItem value="ENVIADA">Enviado</SelectItem>
            <SelectItem value="ACEPTADA">Aceptado</SelectItem>
            <SelectItem value="RECHAZADA">Rechazado</SelectItem>
          </SelectContent>
        </Select>
        {/* View switch is desktop-only: phones always get the compact cards */}
        <div className="hidden border rounded-lg overflow-hidden sm:flex">
          <Button
            variant={viewMode === "cards" ? "default" : "ghost"}
            size="sm"
            className="rounded-none"
            onClick={() => setViewMode("cards")}
            title="Vista de tarjetas"
          >
            <LayoutGrid className="h-4 w-4" />
          </Button>
          <Button
            variant={viewMode === "list" ? "default" : "ghost"}
            size="sm"
            className="rounded-none"
            onClick={() => setViewMode("list")}
            title="Vista de lista"
          >
            <LayoutList className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <TurnoFormDialog
        open={!!turnoDesde}
        prefill={turnoDesde}
        onClose={() => setTurnoDesde(null)}
        onSaved={() => toast.success("Turno agendado", {
          action: { label: "Ver agenda", onClick: () => router.push("/agenda") },
        })}
      />

      {/* Selector de tipo */}
      <Dialog open={showTipoSelector} onOpenChange={setShowTipoSelector}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>¿Qué tipo de presupuesto querés crear?</DialogTitle>
            <DialogDescription>
              Elegí el tipo según el caso. Un presupuesto independiente se puede convertir en orden más tarde.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2 pt-2">
            <button
              type="button"
              className="text-left p-4 border rounded-lg hover:border-primary hover:bg-muted/50 transition-colors"
              onClick={() => openCreateForm("ORDEN")}
            >
              <div className="flex items-center gap-2 font-medium mb-1">
                <Wrench className="h-4 w-4 text-primary" />
                Presupuesto de orden
              </div>
              <p className="text-xs text-muted-foreground">
                Para repuestos o servicios de una orden ya ingresada al taller. Requiere
                firma del cliente al aprobar y reserva stock.
              </p>
            </button>
            <button
              type="button"
              className="text-left p-4 border rounded-lg hover:border-primary hover:bg-muted/50 transition-colors"
              onClick={() => openCreateForm("PRESUPUESTO")}
            >
              <div className="flex items-center gap-2 font-medium mb-1">
<FileText className="h-4 w-4 text-primary" />
                Presupuesto independiente
              </div>
              <p className="text-xs text-muted-foreground">
                Documento plano para presentar (seguro, empresa). Incluye datos del
                equipo y checklist. Sin firma. Luego se puede convertir en orden.
              </p>
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Form */}
      <div ref={formRef}>
        {showForm && !editingCotizacion && (
          <CotizacionForm
            key={`new-${formTipo}-${nuevoClienteId ?? ""}`}
            tipo={formTipo}
            initialClienteId={nuevoClienteId || undefined}
            mostrarCostos={mostrarCostos}
            onClose={() => { setShowForm(false); setNuevoClienteId(null) }}
            onSuccess={(guardada) => {
              setShowForm(false)
              setNuevoClienteId(null)
              mutate()
              // Recién hecho el presupuesto, ofrecer agendar el turno para que traigan el equipo.
              if (moduloAgenda && guardada?.tipo === "PRESUPUESTO" && guardada.numeroCotizacion) {
                toast.success(`Presupuesto ${guardada.numeroCotizacion} guardado`, {
                  description: "¿Querés agendarle un turno?",
                  duration: 15000,
                  action: { label: "Agendar turno", onClick: () => agendarTurnoDesde(guardada) },
                })
              }
            }}
          />
        )}

        {editingCotizacion && (
          <CotizacionForm
            key={`edit-${editingCotizacion.id}`}
            tipo={editingCotizacion.tipo || "ORDEN"}
            ordenId={editingCotizacion.ordenId || undefined}
            mostrarCostos={mostrarCostos}
            initialData={{
              id: editingCotizacion.id,
              items: editingCotizacion.items,
              notas: editingCotizacion.notas,
              fechaVencimiento: editingCotizacion.fechaVencimiento,
              terminos: editingCotizacion.terminos || undefined,
              descuentoGlobalTipo: editingCotizacion.descuentoGlobalTipo || undefined,
              descuentoGlobalValor: editingCotizacion.descuentoGlobalValor || undefined,
              ivaPorcentaje: editingCotizacion.ivaPorcentaje || undefined,
              clienteId: editingCotizacion.clienteId || undefined,
              sectorId: editingCotizacion.sectorId || undefined,
              equipo: editingCotizacion.equipo || undefined,
              checklist: editingCotizacion.checklist || undefined,
            }}
            aceptada={editingCotizacion.estado === "ACEPTADA"}
            onClose={() => setEditingCotizacion(null)}
            onSuccess={() => {
              setEditingCotizacion(null)
              mutate()
            }}
          />
        )}
      </div>

      {/* List */}
      {loading ? (
        <div className="space-y-3">
          {[...Array(3)].map((_, i) => (
            <Card key={`skeleton-${i}`}>
              <CardContent className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="h-5 w-28 bg-muted animate-pulse rounded" />
                  <div className="h-5 w-20 bg-muted animate-pulse rounded" />
                </div>
                <div className="h-4 w-48 bg-muted animate-pulse rounded" />
                <div className="h-3 w-36 bg-muted animate-pulse rounded" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : cotizaciones.length === 0 ? (
        <EmptyState
          icon={Receipt}
          variant={!debouncedSearch && estadoFilter === "TODOS" ? "default" : "search"}
          title={!debouncedSearch && estadoFilter === "TODOS" ? "Todavía no hay presupuestos" : "Sin resultados"}
          description={!debouncedSearch && estadoFilter === "TODOS"
            ? "Creá tu primer presupuesto para enviárselo a tus clientes."
            : "No se encontraron presupuestos con los filtros aplicados."}
          action={!debouncedSearch && estadoFilter === "TODOS" && canCrear ? { label: "Nuevo presupuesto", onClick: () => setShowForm(true) } : undefined}
        />
      ) : (
        <>
          {/* Result count */}
          <div className="text-sm text-muted-foreground max-sm:hidden">
            {total} presupuesto{total !== 1 ? "s" : ""} encontrado{total !== 1 ? "s" : ""}
          </div>

          {/* ========== MOBILE: compact cards ========== */}
          <div className="space-y-2 sm:hidden">
            {cotizaciones.map((cotizacion) => {
              const config = estadoConfig[cotizacion.estado] || estadoConfig.BORRADOR
              const canEdit = puedeEditar(cotizacion)
              const canSend = ["BORRADOR", "ENVIADA"].includes(cotizacion.estado)
              const canDelete = cotizacion.estado !== "ACEPTADA"
              const vinculo = cotizacion.ventaId
                ? "Convertido en venta"
                : cotizacion.convertidaAOrdenId
                  ? "Convertido a orden"
                  : cotizacion.ordenNumero
                    ? `Orden #${cotizacion.ordenNumero}`
                    : null
              const itemMenu = "w-full justify-start"
              return (
                <Card key={cotizacion.id}>
                  <CardContent className="p-3">
                    {/* Row 1: number · client  |  total */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="shrink-0 text-sm font-semibold">{cotizacion.numeroCotizacion}</span>
                        {cotizacion.clienteNombre && (
                          <span className="truncate text-sm text-muted-foreground">{cotizacion.clienteNombre}</span>
                        )}
                      </div>
                      <span className="shrink-0 font-semibold tabular-nums">{formatPrice(cotizacion.total)}</span>
                    </div>

                    {/* Row 2: status · flags  |  date */}
                    <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <StatusPill tone={config.tone} icon={config.icon} size="sm">
                          {config.label}
                        </StatusPill>
                        {cotizacion.tipo === "PRESUPUESTO" && (
                          <FileText className="h-3.5 w-3.5 shrink-0 text-purple-700" aria-label="Independiente" />
                        )}
                        {cotizacion.origen === "CATALOGO_PUBLICO" && (
                          <ShoppingCart className="h-3.5 w-3.5 shrink-0 text-emerald-700" aria-label="Catálogo" />
                        )}
                        {cotizacion.vistoAt && (
                          <span className="flex shrink-0 items-center gap-0.5 text-blue-600">
                            <Eye className="h-3.5 w-3.5" aria-hidden />
                            Visto
                          </span>
                        )}
                      </div>
                      <span className="shrink-0">{formatDate(cotizacion.createdAt)}</span>
                    </div>

                    {/* Row 3: link to order/sale  |  quick actions */}
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-xs text-muted-foreground">{vinculo}</span>
                      <div className="-my-1 -mr-1 flex shrink-0 items-center">
                        {cotizacion.estado === "ENVIADA" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-9 w-9 p-0 text-success-600"
                            onClick={() => setApprovingCotizacion(cotizacion)}
                            aria-label="Aprobar con firma"
                          >
                            <PenTool className="h-4 w-4" />
                          </Button>
                        )}
                        {canSend && canCrear && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-9 w-9 p-0 text-muted-foreground"
                            onClick={() => handleSend(cotizacion)}
                            disabled={sendingId === cotizacion.id || !cotizacion.clienteEmail}
                            aria-label={!cotizacion.clienteEmail ? "Sin email del cliente" : "Enviar por email"}
                          >
                            <Send className="h-4 w-4" />
                          </Button>
                        )}
                        {cotizacion.publicToken && canCrear && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-9 w-9 p-0 text-success-600"
                            onClick={() => handleShareWhatsApp(cotizacion)}
                            aria-label={cotizacion.clienteTelefono ? "Compartir por WhatsApp al cliente" : "Compartir por WhatsApp"}
                          >
                            <WhatsAppIcon className="h-4 w-4" />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-9 w-9 p-0 text-muted-foreground"
                          onClick={() => handleDownloadPDF(cotizacion)}
                          aria-label="Descargar PDF"
                        >
                          <Download className="h-4 w-4" />
                        </Button>
                        <Popover>
                          <PopoverTrigger asChild>
                            <Button variant="ghost" size="sm" className="h-9 w-9 p-0 text-muted-foreground" aria-label="Más acciones">
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent align="end" className="w-56 p-1 space-y-0.5">
                            {canEdit && canCrear && (
                              <Button variant="ghost" size="sm" className={itemMenu} onClick={() => openEditForm(cotizacion)}>
                                <Edit className="mr-2 h-4 w-4" />
                                Editar
                              </Button>
                            )}
                            {canEdit && canCrear && puedeRecotizar(cotizacion) && (
                              <Button variant="ghost" size="sm" className={itemMenu} onClick={() => setRecotizandoId(cotizacion.id)}>
                                <ArrowLeftRight className="mr-2 h-4 w-4" />
                                Cambiar cotización
                              </Button>
                            )}
                            {cotizacion.estado === "ENVIADA" && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className={cn(itemMenu, "text-destructive-text")}
                                onClick={() => handleUpdateEstado(cotizacion.id, "RECHAZADA")}
                              >
                                <XCircle className="mr-2 h-4 w-4" />
                                Rechazar
                              </Button>
                            )}
                            {puedeVender(cotizacion) && (
                              <Button variant="ghost" size="sm" className={cn(itemMenu, "text-success-600")} onClick={() => void handleConvertirAVenta(cotizacion)} disabled={aprobandoParaVenta === cotizacion.id}>
                                <ShoppingCart className="mr-2 h-4 w-4" />
                                Convertir a venta
                              </Button>
                            )}
                            {cotizacion.tipo === "PRESUPUESTO" && !cotizacion.convertidaAOrdenId && puedeConvertirAOrden && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className={cn(itemMenu, "text-info-600")}
                                onClick={() => handleConvertirOrden(cotizacion)}
                                disabled={convertingOrdenId === cotizacion.id}
                              >
                                <Wrench className="mr-2 h-4 w-4" />
                                {convertingOrdenId === cotizacion.id ? "Creando orden..." : "Convertir a orden"}
                              </Button>
                            )}
                            {moduloAgenda && cotizacion.tipo === "PRESUPUESTO" && !cotizacion.convertidaAOrdenId && cotizacion.estado !== "RECHAZADA" && (
                              <Button variant="ghost" size="sm" className={itemMenu} onClick={() => agendarTurnoDesde(cotizacion)}>
                                <CalendarPlus className="mr-2 h-4 w-4" />
                                Agendar turno
                              </Button>
                            )}
                            {cotizacion.tipo !== "PRESUPUESTO" && !cotizacion.ordenId && ["BORRADOR", "ENVIADA"].includes(cotizacion.estado) && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className={cn(itemMenu, "text-info-600")}
                                onClick={() => { setLinkOrdenId(null); setLinkingCotizacion(cotizacion) }}
                              >
                                <Paperclip className="mr-2 h-4 w-4" />
                                Vincular a orden
                              </Button>
                            )}
                            {cotizacion.publicToken && (
                              <Button variant="ghost" size="sm" className={itemMenu} onClick={() => handleShare(cotizacion)}>
                                <Link2 className="mr-2 h-4 w-4" />
                                Compartir link
                              </Button>
                            )}
                            {canCrear && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className={itemMenu}
                                onClick={() => handleDuplicate(cotizacion)}
                                disabled={duplicatingId === cotizacion.id}
                              >
                                <Copy className="mr-2 h-4 w-4" />
                                {duplicatingId === cotizacion.id ? "Duplicando..." : "Duplicar"}
                              </Button>
                            )}
                            {canCrear && (
                              <Button variant="ghost" size="sm" className={itemMenu} onClick={() => setPlantillaDesde(cotizacion)}>
                                <BookmarkPlus className="mr-2 h-4 w-4" />
                                Guardar como plantilla
                              </Button>
                            )}
                            {canDelete && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className={cn(itemMenu, "text-destructive-text")}
                                onClick={() => handleDelete(cotizacion.id)}
                              >
                                <Trash2 className="mr-2 h-4 w-4" />
                                Eliminar
                              </Button>
                            )}
                          </PopoverContent>
                        </Popover>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>

          {/* ========== DESKTOP (sm+): cards or list ========== */}
          <div className="hidden sm:block">
          {viewMode === "list" ? (
            /* ========== VISTA LISTA ========== */
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50">
                      <th className="text-left p-3 font-medium">Número</th>
                      <th className="text-left p-3 font-medium">Estado</th>
                      <th className="text-left p-3 font-medium hidden sm:table-cell">Cliente</th>
                      <th className="text-left p-3 font-medium hidden md:table-cell">Orden</th>
                      <th className="text-left p-3 font-medium hidden md:table-cell">Fecha</th>
                      <th className="text-right p-3 font-medium">Total</th>
                      <th className="text-center p-3 font-medium">Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cotizaciones.map((cotizacion) => {
                      const config = estadoConfig[cotizacion.estado] || estadoConfig.BORRADOR
                      const canEdit = puedeEditar(cotizacion)
                      const canSend = ["BORRADOR", "ENVIADA"].includes(cotizacion.estado)
                      const canDelete = cotizacion.estado !== "ACEPTADA"
                      return (
                        <tr key={cotizacion.id} className="border-b hover:bg-muted/30 transition-colors">
                          <td className="p-3 font-medium">
                            <div className="flex items-center gap-2 flex-wrap">
                              {cotizacion.numeroCotizacion}
                              {cotizacion.tipo === "PRESUPUESTO" && (
                                <Badge variant="outline" className="text-xs border-purple-300 text-purple-700">
                                  Independiente
                                </Badge>
                              )}
                              {cotizacion.tipo === "PRESUPUESTO" && cotizacion.equipo?.sinRevisar && (
                                <Badge variant="outline" className="text-xs border-warning/40 text-warning-700">
                                  Sin revisar
                                </Badge>
                              )}
                              {cotizacion.origen === "CATALOGO_PUBLICO" && (
                                <Badge
                                  variant="outline"
                                  className="text-xs border-emerald-300 text-emerald-700 bg-emerald-50 dark:bg-emerald-950/30 dark:border-emerald-900 dark:text-emerald-300 gap-1"
                                  title="Solicitud generada desde el catálogo público"
                                >
                                  <ShoppingCart className="h-2.5 w-2.5" />
                                  Catálogo
                                </Badge>
                              )}
                            </div>
                          </td>
                          <td className="p-3">
                            <StatusPill tone={config.tone} icon={config.icon}>
                              {config.label}
                            </StatusPill>
                          </td>
                          <td className="p-3 hidden sm:table-cell">{cotizacion.clienteNombre || "-"}</td>
                          <td className="p-3 hidden md:table-cell text-muted-foreground">
                            {cotizacion.ordenNumero ? `#${cotizacion.ordenNumero}` : "-"}
                          </td>
                          <td className="p-3 hidden md:table-cell text-muted-foreground">
                            {formatDate(cotizacion.createdAt)}
                          </td>
                          <td className="p-3 text-right font-medium">{formatPrice(cotizacion.total)}</td>
                          <td className="p-3">
                            <div className="flex items-center justify-center gap-1 flex-wrap">
                              {canEdit && canCrear && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => openEditForm(cotizacion)}
                                  title="Editar"
                                >
                                  <Edit className="h-4 w-4" />
                                </Button>
                              )}
                              {canSend && canCrear && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleSend(cotizacion)}
                                  disabled={sendingId === cotizacion.id || !cotizacion.clienteEmail}
                                  title={!cotizacion.clienteEmail ? "Sin email del cliente" : "Enviar por email"}
                                >
                                  <Send className="h-4 w-4" />
                                </Button>
                              )}
                              {cotizacion.estado === "ENVIADA" && (
                                <>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="text-success-600 hover:text-success-700"
                                    onClick={() => setApprovingCotizacion(cotizacion)}
                                    title="Aprobar con firma"
                                  >
                                    <PenTool className="h-4 w-4" />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="text-destructive-text hover:text-destructive-text/80"
                                    onClick={() => handleUpdateEstado(cotizacion.id, "RECHAZADA")}
                                    title="Rechazar"
                                  >
                                    <XCircle className="h-4 w-4" />
                                  </Button>
                                </>
                              )}
                              {canEdit && canCrear && puedeRecotizar(cotizacion) && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setRecotizandoId(cotizacion.id)}
                                  title="Cambiar cotización"
                                  aria-label="Cambiar cotización"
                                >
                                  <ArrowLeftRight className="h-4 w-4" />
                                </Button>
                              )}
                              {puedeVender(cotizacion) && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-success-600 hover:text-success-700"
                                  onClick={() => void handleConvertirAVenta(cotizacion)} disabled={aprobandoParaVenta === cotizacion.id}
                                  title="Convertir a venta"
                                >
                                  <ShoppingCart className="h-4 w-4" />
                                </Button>
                              )}
                              {cotizacion.tipo === "PRESUPUESTO" && !cotizacion.convertidaAOrdenId && puedeConvertirAOrden && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-info-600 hover:text-info-700"
                                  onClick={() => handleConvertirOrden(cotizacion)}
                                  disabled={convertingOrdenId === cotizacion.id}
                                  title="Convertir a orden"
                                >
                                  <Wrench className="h-4 w-4" />
                                </Button>
                              )}
                              {moduloAgenda && cotizacion.tipo === "PRESUPUESTO" && !cotizacion.convertidaAOrdenId && cotizacion.estado !== "RECHAZADA" && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => agendarTurnoDesde(cotizacion)}
                                  title="Agendar turno"
                                  aria-label="Agendar turno"
                                >
                                  <CalendarPlus className="h-4 w-4" />
                                </Button>
                              )}
                              {cotizacion.tipo !== "PRESUPUESTO" && !cotizacion.ordenId && ["BORRADOR", "ENVIADA"].includes(cotizacion.estado) && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-info-600 hover:text-info-700"
                                  onClick={() => { setLinkOrdenId(null); setLinkingCotizacion(cotizacion) }}
                                  title="Vincular a orden existente"
                                >
                                  <Paperclip className="h-4 w-4" />
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleDownloadPDF(cotizacion)}
                                title="Descargar PDF"
                              >
                                <Download className="h-4 w-4" />
                              </Button>
                              {cotizacion.publicToken && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleShare(cotizacion)}
                                  title="Compartir link"
                                >
                                  <Link2 className="h-4 w-4" />
                                </Button>
                              )}
                              {cotizacion.publicToken && canCrear && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-success-600 hover:text-success-700"
                                  onClick={() => handleShareWhatsApp(cotizacion)}
                                  title={cotizacion.clienteTelefono ? "Compartir por WhatsApp al cliente" : "Compartir por WhatsApp"}
                                >
                                  <WhatsAppIcon className="h-4 w-4" />
                                </Button>
                              )}
                              {canCrear && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleDuplicate(cotizacion)}
                                  disabled={duplicatingId === cotizacion.id}
                                  title="Duplicar"
                                >
                                  <Copy className="h-4 w-4" />
                                </Button>
                              )}
                              {canDelete && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-destructive-text hover:text-destructive-text"
                                  onClick={() => handleDelete(cotizacion.id)}
                                  title="Eliminar"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : (
          <div className="space-y-3">
            {cotizaciones.map((cotizacion) => {
              const config = estadoConfig[cotizacion.estado] || estadoConfig.BORRADOR
              const canEdit = puedeEditar(cotizacion)
              const canSend = ["BORRADOR", "ENVIADA"].includes(cotizacion.estado)
              const canDelete = cotizacion.estado !== "ACEPTADA"

              return (
                <Card key={cotizacion.id}>
                  <CardHeader className="py-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3 flex-wrap">
                        <CardTitle className="text-base">
                          {cotizacion.numeroCotizacion}
                        </CardTitle>
                        <StatusPill tone={config.tone} icon={config.icon}>
                          {config.label}
                        </StatusPill>
                        {cotizacion.tipo === "PRESUPUESTO" && (
                          <Badge variant="outline" className="text-xs border-purple-300 text-purple-700">
                            <FileText className="mr-1 h-3 w-3" />
                            Independiente
                          </Badge>
                        )}
                        {cotizacion.tipo === "PRESUPUESTO" && cotizacion.equipo?.sinRevisar && (
                          <Badge variant="outline" className="text-xs border-warning/40 text-warning-700">
                            Sin revisar
                          </Badge>
                        )}
                        {cotizacion.origen === "CATALOGO_PUBLICO" && (
                          <Badge
                            variant="outline"
                            className="text-xs border-emerald-300 text-emerald-700 bg-emerald-50 dark:bg-emerald-950/30 dark:border-emerald-900 dark:text-emerald-300 gap-1"
                            title="Solicitud generada desde el catálogo público"
                          >
                            <ShoppingCart className="mr-0.5 h-3 w-3" />
                            Catálogo
                          </Badge>
                        )}
                        {cotizacion.ordenNumero && (
                          <Badge variant="outline" className="text-xs">
                            Orden #{cotizacion.ordenNumero}
                          </Badge>
                        )}
                        {cotizacion.convertidaAOrdenId && (
                          <Badge variant="outline" className="text-xs border-green-300 text-green-700">
                            Convertido a orden
                          </Badge>
                        )}
                        {cotizacion.ventaId && (
                          <Badge variant="outline" className="text-xs border-green-300 text-green-700">
                            Convertido en venta
                          </Badge>
                        )}
                        {cotizacion.vistoAt && (
                          <Badge variant="outline" className="text-xs text-blue-600">
                            <Eye className="mr-1 h-3 w-3" />
                            Visto{(cotizacion.vistoCount || 0) > 1 ? ` (${cotizacion.vistoCount})` : ""}
                          </Badge>
                        )}
                      </div>
                      <div className="text-lg font-bold">
                        {formatPrice(cotizacion.total)}
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="py-3 space-y-3">
                    <div className="text-sm text-muted-foreground flex flex-col sm:flex-row sm:gap-4">
                      {cotizacion.clienteNombre && (
                        <span>Cliente: {cotizacion.clienteNombre}</span>
                      )}
                      <span>Creado: {formatDate(cotizacion.createdAt)}</span>
                      {cotizacion.fechaVencimiento && (
                        <span>
                          Válido hasta: {formatDate(cotizacion.fechaVencimiento)}
                        </span>
                      )}
                    </div>

                    {/* Items preview */}
                    <div className="text-sm">
                      <div className="font-medium mb-1">Ítems:</div>
                      <ul className="list-disc list-inside text-muted-foreground">
                        {cotizacion.items.slice(0, 3).map((item) => (
                          <li key={item.id}>
                            {item.descripcion} x{item.cantidad} - {formatPrice(item.subtotal)}
                          </li>
                        ))}
                        {cotizacion.items.length > 3 && (
                          <li>... y {cotizacion.items.length - 3} más</li>
                        )}
                      </ul>
                    </div>

                    <CotizacionPresupuesto
                      presupuesto={cotizacion}
                      editable={canEdit && canCrear}
                      onCambiar={() => setRecotizandoId(cotizacion.id)}
                    />

                    {/* Desglose si hay descuento/IVA */}
                    {((cotizacion.descuentoGlobalValor || 0) > 0 || (cotizacion.ivaPorcentaje || 0) > 0) && (
                      <div className="text-xs text-muted-foreground flex gap-3">
                        {(cotizacion.descuentoGlobalValor || 0) > 0 && (
                          <span>
                            Dto: {cotizacion.descuentoGlobalTipo === "porcentaje"
                              ? `${cotizacion.descuentoGlobalValor}%`
                              : formatPrice(cotizacion.descuentoGlobalValor || 0)}
                          </span>
                        )}
                        {(cotizacion.ivaPorcentaje || 0) > 0 && (
                          <span>IVA: {cotizacion.ivaPorcentaje}%</span>
                        )}
                      </div>
                    )}

                    {/* Firma */}
                    {cotizacion.estado === "ACEPTADA" && cotizacion.firmaAprobacion && cotizacion.firmaMime && (
                      <div className="pt-2 border-t">
                        <SignatureDisplay
                          signature={cotizacion.firmaAprobacion}
                          mime={cotizacion.firmaMime}
                          label="Firma de aprobación"
                          date={cotizacion.fechaAprobacion}
                        />
                      </div>
                    )}

                    {/* Actions */}
                    <div className="flex flex-wrap gap-2 pt-2 border-t">
                      {canSend && canCrear && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleSend(cotizacion)}
                          disabled={sendingId === cotizacion.id || !cotizacion.clienteEmail}
                          title={!cotizacion.clienteEmail ? "Sin email del cliente" : undefined}
                        >
                          <Send className="mr-2 h-3 w-3" />
                          {sendingId === cotizacion.id ? "Enviando..." : !cotizacion.clienteEmail ? "Sin email" : "Enviar"}
                        </Button>
                      )}
                      {canEdit && canCrear && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openEditForm(cotizacion)}
                        >
                          <Edit className="mr-2 h-3 w-3" />
                          Editar
                        </Button>
                      )}
                      {cotizacion.estado === "ENVIADA" && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-success-600 hover:text-success-700"
                            onClick={() => setApprovingCotizacion(cotizacion)}
                          >
                            <PenTool className="mr-2 h-3 w-3" />
                            Aprobar
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-destructive-text hover:text-destructive-text/80"
                            onClick={() => handleUpdateEstado(cotizacion.id, "RECHAZADA")}
                          >
                            <XCircle className="mr-2 h-3 w-3" />
                            Rechazar
                          </Button>
                        </>
                      )}
                      {canCrear && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleDuplicate(cotizacion)}
                          disabled={duplicatingId === cotizacion.id}
                        >
                          <Copy className="mr-2 h-3 w-3" />
                          {duplicatingId === cotizacion.id ? "Duplicando..." : "Duplicar"}
                        </Button>
                      )}
                      {puedeVender(cotizacion) && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-success-600 hover:text-success-700"
                          onClick={() => void handleConvertirAVenta(cotizacion)} disabled={aprobandoParaVenta === cotizacion.id}
                        >
                          <ShoppingCart className="mr-2 h-3 w-3" />
                          Convertir a venta
                        </Button>
                      )}
                      {cotizacion.tipo === "PRESUPUESTO" && !cotizacion.convertidaAOrdenId && puedeConvertirAOrden && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-info-600 hover:text-info-700"
                          onClick={() => handleConvertirOrden(cotizacion)}
                          disabled={convertingOrdenId === cotizacion.id}
                        >
                          <Wrench className="mr-2 h-3 w-3" />
                          {convertingOrdenId === cotizacion.id ? "Creando orden..." : "Convertir a orden"}
                        </Button>
                      )}
                      {moduloAgenda && cotizacion.tipo === "PRESUPUESTO" && !cotizacion.convertidaAOrdenId && cotizacion.estado !== "RECHAZADA" && (
                        <Button size="sm" variant="outline" onClick={() => agendarTurnoDesde(cotizacion)}>
                          <CalendarPlus className="mr-2 h-3 w-3" />
                          Agendar turno
                        </Button>
                      )}
                      {cotizacion.tipo !== "PRESUPUESTO" && !cotizacion.ordenId && ["BORRADOR", "ENVIADA"].includes(cotizacion.estado) && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-info-600 hover:text-info-700"
                          onClick={() => { setLinkOrdenId(null); setLinkingCotizacion(cotizacion) }}
                        >
                          <Paperclip className="mr-2 h-3 w-3" />
                          Vincular a orden
                        </Button>
                      )}
                      {canDelete && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive-text hover:text-destructive-text"
                          onClick={() => handleDelete(cotizacion.id)}
                        >
                          <Trash2 className="mr-2 h-3 w-3" />
                          Eliminar
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleDownloadPDF(cotizacion)}
                      >
                        <Download className="mr-2 h-3 w-3" />
                        PDF
                      </Button>
                      {cotizacion.publicToken && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleShare(cotizacion)}
                        >
                          <Link2 className="mr-2 h-3 w-3" />
                          Compartir
                        </Button>
                      )}
                      {cotizacion.publicToken && canCrear && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-success-600 hover:text-success-700"
                          onClick={() => handleShareWhatsApp(cotizacion)}
                        >
                          <WhatsAppIcon className="mr-2 h-3 w-3" />
                          WhatsApp
                        </Button>
                      )}
                      {canCrear && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setPlantillaDesde(cotizacion)}
                        >
                          <BookmarkPlus className="mr-2 h-3 w-3" />
                          Plantilla
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
          )}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-4">
              <p className="text-sm text-muted-foreground">
                Página {page} de {totalPages}
              </p>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  disabled={page <= 1}
                >
                  <ChevronLeft className="h-4 w-4" />
                  Anterior
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                >
                  Siguiente
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      {recotizandoId && (
        <CambiarCotizacionPresupuesto
          presupuestoId={recotizandoId}
          onClose={() => setRecotizandoId(null)}
          onCambiada={async () => {
            setRecotizandoId(null)
            await mutate()
          }}
        />
      )}

      {/* Approval Dialog */}
      {approvingCotizacion && (
        <CotizacionApprovalDialog
          open={!!approvingCotizacion}
          onClose={() => setApprovingCotizacion(null)}
          onSuccess={() => mutate()}
          cotizacion={approvingCotizacion}
        />
      )}

      {/* Convertir a Venta Dialog */}
      {convertingCotizacion && (
        <ConvertirVentaDialog
          open={!!convertingCotizacion}
          onClose={() => setConvertingCotizacion(null)}
          onSuccess={async (ventaId, numeroVenta) => {
            setConvertingCotizacion(null)
            await showSuccess(`Venta #${numeroVenta} creada`)
            mutate()
          }}
          cotizacionId={convertingCotizacion.id}
          numeroCotizacion={convertingCotizacion.numeroCotizacion}
          items={convertingCotizacion.items}
          total={convertingCotizacion.total}
        />
      )}

      {/* Vincular a orden Dialog */}
      <Dialog
        open={!!linkingCotizacion}
        onOpenChange={(open) => {
          if (!open) {
            setLinkingCotizacion(null)
            setLinkOrdenId(null)
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Vincular presupuesto a orden</DialogTitle>
            <DialogDescription>
              Asociá {linkingCotizacion?.numeroCotizacion} a una orden de servicio existente.
              El presupuesto de la orden se recalcula al confirmar.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <OrdenSelector
              value={linkOrdenId}
              onChange={(id, _orden: OrdenLite | null) => setLinkOrdenId(id)}
              disabled={linkLoading}
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="outline"
                onClick={() => { setLinkingCotizacion(null); setLinkOrdenId(null) }}
                disabled={linkLoading}
              >
                Cancelar
              </Button>
              <Button
                onClick={handleVincularOrden}
                disabled={!linkOrdenId || linkLoading}
              >
                {linkLoading ? "Vinculando..." : "Vincular"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <GuardarPlantillaDialog
        open={!!plantillaDesde}
        onOpenChange={(open) => { if (!open) setPlantillaDesde(null) }}
        saving={savingPlantilla}
        onSubmit={handleSaveAsTemplate}
      />
      </PageShell>
    </div>
  )
}

/** "AUTO" → "Auto", "MOTO_ELECTRICA" → "Moto electrica": el turno guarda el tipo como texto libre. */
function nombreDeCodigo(codigo: string): string {
  const t = codigo.replace(/_/g, " ").toLowerCase().trim()
  return t.charAt(0).toUpperCase() + t.slice(1)
}
