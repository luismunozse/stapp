"use client"

import { useState, useEffect, useCallback } from "react"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Card, CardContent } from "@/components/ui/card"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { Skeleton } from "@/components/ui/skeleton"
import {
  ArrowLeft,
  User,
  Pencil,
  Phone,
  Mail,
  MapPin,
  Wrench,
  Hammer,
  Trash2,
  FileText,
  FileDown,
  Smartphone,
  Camera,
  ClipboardCheck,
  Package,
  History,
  Shield,
  Link2,
  Copy,
  Check,
  ExternalLink,
  DollarSign,
  MoreHorizontal,
  Search,
  Receipt,
  Printer,
  Tag,
  BadgeCheck,
  HandCoins,
  Lock,
  AlertTriangle,
  Layers,
  ArrowRight,
  ListChecks,
} from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import Link from "next/link"
import { useCurrency, useTerminologia } from "@/contexts/currency-context"
import { etiquetaIdentificadorCorta } from "@/lib/textos-equipo"
import { ejemplosTextos } from "@/lib/rubros/ejemplos-textos"
import { generateWhatsAppUrl } from "@/lib/notifications/whatsapp-templates"
import { monedaDelPresupuestoOrigen } from "@/lib/currency/presupuesto-divisa"
import { CotizacionList } from "@/components/cotizaciones/cotizacion-list"
import { GarantiaCard } from "@/components/garantias/garantia-card"
import { ReingresoGarantiaDialog } from "@/components/garantias/reingreso-garantia-dialog"
import { FotoGallery } from "@/components/fotos/foto-gallery"
import { ChecklistCard } from "@/components/checklist/checklist-card"
import { WhatsAppDialog } from "@/components/ordenes/whatsapp-dialog"
import { EntregaDialog } from "@/components/ordenes/entrega-dialog"
import {
  printDeviceLabel,
  LABEL_SIZE_OPTIONS,
  type LabelSize,
} from "@/components/ordenes/print-label"
import { useEtiquetaSize } from "@/components/ordenes/use-etiqueta-size"
import { ThermalPrintOrden } from "@/components/ordenes/thermal-print-orden"
import { OrdenPapelSelect, useOrdenPapel } from "@/components/ordenes/orden-papel-select"
import { NotificationHistory } from "@/components/ordenes/notification-history"
import { OrdenAvances } from "@/components/ordenes/orden-avances"
import { EstadoFisicoCard } from "@/components/ordenes/danos/estado-fisico-card"
import type { EstadoFisicoPDF } from "@/lib/ordenes/estado-fisico-lineas"
import { FormActionBar } from "@/components/ui/form-action-bar"
import { pendienteOrden } from "@/lib/ordenes/pendiente"
import { accionPrincipalOrden } from "@/lib/ordenes/accion-principal"
import { PracticaOrdenDetail } from "@/components/ordenes/practica-orden-detail"
import { EstadoOrdenAnimado } from "@/components/ordenes/estado-orden-animado"
import { OrdenEstadoCard } from "@/components/ordenes/orden-estado-card"
import { dateOnlyToNoonUtcISO, todayInTimeZone } from "@/lib/timezone"
import { OrdenTecnicoCard } from "@/components/ordenes/orden-tecnico-card"
import { PagosInformadosCard } from "@/components/ordenes/pagos-informados-card"
import { OrdenCostosCard } from "@/components/ordenes/orden-costos-card"
import { OrdenComisionCard } from "@/components/ordenes/orden-comision-card"
import { commissionCardVersion, orderCommissionKeyPrefix } from "@/lib/commissions/card-version"
import { OrdenRepuestosTab } from "@/components/ordenes/orden-repuestos-tab"
import { OrdenServiciosTab } from "@/components/ordenes/orden-servicios-tab"
import { CobrarOrdenDialog } from "@/components/ordenes/cobrar-orden-dialog"
import { usePuedeCobrar } from "@/hooks/use-puede-cobrar"
import { useUltimaListaOrdenes } from "@/hooks/use-ultima-lista-ordenes"
import { ConfirmarReparadoDialog } from "@/components/ordenes/confirmar-reparado-dialog"
import { NotaCreditoDialog } from "@/components/notas-credito/nota-credito-dialog"
import { NotasCreditoOrden } from "@/components/notas-credito/notas-credito-orden"
import { mutate } from "swr"
import { PatternDisplay } from "@/components/ui/pattern-display"
import { StatusBanner } from "@/components/ui/status-banner"
import { MOTIVO_SIN_COBRO_LABELS, type MotivoSinCobro } from "@/lib/seguimiento-state"
import { FieldSectionLabel } from "@/components/ui/field-section-label"
import { EditableTextField } from "@/components/ui/editable-text-field"
import { EditarEquipoDialog } from "@/components/ordenes/editar-equipo-dialog"
import { useModal } from "@/contexts/modal-context"
import { toast } from "sonner"
import { useVisibilityPolling } from "@/hooks/use-visibility-polling"
import type { OrdenServicio, EstadoOrden, User as UserType } from "@/types"
import { remitoActivo } from "@/lib/facturacion/remito-activo"

import { ESTADO_LABELS } from "@/lib/orden-state-machine"
import { cn } from "@/lib/utils"
import { AppTitleSync } from "@/components/layout/app-title"
import { MobileSectionTabs, mobileSectionClass, type MobileSection } from "@/components/ui/mobile-section-tabs"
import { CotizacionOrden } from "./cotizacion-orden"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"

/** Estados en los que se puede cambiar la cotización (los mismos que recotizar_orden, 443). */
const ESTADOS_RECOTIZABLES: string[] = ["RECIBIDO", "EN_DIAGNOSTICO", "PRESUPUESTADO", "APROBADO", "EN_REPARACION", "ESPERANDO_REPUESTO", "REPARADO"]

// Mobile/app sections of the order detail (desktop shows everything at once)
type SeccionMovil = "resumen" | "detalle" | "trabajo" | "cobro"
const SECCIONES_MOVIL: MobileSection<SeccionMovil>[] = [
  { key: "resumen", label: "Resumen", icon: ListChecks },
  { key: "detalle", label: "Detalle", icon: Smartphone },
  { key: "trabajo", label: "Trabajo", icon: Wrench },
  { key: "cobro", label: "Cobro", icon: DollarSign },
]

// Orden de los estados en el flujo normal
const estadoFlow: EstadoOrden[] = [
  "RECIBIDO",
  "EN_DIAGNOSTICO",
  "PRESUPUESTADO",
  "APROBADO",
  "EN_REPARACION",
  "REPARADO",
  "ENTREGADO",
]

interface OrdenDetailProps {
  ordenId: string
}

export function OrdenDetail({ ordenId }: OrdenDetailProps) {
  const router = useRouter()
  const listaHref = useUltimaListaOrdenes()
  const { data: session } = useSession()
  const { confirm, alert } = useModal()
  const term = useTerminologia()
  const te = useTextosEquipo()
  const { formatPrice, formatDate, currency, timezone, pais, rubro } = useCurrency()
  const [orden, setOrden] = useState<OrdenServicio | null>(null)
  const [tecnicosDe, setTecnicosDe] = useState<{ para: string; lista: UserType[] } | null>(null)
  const [loading, setLoading] = useState(true)
  const [updating, setUpdating] = useState(false)
  const [showReingreso, setShowReingreso] = useState(false)
  const [editarEquipoOpen, setEditarEquipoOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [downloadingPdf, setDownloadingPdf] = useState(false)
  const [descargandoInforme, setDescargandoInforme] = useState(false)
  const [printingPdf, setPrintingPdf] = useState(false)
  // Hoja de esta impresión: arranca en la del taller y solo cambia lo que se le pide al server.
  const ordenPapel = useOrdenPapel()
  const [activeTab, setActiveTab] = useState("repuestos")
  // Mobile/app only: the detail is split into sections so the screen isn't one
  // endless scroll. Desktop (lg+) ignores this and shows the two-column layout.
  const [seccionMovil, setSeccionMovil] = useState<SeccionMovil>("resumen")
  const soloEnMovil = (seccion: SeccionMovil) => mobileSectionClass(seccionMovil, seccion)
  const [showEntregaDialog, setShowEntregaDialog] = useState(false)
  const [sinCobroEntrega, setSinCobroEntrega] = useState(false)
  const [showCobrarDialog, setShowCobrarDialog] = useState(false)
  const [showReparadoDialog, setShowReparadoDialog] = useState(false)
  const [showNCDialog, setShowNCDialog] = useState(false)
  const [linkCopied, setLinkCopied] = useState(false)
  const { size: etiquetaSize, ready: etiquetaSizeReady, update: updateEtiquetaSize } = useEtiquetaSize()
  // Antes de que la org responda, no se fuerza el default: printDeviceLabel lo resuelve.
  const etiquetaOpts = etiquetaSizeReady ? { size: etiquetaSize } : undefined

  const isAdmin = session?.user?.role === "ADMIN"
  const puedeCobrar = usePuedeCobrar()
  const userRole = session?.user?.role
  // A technician does not reassign, and the picker lists the handling branch's technicians: for
  // anyone else the server says whether a choice would be accepted (puedeAsignarTecnico).
  const tecnicoSoloLectura = userRole === "TECNICO" || orden?.puedeAsignarTecnico === false

  const seguimientoUrl = orden?.publicToken
    ? `${typeof window !== "undefined" ? window.location.origin : ""}/seguimiento/${orden.publicToken}`
    : null

  // Persist a single order text field. Returns true on success/no-op (closes the
  // editor), false on error (keeps it open). Used by EditableTextField.
  const saveOrdenField = async (
    body: Record<string, unknown>,
    patch: Partial<OrdenServicio>,
    successMsg: string
  ): Promise<boolean> => {
    if (!orden) return false
    try {
      const res = await fetch(`/api/ordenes/${orden.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      if (res.ok) {
        setOrden({ ...orden, ...patch })
        toast.success(successMsg)
        return true
      }
      const data = await res.json().catch(() => ({}))
      toast.error(data.error || "Error al guardar")
      return false
    } catch {
      toast.error("Error al guardar")
      return false
    }
  }

  const handleSaveProblema = async (next: string): Promise<boolean> => {
    const value = next.trim()
    if (!orden || value === orden.problemaReportado) return true
    return saveOrdenField(
      { problemaReportado: value },
      { problemaReportado: value },
      "Problema reportado actualizado"
    )
  }

  const handleSaveFechaPrometida = async (fecha: string | null): Promise<boolean> => {
    if (!orden) return false
    const current = orden.fechaPrometida
      ? todayInTimeZone(timezone, new Date(orden.fechaPrometida))
      : null
    if (fecha === current) return true
    return saveOrdenField(
      { fechaPrometida: fecha },
      { fechaPrometida: fecha ? dateOnlyToNoonUtcISO(fecha) : null } as Partial<OrdenServicio>,
      "Fecha prometida actualizada"
    )
  }

  // Mirrors the PUT guard: a TECNICO can open an unassigned order (to take it)
  // but can only update orders assigned to them.
  const canEditFechaPrometida = userRole !== "TECNICO" || orden?.tecnicoId === session?.user?.id

  const handleSaveDiagnostico = async (next: string): Promise<boolean> => {
    const value = next.trim() || null
    if (!orden || (value || "") === (orden.diagnostico || "")) return true
    return saveOrdenField(
      { diagnostico: value },
      { diagnostico: value },
      "Diagnóstico actualizado"
    )
  }

  const handleSaveNotasInternas = async (next: string): Promise<boolean> => {
    const value = next.trim() || null
    if (!orden || (value || "") === (orden.notasInternas || "")) return true
    return saveOrdenField(
      { notasInternas: value },
      { notasInternas: value },
      "Notas internas actualizadas"
    )
  }

  const handleSaveAccesorios = async (next: string): Promise<boolean> => {
    const value = next.trim() || null
    if (!orden || (value || "") === (orden.accesorios || "")) return true
    return saveOrdenField({ accesorios: value }, { accesorios: value }, "Accesorios actualizados")
  }

  const handleSaveObservaciones = async (next: string): Promise<boolean> => {
    const value = next.trim() || null
    if (!orden || (value || "") === (orden.observaciones || "")) return true
    return saveOrdenField({ observaciones: value }, { observaciones: value }, "Observaciones actualizadas")
  }

  const handleSaveTelefonoContacto = async (next: string): Promise<boolean> => {
    const value = next.trim() || null
    if (!orden || (value || "") === (orden.telefonoContacto || "")) return true
    return saveOrdenField(
      { telefonoContacto: value },
      { telefonoContacto: value },
      "Teléfono de contacto actualizado"
    )
  }

  const handleCopyLink = async () => {
    if (!seguimientoUrl) return
    try {
      await navigator.clipboard.writeText(seguimientoUrl)
      setLinkCopied(true)
      toast.success("Link copiado al portapapeles")
      setTimeout(() => setLinkCopied(false), 2000)
    } catch {
      // fallback
    }
  }

  const handleShareWhatsApp = async () => {
    const contactPhone = orden?.telefonoContacto || orden?.cliente?.telefono
    if (!seguimientoUrl || !contactPhone) return
    const codigoDisplay = orden.codigoOrden || `#${orden.numeroOrden}`

    let message: string
    try {
      const [{ resolvePlantilla }, configRes] = await Promise.all([
        import("@/lib/whatsapp/plantillas-catalog"),
        fetch("/api/notificaciones/config"),
      ])
      const config = configRes.ok ? await configRes.json() : null
      message = resolvePlantilla(
        "orden_compartir_seguimiento",
        {
          cliente: orden.cliente?.nombre || "",
          codigo_orden: codigoDisplay,
          link_seguimiento_publico: seguimientoUrl,
          empresa: (orden as any).organizationName || (orden as any).organization?.nombre || "",
        },
        config?.plantillasWhatsapp ?? null,
      )
    } catch {
      message = `Hola ${orden.cliente?.nombre}, desde acá podés seguir el estado de tu ${te.equipo} (Orden ${codigoDisplay}):\n${seguimientoUrl}`
    }

    window.open(generateWhatsAppUrl(contactPhone, message, pais), "_blank")
  }

  const fetchOrden = useCallback(async () => {
    try {
      const res = await fetch(`/api/ordenes/${ordenId}`)
      if (!res.ok) {
        router.push("/ordenes")
        return
      }
      const data = await res.json()
      setOrden(data)
    } catch (error) {
      console.error("Error fetching orden:", error)
      // `id` fijo: evita apilar un toast por cada intento fallido del polling
      // de 15s (useVisibilityPolling), en vez de solo loguear en consola.
      toast.error("No se pudo actualizar la orden", { id: "fetch-orden-error" })
    } finally {
      setLoading(false)
    }
  }, [ordenId, router])

  useEffect(() => {
    fetchOrden()
  }, [ordenId, fetchOrden])

  // Estado físico que la tarjeta ya cargó: lo usa el ticket térmico reimpreso desde aquí.
  const [estadoFisicoTicket, setEstadoFisicoTicket] = useState<EstadoFisicoPDF | null>(null)

  // Who can be assigned is decided by the branch that handles the order (BM-4), not
  // by the viewer's, so the list waits for the order and follows its branch.
  const sucursalAtiendeId = orden?.sucursalAtiendeId
  // The list is filed under the branch it was fetched for: after the order moves to another
  // branch, the previous branch's technicians are never shown, even if the refetch fails.
  const listaCargada = !!tecnicosDe && tecnicosDe.para === sucursalAtiendeId
  const tecnicos = listaCargada ? tecnicosDe.lista : []
  useEffect(() => {
    // A viewer who cannot assign has no use for the list (and its branch is not the one it would be
    // computed against): no request, so no failure to report and no mark to compute.
    if (!sucursalAtiendeId || tecnicoSoloLectura) return
    let vigente = true
    const fallo = () => {
      if (vigente) toast.error("No se pudo cargar la lista de técnicos", { id: "fetch-tecnicos-error" })
    }
    fetch(`/api/tecnicos?sucursalId=${encodeURIComponent(sucursalAtiendeId)}`, { cache: "no-store" })
      .then(async (res) => {
        const data = res.ok ? await res.json() : null
        if (!Array.isArray(data)) return fallo()
        if (vigente) setTecnicosDe({ para: sucursalAtiendeId, lista: data })
      })
      .catch((error) => {
        console.error("Error fetching tecnicos:", error)
        fallo()
      })
    return () => {
      vigente = false
    }
  }, [sucursalAtiendeId, tecnicoSoloLectura])

  // Polling: re-fetch the orden every 15 seconds while the tab is visible.
  // Previously used Supabase Realtime with an HS256-minted JWT (PR3), which
  // was abandoned because the production Supabase project uses asymmetric JWT
  // signing (ECC P-256) — HS256 tokens are rejected with JwtSignatureError.
  useVisibilityPolling(fetchOrden, 15000, Boolean(ordenId))

  const handleUpdateEstado = async (nuevoEstado: EstadoOrden) => {
    // ENTREGADO_SIN_REPARACION comparte el flujo de entrega: el backend lo
    // deriva de esRetiro (SIN_REPARACION + entrega con cobro). Sin este caso,
    // el estado caía al PUT genérico y se salteaba fecha de entrega, cargo a
    // cuenta corriente, consumo de reservas y firmas.
    if (nuevoEstado === "ENTREGADO" || nuevoEstado === "ENTREGADO_SIN_REPARACION") {
      setSinCobroEntrega(false)
      setShowEntregaDialog(true)
      return
    }

    if (nuevoEstado === "ENTREGADO_SIN_COBRO") {
      setSinCobroEntrega(true)
      setShowEntregaDialog(true)
      return
    }

    // REPARADO abre un modal de cierre de precio (captura costo_final + marca
    // reparado en un solo PUT) en vez del PUT directo, que fallaba con 400
    // cuando la orden venía sin costo del flujo express.
    if (nuevoEstado === "REPARADO") {
      setShowReparadoDialog(true)
      return
    }

    if (nuevoEstado === "CANCELADO" || nuevoEstado === "SIN_REPARACION") {
      const label = nuevoEstado === "CANCELADO" ? "Cancelar" : "Marcar sin reparación"
      const totalCobrado = orden?.totalCobrado || 0
      const tieneCobros = totalCobrado > 0
      const desc = tieneCobros
        ? `⚠️ Esta orden tiene ${formatPrice(totalCobrado)} cobrados. Si cancelás sin anular esos cobros, quedan como ingreso real en finanzas (no se descuentan automáticamente). Abrí el botón de cobros de la orden y anulá los que correspondan o registrá un reembolso manual en Caja antes de proceder.`
        : `¿Estás seguro de cambiar el estado a "${ESTADO_LABELS[nuevoEstado]}"? Esta acción puede ser difícil de revertir.`
      const confirmed = await confirm({
        title: label,
        description: desc,
        confirmText: label,
        variant: "danger",
      })
      if (!confirmed) return
    }

    setUpdating(true)
    try {
      const res = await fetch(`/api/ordenes/${ordenId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estado: nuevoEstado }),
      })
      if (res.ok) {
        fetchOrden()
        toast.success("Estado actualizado")
      } else {
        const error = await res.json()
        await alert({ title: "Error", description: error.error || "Error al actualizar estado", variant: "error" })
      }
    } catch (error) {
      console.error("Error updating estado:", error)
      await alert({ title: "Error", description: "Error al actualizar estado", variant: "error" })
    } finally {
      setUpdating(false)
    }
  }

  const handleEntregaSuccess = async (pendienteCobro?: number) => {
    setShowEntregaDialog(false)
    // Refrescar ANTES de abrir el cobro: el diálogo lee costoFinal del estado,
    // y en la entrega puede haberse confirmado un total distinto al que tenía.
    await fetchOrden()
    toast.success("Estado actualizado")

    // El cobro es parte del flujo de entrega, no un trámite aparte: si quedó
    // saldo, se abre solo. Sigue siendo opcional — cerrarlo deja el saldo en
    // la cuenta corriente del cliente, igual que antes.
    if (puedeCobrar && !sinCobroEntrega && (pendienteCobro ?? 0) > 0) {
      setShowCobrarDialog(true)
    }
    setSinCobroEntrega(false)
  }

  const handleAsignarTecnico = async (tecnicoId: string | null) => {
    setUpdating(true)
    try {
      const res = await fetch(`/api/ordenes/${ordenId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tecnicoId }),
      })
      if (res.ok) {
        fetchOrden()
        toast.success("Técnico asignado")
      } else {
        const error = await res.json()
        await alert({ title: "Error", description: error.error || "Error al asignar técnico", variant: "error" })
      }
    } catch (error) {
      console.error("Error assigning tecnico:", error)
      await alert({ title: "Error", description: "Error al asignar técnico", variant: "error" })
    } finally {
      setUpdating(false)
    }
  }

  // A TECNICO takes an unassigned order for himself (opt-in org permission).
  // The server decides; a 409 means somebody else got it first.
  const handleTomarOrden = async () => {
    setUpdating(true)
    try {
      const res = await fetch(`/api/ordenes/${ordenId}/tomar`, { method: "POST" })
      if (res.ok) {
        toast.success("Tomaste la orden")
      } else {
        const error = await res.json().catch(() => ({}))
        await alert({ title: "No se pudo tomar la orden", description: error.error || "Error al tomar la orden", variant: "error" })
      }
      // Refresh in both cases: after a 409 the card must show the new technician.
      fetchOrden()
    } catch (error) {
      console.error("Error taking orden:", error)
      await alert({ title: "Error", description: "Error al tomar la orden", variant: "error" })
    } finally {
      setUpdating(false)
    }
  }

  const handleUpdateField = async (field: string, value: any) => {
    setUpdating(true)
    try {
      const res = await fetch(`/api/ordenes/${ordenId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: value }),
      })
      if (res.ok) {
        fetchOrden()
        toast.success("Actualizado")
      } else {
        const error = await res.json()
        await alert({ title: "Error", description: error.error || "Error al actualizar", variant: "error" })
      }
    } catch (error) {
      console.error(`Error updating ${field}:`, error)
      await alert({ title: "Error", description: "Error al actualizar", variant: "error" })
    } finally {
      setUpdating(false)
    }
  }

  const handleGenerarFactura = async () => {
    const confirmed = await confirm({
      title: "Generar remito",
      description: "¿Generar remito para esta orden?",
      confirmText: "Generar",
      variant: "info",
    })
    if (!confirmed) return

    setUpdating(true)
    try {
      const res = await fetch("/api/facturacion/generar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ordenId }),
      })

      if (res.ok) {
        await alert({
          title: "Remito generado",
          description: "El remito se generó correctamente",
          variant: "success",
        })
        router.push("/facturacion")
      } else {
        const error = await res.json()
        await alert({
          title: "Error",
          description: error.error || "Error al generar remito",
          variant: "error",
        })
      }
    } catch (error) {
      await alert({
        title: "Error",
        description: "Error al generar remito",
        variant: "error",
      })
    } finally {
      setUpdating(false)
    }
  }

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true)
    try {
      const res = await fetch(ordenPapel.pdfUrl(ordenId))
      if (!res.ok) throw new Error("Error al generar PDF")
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      window.open(url, "_blank")
    } catch (error) {
      await alert({
        title: "Error",
        description: "No se pudo abrir el PDF",
        variant: "error",
      })
    } finally {
      setDownloadingPdf(false)
    }
  }

  const handleInformeTecnico = async () => {
    setDescargandoInforme(true)
    try {
      const res = await fetch(`/api/ordenes/${ordenId}/informe`)
      if (!res.ok) throw new Error("Error al generar el informe")
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      window.open(url, "_blank")
    } catch {
      await alert({
        title: "Error",
        description: "No se pudo generar el informe técnico",
        variant: "error",
      })
    } finally {
      setDescargandoInforme(false)
    }
  }

  const handlePrintPdf = async () => {
    setPrintingPdf(true)
    try {
      const res = await fetch(ordenPapel.pdfUrl(ordenId))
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
      await alert({
        title: "Error",
        description: "No se pudo imprimir el PDF",
        variant: "error",
      })
    } finally {
      setPrintingPdf(false)
    }
  }

  const handleDeleteOrden = async () => {
    if (!orden) return
    const codigoDisplay = orden.codigoOrden || `#${orden.numeroOrden}`
    const confirmed = await confirm({
      title: "Eliminar orden",
      description: `¿Estás seguro de eliminar la orden ${codigoDisplay}? Esta acción no se puede deshacer.`,
      confirmText: "Eliminar",
      variant: "danger",
    })
    if (!confirmed) return

    setDeleting(true)
    try {
      const res = await fetch(`/api/ordenes/${ordenId}`, { method: "DELETE" })
      if (res.ok) {
        toast.success("Orden eliminada")
        router.push(listaHref)
      } else {
        const error = await res.json()
        await alert({
          title: "Error",
          description: error.error || "Error al eliminar orden",
          variant: "error",
        })
      }
    } catch (error) {
      await alert({
        title: "Error",
        description: "Error al eliminar orden",
        variant: "error",
      })
    } finally {
      setDeleting(false)
    }
  }

  // Loading state
  if (loading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-4">
          <Skeleton className="h-10 w-10 rounded-md" />
          <div className="space-y-2">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-6 w-24" />
          </div>
        </div>
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-[400px] lg:col-span-2" />
          <Skeleton className="h-[400px]" />
        </div>
      </div>
    )
  }

  if (!orden) {
    return <div className="text-center py-8 text-muted-foreground">Orden no encontrada</div>
  }

  // El remito vigente; si el anterior se anulo, se puede generar otro.
  const remitoOrden = remitoActivo(orden.facturas)

  // Multimoneda S6: líneas en divisa de la orden (repuestos y servicios).
  const lineasDivisa = [...((orden as any).repuestos ?? []), ...((orden as any).servicios ?? [])].filter(
    (l: any) => l?.monedaOrigen
  )
  // S7: una orden nacida de un presupuesto con líneas en divisa ya tiene cotización, aunque no
  // tenga líneas propias. La fijan esas líneas: sin propias no hay nada que recotizar en la orden.
  const monedaHeredada = monedaDelPresupuestoOrigen(ordenId, (orden as any).cotizaciones)
  const hayLineasDivisa = lineasDivisa.length > 0 || monedaHeredada !== null
  const monedaLineasDivisa = (lineasDivisa[0]?.monedaOrigen ?? monedaHeredada) as "USD" | "EUR" | null

  // A practice order gets its own read-only view: no state change, cobro,
  // sena, parts, quotes, invoices or printing (see PracticaOrdenDetail).
  // Every hook of this component runs above this line.
  if (orden.esPractica) {
    return <PracticaOrdenDetail orden={orden} isAdmin={isAdmin} />
  }

  // ESPERANDO_REPUESTO es un sub-estado de EN_REPARACION, mapear al mismo índice
  const estadoParaProgreso = orden.estado === "ESPERANDO_REPUESTO" ? "EN_REPARACION" : orden.estado
  const currentEstadoIndex = estadoFlow.indexOf(estadoParaProgreso)
  const isRetiro = orden.estado === "ENTREGADO_SIN_REPARACION"
  const isSinCobro = orden.estado === "ENTREGADO_SIN_COBRO"
  const progressPercentage = orden.estado === "CANCELADO" || orden.estado === "SIN_REPARACION"
    ? 0
    : Math.round(((currentEstadoIndex + 1) / estadoFlow.length) * 100)

  // Resumen del encabezado: lo que el mostrador busca primero (cliente, equipo, cuánto se debe).
  const costoFinalNum = Number(orden.costoFinal ?? 0)
  const saldoPendiente = Math.max(
    0,
    pendienteOrden({
      costoFinal: costoFinalNum,
      descuentoCobro: orden.descuentoCobro || 0,
      totalCobrado: orden.totalCobrado || 0,
      aplicadoNotasCredito: orden.aplicadoNotasCredito ?? 0,
    })
  )
  const equipoResumen = [orden.marca, orden.dispositivo].filter(Boolean).join(" ")
  const telefonoCliente = orden.telefonoContacto || orden.cliente?.telefono
  // TECNICO en una organización que oculta el teléfono de los clientes (permiso 416): el
  // servidor no manda el número, y la ficha lo dice en vez de mostrar un dato vacío.
  const telefonoOculto = (orden as { telefonoOculto?: boolean }).telefonoOculto === true
  const estadoSinCobro = orden.estado === "CANCELADO" || orden.estado === "SIN_REPARACION"
  // Mismas condiciones que el botón "Cobrar" de OrdenCostosCard.
  // Detalle con costos y ganancia de la tarjeta "Presupuesto y costos": solo ADMIN.
  const detalleCobro = isAdmin
    ? {
        cotizaciones: (orden as any).cotizaciones || [],
        servicios: (orden as any).servicios || [],
        repuestos: (orden as any).repuestos || [],
      }
    : undefined
  const mostrarCobrar = puedeCobrar && userRole !== "TECNICO" && costoFinalNum > 0 && saldoPendiente > 0 && !estadoSinCobro
  // La acción que la ficha empuja según estado y rol: la usan la tarjeta Estado y la barra del celular.
  const puedeTomarOrden = (orden as any).puedeTomar === true && !orden.tecnicoId
  const acciones = accionPrincipalOrden({
    estado: orden.estado,
    rol: userRole,
    asignadaAMi: !!orden.tecnicoId && orden.tecnicoId === session?.user?.id,
    puedeTomar: puedeTomarOrden,
    puedeCobrarSaldo: mostrarCobrar,
  })
  const accionPrincipal = acciones.principal
  const accionEstadoPrincipal = accionPrincipal?.tipo === "estado" ? accionPrincipal : null
  const ejecutarAccionPrincipal = () => {
    if (!accionPrincipal) return
    if (accionPrincipal.tipo === "estado") void handleUpdateEstado(accionPrincipal.estado)
    else if (accionPrincipal.tipo === "tomar") void handleTomarOrden()
    else setShowCobrarDialog(true)
  }

  return (
    <div className="flex flex-col gap-4 lg:gap-6">
      {/* Header */}
      <div className="flex flex-col gap-3 lg:gap-4">
        <div className="flex items-start gap-3 lg:items-center lg:gap-4">
          {/* Phones: back arrow + "Orden …" live in the app bar (AppTitleSync) */}
          <AppTitleSync title={orden.codigoOrden || `Orden #${orden.numeroOrden}`} backHref={listaHref} />
          <Link href={listaHref} aria-label="Volver a órdenes" className="max-lg:hidden">
            <IconButton label="Volver a órdenes" variant="outline">
              <ArrowLeft className="h-4 w-4" />
            </IconButton>
          </Link>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="text-xl font-bold max-lg:sr-only lg:text-2xl">
                Orden {orden.codigoOrden || `#${orden.numeroOrden}`}
              </h1>
              <EstadoOrdenAnimado estado={orden.estado} />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              {orden.cliente?.nombre && <span className="font-medium">{orden.cliente.nombre}</span>}
              {telefonoCliente && (
                <a href={`tel:${telefonoCliente}`} className="inline-flex items-center gap-1 text-primary hover:underline">
                  <Phone className="h-3.5 w-3.5" />
                  {telefonoCliente}
                </a>
              )}
              {equipoResumen && (
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <Smartphone className="h-3.5 w-3.5" />
                  {equipoResumen}
                </span>
              )}
              {costoFinalNum > 0 && !estadoSinCobro && (
                saldoPendiente > 0 ? (
                  <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    Saldo {formatPrice(saldoPendiente)}
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-full border border-green-300 bg-green-50 px-2 py-0.5 text-xs font-semibold text-green-900 dark:border-green-800 dark:bg-green-950/40 dark:text-green-200">
                    Cobrado
                  </span>
                )
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Ingresado el {formatDate(orden.fechaIngreso)}
            </p>
            {orden.recepcionId && (
              <Link
                href={`/ordenes/recepcion/${orden.recepcionId}`}
                className="inline-flex items-center gap-1.5 mt-1 text-xs font-medium text-primary hover:underline"
              >
                <Layers className="h-3 w-3" />
                Parte del lote {orden.recepcionCodigo || ""}
              </Link>
            )}
          </div>
        </div>
        {/* Mobile/app: one swipeable row instead of 3–4 wrapped rows of buttons */}
        <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 [&::-webkit-scrollbar]:hidden [&>*]:shrink-0 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0 lg:pb-0">
          {/* Sin el número en el navegador no hay a quién escribirle (permiso 416). */}
          {!telefonoOculto && (
          <WhatsAppDialog
            context={(() => {
              const o: any = orden
              const slug = (() => {
                if (typeof window === "undefined") return undefined
                const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"
                const h = window.location.hostname
                return h.endsWith(`.${rootDomain}`) ? h.replace(`.${rootDomain}`, "") : undefined
              })()
              // Garantía vigente (la más reciente activa)
              const garantiasArr: any[] = Array.isArray(o.garantia) ? o.garantia : (o.garantia ? [o.garantia] : [])
              const gActiva = garantiasArr
                .filter((g) => g && g.estado === "ACTIVA")
                .sort((a, b) => new Date(b.fecha_vencimiento).getTime() - new Date(a.fecha_vencimiento).getTime())[0]
              // Saldo pendiente derivado de cobros vs costo
              const baseTotal = Number(o.costoFinal ?? o.presupuesto ?? 0)
              const cobrado = Number(o.totalCobrado ?? 0) + Number(o.sena ?? 0) - Number(o.descuentoCobro ?? 0)
              const saldoPendiente = Math.max(0, baseTotal - cobrado)
              // Demora: fechaPrometida pasada y no entregada
              const fechaPromTs = o.fechaPrometida ? new Date(o.fechaPrometida).getTime() : null
              const entregada = ["ENTREGADO", "ENTREGADO_SIN_REPARACION", "ENTREGADO_SIN_COBRO", "CANCELADO"].includes(o.estado)
              const esDemora = fechaPromTs != null && fechaPromTs < Date.now() && !entregada
              return {
                organizationId: session?.user?.organizationId || o.organizationId || "",
                organizationName: o.organizationName || "",
                organizationSlug: slug,
                moneda: o.organizationMoneda || currency,
                zonaHoraria: o.organizationZonaHoraria || timezone,
                cliente: {
                  id: o.cliente!.id,
                  nombre: o.cliente!.nombre,
                  email: o.cliente!.email,
                  telefono: o.cliente!.telefono,
                  telefonoContacto: o.telefonoContacto,
                },
                orden: {
                  id: o.id,
                  numeroOrden: o.numeroOrden,
                  estado: o.estado,
                  estadoAnterior: o.estadoAnterior ?? undefined,
                  dispositivo: o.dispositivo,
                  presupuesto: o.presupuesto,
                  fechaCompletado: o.fechaCompletado ? new Date(o.fechaCompletado) : null,
                  publicToken: o.publicToken,
                },
                ...(gActiva && {
                  garantia: {
                    id: gActiva.id,
                    diasValidez: gActiva.dias_validez,
                    fechaVencimiento: new Date(gActiva.fecha_vencimiento),
                  },
                }),
                ...(saldoPendiente > 0 && {
                  pago: {
                    monto: 0,
                    saldoPendiente,
                  },
                }),
                ...(esDemora && {
                  demora: {
                    motivo: `La fecha estimada de entrega (${formatDate(o.fechaPrometida)}) ya pasó`,
                  },
                }),
              }
            })()}
          />
          )}
          <Button variant="outline" size="sm" onClick={handleDownloadPdf} disabled={downloadingPdf}>
            <FileDown className="h-4 w-4 mr-2" />
            {downloadingPdf ? "..." : "PDF"}
          </Button>
          <Button variant="outline" size="sm" onClick={handlePrintPdf} disabled={printingPdf}>
            <Printer className="h-4 w-4 mr-2" />
            {printingPdf ? "..." : "Imprimir"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleInformeTecnico}
            disabled={descargandoInforme}
            title="Informe técnico para el cliente: diagnóstico, avances, trabajo y fotos"
          >
            <FileText className="h-4 w-4 mr-2" />
            {descargandoInforme ? "..." : "Informe técnico"}
          </Button>
          <OrdenPapelSelect
            value={ordenPapel.papel}
            onChange={ordenPapel.setPapel}
            orgDefault={ordenPapel.orgDefault}
            disabled={downloadingPdf || printingPdf}
          />
          <ThermalPrintOrden orden={{ ...(orden as any), estadoFisico: estadoFisicoTicket }} />
          <select
            value={etiquetaSize}
            onChange={(e) => {
              const s = e.target.value as LabelSize
              void updateEtiquetaSize(s).then((guardado) => {
                if (!guardado) toast.warning("No se pudo guardar para todo el taller. Queda solo en este equipo.")
              })
            }}
            className="h-9 rounded-md border bg-background px-2 text-xs"
            title="Tamaño de etiqueta (térmica): se guarda para todo el taller"
          >
            {LABEL_SIZE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const fecha = orden.fechaIngreso
                ? new Date(orden.fechaIngreso).toLocaleDateString("es-AR", { timeZone: timezone })
                : new Date().toLocaleDateString("es-AR", { timeZone: timezone })
              printDeviceLabel({
                codigoOrden: orden.codigoOrden || `#${orden.numeroOrden}`,
                numeroOrden: orden.numeroOrden,
                clienteNombre: orden.cliente?.nombre || "",
                telefono: orden.telefonoContacto || orden.cliente?.telefono,
                imei: orden.imei,
                identificadorLabel: etiquetaIdentificadorCorta(orden.tipoDispositivo, term("serie")),
                problemaReportado: orden.problemaReportado,
                fechaIngreso: fecha,
                organizationName: (orden as any).organizationName || undefined,
                logoUrl: (orden as any).organizationLogoUrl ?? null,
              }, etiquetaOpts)
            }}
            title={`Imprimir etiqueta para ${te.el}`}
          >
            <Tag className="h-4 w-4 mr-2" />
            Etiqueta
          </Button>
          {orden.estado === "REPARADO" && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const fechaRep = orden.fechaCompletado
                  ? new Date(orden.fechaCompletado).toLocaleDateString("es-AR", { timeZone: timezone })
                  : new Date().toLocaleDateString("es-AR", { timeZone: timezone })
                printDeviceLabel({
                  codigoOrden: orden.codigoOrden || `#${orden.numeroOrden}`,
                  numeroOrden: orden.numeroOrden,
                  clienteNombre: orden.cliente?.nombre || "",
                  telefono: orden.telefonoContacto || orden.cliente?.telefono,
                  imei: orden.imei,
                  identificadorLabel: etiquetaIdentificadorCorta(orden.tipoDispositivo, term("serie")),
                  problemaReportado: orden.problemaReportado,
                  fechaIngreso: fechaRep,
                  organizationName: (orden as any).organizationName || undefined,
                  logoUrl: (orden as any).organizationLogoUrl ?? null,
                  variant: "reparado",
                  fechaReparacion: fechaRep,
                }, etiquetaOpts)
              }}
              title={`Imprimir etiqueta de reparado para pegar en ${te.el}`}
            >
              <BadgeCheck className="h-4 w-4 mr-2" />
              Etiqueta reparado
            </Button>
          )}
          {isAdmin && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button aria-label="Más acciones" variant="outline" size="sm">
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {/* Con remito ya generado se ofrece verlo: el PDF se arma en el
                    momento con los datos actuales, no hace falta generarlo de nuevo. */}
                {remitoOrden ? (
                  <DropdownMenuItem onClick={() => window.open(`/api/facturacion/${remitoOrden.id}/pdf`, "_blank")}>
                    <Receipt className="h-4 w-4 mr-2" />
                    Ver remito
                  </DropdownMenuItem>
                ) : (orden.estado === "REPARADO" || orden.estado === "ENTREGADO") && (
                  <DropdownMenuItem onClick={handleGenerarFactura} disabled={updating}>
                    <Receipt className="h-4 w-4 mr-2" />
                    Generar remito
                  </DropdownMenuItem>
                )}
                {orden.estado === "ENTREGADO" && !orden.esReingreso && (
                  <DropdownMenuItem onClick={() => setShowReingreso(true)} disabled={updating}>
                    <Shield className="h-4 w-4 mr-2" />
                    Re-ingreso por garantía
                  </DropdownMenuItem>
                )}
                {(orden.totalCobrado || 0) > 0 && (
                  <DropdownMenuItem onClick={() => setShowNCDialog(true)}>
                    <Receipt className="h-4 w-4 mr-2" />
                    Emitir nota de crédito
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive-text focus:text-destructive-text"
                  onClick={handleDeleteOrden}
                  disabled={deleting}
                >
                  <Trash2 className="h-4 w-4 mr-2" />
                  Eliminar orden
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {/* Banner de retiro sin reparación */}
      {isRetiro && (
        <StatusBanner tone="warning" icon={Package}>
          Retirado sin reparación: el cliente retiró {te.el} sin reparar.
        </StatusBanner>
      )}

      {/* Banner de entrega sin cobro */}
      {isSinCobro && (
        <StatusBanner tone="success" icon={HandCoins}>
          Entregado al cliente sin cobro.
          {orden.motivoSinCobro &&
            ` Motivo: ${MOTIVO_SIN_COBRO_LABELS[orden.motivoSinCobro as MotivoSinCobro] || orden.motivoSinCobro}.`}
        </StatusBanner>
      )}

      {/* Banner de re-ingreso */}
      {orden.esReingreso && (
        <StatusBanner tone="info" icon={Shield}>
          {orden.ordenOrigenId ? (
            <>
              Re-ingreso por garantía. Orden original:{" "}
              <Link href={`/ordenes/${orden.ordenOrigenId}`} className="underline hover:text-primary">
                ver orden original
              </Link>
            </>
          ) : (
            "Re-ingreso por garantía de una venta."
          )}
        </StatusBanner>
      )}

      {isAdmin && (
        <ReingresoGarantiaDialog
          open={showReingreso}
          onOpenChange={setShowReingreso}
          ordenId={ordenId}
          onCreado={(r) => {
            setShowReingreso(false)
            toast.success(`Re-ingreso creado: orden ${r.codigoOrden || `#${r.numeroOrden}`}`)
            router.push(`/ordenes/${r.id}`)
          }}
        />
      )}

      {/* Mobile/app: section switcher */}
      <MobileSectionTabs
        label="Secciones de la orden"
        value={seccionMovil}
        onChange={setSeccionMovil}
        sections={SECCIONES_MOVIL.map((s) => ({
          ...s,
          alert: s.key === "cobro" && costoFinalNum > 0 && !estadoSinCobro && saldoPendiente > 0,
        }))}
      />

      {/* Progress Bar */}
      {orden.estado !== "CANCELADO" && orden.estado !== "SIN_REPARACION" && !isRetiro && !isSinCobro && (
        <div className={cn("space-y-2", soloEnMovil("resumen"))}>
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Progreso</span>
            <span>{progressPercentage}%</span>
          </div>
          <div className="h-2 bg-muted rounded-full overflow-hidden">
            <div
              className="h-full bg-primary transition-all duration-500"
              style={{ width: `${progressPercentage}%` }}
            />
          </div>
        </div>
      )}

      {/* Mobile: Resumen — estado, técnico, link de seguimiento */}
      <div className={cn("lg:hidden space-y-3", soloEnMovil("resumen"))}>
        <OrdenEstadoCard
          estado={orden.estado}
          fechaIngreso={orden.fechaIngreso}
          fechaPrometida={orden.fechaPrometida}
          fechaCompletado={orden.fechaCompletado}
          updating={updating}
          onUpdateEstado={handleUpdateEstado}
          esRetiro={isRetiro}
          onUpdateFechaPrometida={canEditFechaPrometida ? handleSaveFechaPrometida : undefined}
          accionPrincipal={null /* phones: the sticky bottom bar already carries it */}
          soloLectura={!acciones.puedeCambiarEstado}
        />
        <OrdenTecnicoCard
          tecnicoId={orden.tecnicoId}
          tecnicos={tecnicos}
          tecnicoActual={orden.tecnico}
          listaCargada={listaCargada}
          updating={updating}
          onAsignarTecnico={handleAsignarTecnico}
          readOnly={tecnicoSoloLectura}
          puedeTomar={puedeTomarOrden}
          onTomar={handleTomarOrden}
        />
        {(orden as any).recibidoPor && (
          <p className="px-1 text-xs text-muted-foreground">
            Recibido por <span className="font-medium text-foreground">{(orden as any).recibidoPor.nombre}</span>
          </p>
        )}
        {seguimientoUrl && (
          <Card>
            <CardContent className="p-3">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <Link2 className="h-3.5 w-3.5" />
                Link de seguimiento
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" className="flex-1" onClick={handleCopyLink}>
                  {linkCopied ? <Check className="h-4 w-4 mr-1.5 text-green-500" /> : <Copy className="h-4 w-4 mr-1.5" />}
                  {linkCopied ? "Copiado" : "Copiar link"}
                </Button>
                {!telefonoOculto && (
                  <Button variant="outline" size="sm" className="flex-1" onClick={handleShareWhatsApp}>
                    <ExternalLink className="h-4 w-4 mr-1.5" />
                    WhatsApp
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        )}
        {isAdmin && <DobleCargaWarning orden={orden} />}
      </div>

      {/* Main Content - 2 columns. grid-cols-1 (minmax(0,1fr)) keeps the scrolling tab bar from widening the page on mobile */}
      <div
        className={cn(
          "grid grid-cols-1 gap-6 lg:grid-cols-3",
          (seccionMovil === "resumen" || seccionMovil === "cobro") && "max-lg:hidden"
        )}
      >
        {/* Left Column - Info. flex+gap (not space-y) so sections hidden on mobile leave no stray margin */}
        <div className="lg:col-span-2 flex flex-col gap-4 lg:gap-6">
          {/* Main Info Card */}
          <Card className={soloEnMovil("detalle")}>
            <CardContent className="p-4 lg:p-6">
              <div className="grid gap-4 md:grid-cols-2 lg:gap-6">
                {/* Cliente */}
                <div className="space-y-3">
                  <FieldSectionLabel icon={User}>Cliente</FieldSectionLabel>
                  <div className="space-y-2">
                    <h3 className="text-lg font-semibold">{orden.cliente?.nombre}</h3>
                    <div className="flex items-center gap-2 text-sm">
                      <Phone className="h-4 w-4 text-muted-foreground" />
                      {orden.cliente?.telefono ? (
                        <a href={`tel:${orden.cliente.telefono}`} className="hover:text-primary">
                          {orden.cliente.telefono}
                        </a>
                      ) : (
                        <span className="text-muted-foreground">
                          {telefonoOculto ? "Teléfono oculto por el administrador" : "Sin teléfono"}
                        </span>
                      )}
                    </div>
                    {orden.cliente?.email && (
                      <div className="flex items-center gap-2 text-sm">
                        <Mail className="h-4 w-4 text-muted-foreground" />
                        <span className="text-muted-foreground">{orden.cliente.email}</span>
                      </div>
                    )}
                    {orden.cliente?.direccion && (
                      <div className="flex items-center gap-2 text-sm">
                        <MapPin className="h-4 w-4 text-muted-foreground" />
                        <span className="text-muted-foreground">{orden.cliente.direccion}</span>
                      </div>
                    )}
                    {!telefonoOculto && <div className="pt-2">
                      <EditableTextField
                        icon={Phone}
                        label="Teléfono para avisos"
                        value={orden.telefonoContacto || ""}
                        onSave={handleSaveTelefonoContacto}
                        singleLine
                        inputType="tel"
                        placeholder={orden.cliente?.telefono || "Número alternativo"}
                        emptyHint={
                          orden.cliente?.telefono
                            ? `Se usa el del cliente (${orden.cliente.telefono}).`
                            : "Sin teléfono alternativo."
                        }
                      />
                    </div>}
                  </div>
                </div>

                {/* Dispositivo */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <FieldSectionLabel icon={Smartphone}>{term("equipo")}</FieldSectionLabel>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-muted-foreground hover:text-foreground"
                      onClick={() => setEditarEquipoOpen(true)}
                      aria-label={`Editar ${term("equipo").toLowerCase()}`}
                    >
                      <Pencil className="h-3 w-3" />
                    </Button>
                  </div>
                  <div className="space-y-2">
                    {orden.marca && (
                      <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{orden.marca}</p>
                    )}
                    <h3 className="text-lg font-semibold">{orden.dispositivo}</h3>
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      <span className="px-2 py-0.5 bg-primary/10 text-primary rounded-full font-medium">{orden.tipoDispositivo}</span>
                      {orden.color && <span className="px-2 py-0.5 bg-muted rounded-full">{orden.color}</span>}
                    </div>
                    {orden.imei && (
                      <div className="text-sm">
                        <span className="text-muted-foreground">{term("serie")}: </span>
                        <code className="bg-muted px-1.5 py-0.5 rounded text-xs">{orden.imei}</code>
                      </div>
                    )}
                    {orden.codigoAccesoDispositivo && (
                      <div className="text-sm">
                        <span className="text-muted-foreground">Contraseña: </span>
                        {/^Patr[oó]n: /.test(orden.codigoAccesoDispositivo) ? (
                          <PatternDisplay value={orden.codigoAccesoDispositivo} size={80} />
                        ) : (
                          <code className="bg-muted px-1.5 py-0.5 rounded text-xs">{orden.codigoAccesoDispositivo}</code>
                        )}
                      </div>
                    )}
                    {orden.metadata && Object.keys(orden.metadata).length > 0 && (
                      <div className="flex flex-wrap gap-1.5 text-xs mt-1">
                        {Object.entries(orden.metadata).map(([key, val]) => (
                          <span key={key} className="px-2 py-0.5 bg-muted rounded-full">
                            {key}: {String(val)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Problema Reportado */}
              <div className="mt-6 pt-6 border-t">
                <EditableTextField
                  icon={Wrench}
                  label="Problema reportado"
                  value={orden.problemaReportado || ""}
                  onSave={handleSaveProblema}
                  requireValue
                />
              </div>

              {/* Diagnostico - visible desde EN_DIAGNOSTICO en adelante */}
              {(orden.estado !== "RECIBIDO" || orden.diagnostico) && (
                <div className="mt-4 pt-4 border-t">
                  <EditableTextField
                    icon={Search}
                    label="Diagnóstico"
                    value={orden.diagnostico || ""}
                    onSave={handleSaveDiagnostico}
                    placeholder={`Describí el diagnóstico ${te.del}...`}
                    emptyHint="Sin diagnóstico aún. Usá el lápiz para agregar."
                  />
                </div>
              )}

              {/* Accesorios */}
              <div className="mt-4 pt-4 border-t">
                <EditableTextField
                  icon={Package}
                  label="Accesorios recibidos"
                  value={orden.accesorios || ""}
                  onSave={handleSaveAccesorios}
                  placeholder={ejemplosTextos(rubro).accesorios}
                  emptyHint="Sin accesorios."
                />
              </div>

              {/* Observaciones */}
              <div className="mt-4 pt-4 border-t">
                <EditableTextField
                  icon={FileText}
                  label="Observaciones"
                  value={orden.observaciones || ""}
                  onSave={handleSaveObservaciones}
                  placeholder={`Estado ${te.del} al ingresar, golpes, rayones...`}
                  emptyHint="Sin observaciones."
                />
              </div>

              {/* Notas internas - solo uso interno, no visible al cliente */}
              <div className="mt-4 pt-4 border-t">
                <EditableTextField
                  icon={Lock}
                  label={
                    <>
                      Notas internas
                      <span className="text-xs font-normal normal-case text-muted-foreground">(no visibles para el cliente)</span>
                    </>
                  }
                  value={orden.notasInternas || ""}
                  onSave={handleSaveNotasInternas}
                  placeholder="Notas privadas (no se muestran al cliente)..."
                  emptyHint="Sin notas internas. Usá el lápiz para agregar."
                  textareaClassName="bg-amber-50/40 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900"
                  valueClassName="bg-amber-50/40 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900 rounded-md p-2"
                />
              </div>

              {/* Avances: bitácora por etapas; los visibles salen en el PDF de entrega */}
              <div className="mt-4 pt-4 border-t">
                <OrdenAvances ordenId={ordenId} userId={session?.user?.id} isAdmin={isAdmin} />
              </div>
            </CardContent>
          </Card>

          {/* Estado físico: daños al recibir (firmados) y detectados en diagnóstico */}
          <div className={soloEnMovil("detalle")}>
            <EstadoFisicoCard ordenId={ordenId} estado={orden.estado} onCargado={setEstadoFisicoTicket} />
          </div>

          {/* Tabs: Repuestos, Fotos, Checklist, Cotizaciones, Historial */}
          <Tabs value={activeTab} onValueChange={setActiveTab} className={soloEnMovil("trabajo")}>
            <TabsList className="w-full justify-start overflow-x-auto flex-nowrap">
              <TabsTrigger value="repuestos" className="gap-2">
                <Package className="h-4 w-4" />
                Repuestos
              </TabsTrigger>
              {/* Servicios mueve el presupuesto y el costo final de la orden,
                  asi que el panel es solo ADMIN. El trigger sigue al panel: si
                  se muestra sin el, el tecnico abre una pestana vacia. */}
              {isAdmin && (
                <TabsTrigger value="servicios" className="gap-2">
                  <Hammer className="h-4 w-4" />
                  Servicios
                </TabsTrigger>
              )}
              <TabsTrigger value="fotos" className="gap-2">
                <Camera className="h-4 w-4" />
                Fotos
              </TabsTrigger>
              <TabsTrigger value="checklist" className="gap-2">
                <ClipboardCheck className="h-4 w-4" />
                Checklist
              </TabsTrigger>
              <TabsTrigger value="cotizaciones" className="gap-2">
                <FileText className="h-4 w-4" />
                Presupuestos
              </TabsTrigger>
              <TabsTrigger value="historial" className="gap-2">
                <History className="h-4 w-4" />
                Historial
              </TabsTrigger>
            </TabsList>

            {hayLineasDivisa && (
              <div className="mt-4">
                <CotizacionOrden
                  ordenId={ordenId}
                  tipoCambio={(orden as any).tipoCambio ?? null}
                  fuente={(orden as any).tipoCambioFuente ?? null}
                  monedaExtranjera={monedaLineasDivisa}
                  puedeCambiar={
                    lineasDivisa.length > 0 &&
                    ESTADOS_RECOTIZABLES.includes(orden.estado) &&
                    !((orden.totalCobrado || 0) > 0 && (orden.totalCobrado || 0) >= Number(orden.costoFinal ?? orden.presupuesto ?? 0))
                  }
                  onCambiada={fetchOrden}
                />
              </div>
            )}

            <TabsContent value="repuestos" className="mt-4">
              <OrdenRepuestosTab
                ordenId={ordenId}
                repuestos={(orden as any).repuestos || []}
                mostrarCostos={isAdmin}
                puedeCambiarPrecio={isAdmin}
                ordenEstado={orden.estado}
                onRepuestosChanged={fetchOrden}
                montos={{
                  presupuesto: orden.presupuesto ?? null,
                  costoFinal: orden.costoFinal ?? null,
                  totalCobrado: orden.totalCobrado || 0,
                  servicios: (orden as any).servicios || [],
                }}
                cotizaciones={(orden as any).cotizaciones || []}
                tipoCambioOrden={(orden as any).tipoCambio ?? null}
                hayLineasDivisa={hayLineasDivisa}
              />
            </TabsContent>

            <TabsContent value="servicios" className="mt-4">
              {isAdmin && (
                <OrdenServiciosTab
                  ordenId={ordenId}
                  servicios={(orden as any).servicios || []}
                  costoFinal={orden.costoFinal ?? null}
                  presupuesto={orden.presupuesto ?? null}
                  estado={orden.estado}
                  totalCobrado={orden.totalCobrado || 0}
                  repuestos={(orden as any).repuestos || []}
                  cotizaciones={(orden as any).cotizaciones || []}
                  onServiciosChanged={fetchOrden}
                  tipoCambioOrden={(orden as any).tipoCambio ?? null}
                  hayLineasDivisa={hayLineasDivisa}
                  equipo={equipoResumen}
                />
              )}
            </TabsContent>

            <TabsContent value="fotos" className="mt-4">
              <FotoGallery ordenId={ordenId} />
            </TabsContent>

            <TabsContent value="checklist" className="mt-4">
              <ChecklistCard ordenId={ordenId} />
            </TabsContent>

            <TabsContent value="cotizaciones" className="mt-4">
              <Card>
                <CardContent className="p-6">
                  <CotizacionList ordenId={ordenId} clienteEmail={orden.cliente?.email} readOnly={!isAdmin && userRole !== "TECNICO"} repuestos={(orden as any).repuestos || []} mostrarCostos={isAdmin} onOrdenChanged={fetchOrden} />
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="historial" className="mt-4">
              <NotificationHistory ordenId={ordenId} />
            </TabsContent>
          </Tabs>

          {/* Garantia (no aplica para retiros ni sin cobro) */}
          {!isRetiro && !isSinCobro && (
            <div className={soloEnMovil("trabajo")}>
            <GarantiaCard ordenId={ordenId} ordenEstado={orden.estado} garantiaDiasDefault={(orden as any).organizationGarantiaDiasDefault ?? 30} garantiaExclusionesDefault={(orden as any).organizationGarantiaExclusionesDefault ?? null} isAdmin={isAdmin} />
            </div>
          )}

          {/* Notas de crédito: las ve quien ve la orden (spec, Permisos). */}
          <div className={soloEnMovil("trabajo")}>
            <NotasCreditoOrden ordenId={orden.id} />
          </div>
        </div>

        {/* Right Column - Management (hidden on mobile, shown above) */}
        <div className="hidden lg:block space-y-6">
          <OrdenEstadoCard
            estado={orden.estado}
            fechaIngreso={orden.fechaIngreso}
            fechaPrometida={orden.fechaPrometida}
            fechaCompletado={orden.fechaCompletado}
            updating={updating}
            onUpdateEstado={handleUpdateEstado}
            esRetiro={isRetiro}
            onUpdateFechaPrometida={canEditFechaPrometida ? handleSaveFechaPrometida : undefined}
            accionPrincipal={accionEstadoPrincipal}
            soloLectura={!acciones.puedeCambiarEstado}
          />

          {/* Link de Seguimiento */}
          {seguimientoUrl && (
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground mb-3">
                  <Link2 className="h-4 w-4" />
                  LINK DE SEGUIMIENTO
                </div>
                <div className="flex items-center gap-1.5 bg-muted rounded-md px-3 py-2 text-xs break-all mb-3">
                  <span className="flex-1 text-muted-foreground truncate">{seguimientoUrl}</span>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" className="flex-1" onClick={handleCopyLink}>
                    {linkCopied ? <Check className="h-4 w-4 mr-1.5 text-green-500" /> : <Copy className="h-4 w-4 mr-1.5" />}
                    {linkCopied ? "Copiado" : "Copiar"}
                  </Button>
                  {!telefonoOculto && (
                    <Button variant="outline" size="sm" className="flex-1" onClick={handleShareWhatsApp}>
                      <ExternalLink className="h-4 w-4 mr-1.5" />
                      WhatsApp
                    </Button>
                  )}
                  <Button variant="ghost" size="icon" className="shrink-0" asChild>
                    <a href={seguimientoUrl} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          <OrdenTecnicoCard
            tecnicoId={orden.tecnicoId}
            tecnicos={tecnicos}
            tecnicoActual={orden.tecnico}
            listaCargada={listaCargada}
            updating={updating}
            onAsignarTecnico={handleAsignarTecnico}
            readOnly={tecnicoSoloLectura}
            puedeTomar={puedeTomarOrden}
            onTomar={handleTomarOrden}
          />
          {(orden as any).recibidoPor && (
            <Card>
              <CardContent className="p-4">
                <div className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1">
                  Recibido por
                </div>
                <p className="text-sm font-medium">{(orden as any).recibidoPor.nombre}</p>
              </CardContent>
            </Card>
          )}

          {puedeCobrar && userRole !== "TECNICO" && (
            <PagosInformadosCard ordenId={orden.id} onResuelto={fetchOrden} />
          )}
          <OrdenCostosCard
            ordenId={orden.id}
            presupuesto={orden.presupuesto}
            trabajoARealizar={orden.trabajoARealizar ?? null}
            costoFinal={orden.costoFinal}
            sena={orden.sena || 0}
            totalCobrado={orden.totalCobrado || 0}
            descuentoCobro={orden.descuentoCobro || 0}
            aplicadoNotasCredito={orden.aplicadoNotasCredito ?? 0}
            estadoCobro={orden.estadoCobro}
            estado={orden.estado}
            origenPresupuesto={(orden as any).origenPresupuesto || null}
            onUpdateField={handleUpdateField}
            onCobrar={puedeCobrar ? () => setShowCobrarDialog(true) : undefined}
            readOnly={userRole === "TECNICO"}
            detalle={detalleCobro}
          />

          {isAdmin && <DobleCargaWarning orden={orden} />}

          {isAdmin && (
            <OrdenComisionCard
              ordenId={orden.id}
              tecnicoId={orden.tecnicoId}
              recibidoPorId={(orden as any).recibidoPor?.id}
              porcentajeComision={(orden as any).porcentajeComision}
              version={commissionCardVersion({ ...orden, repuestos: (orden as any).repuestos })}
              horasTrabajadas={(orden as any).horasTrabajadas || 0}
              onUpdateField={handleUpdateField}
            />
          )}
        </div>
      </div>


      {/* Mobile: Cobro — pagos informados, costos, comisión */}
      <div className={cn("lg:hidden space-y-3", soloEnMovil("cobro"))}>
        {puedeCobrar && userRole !== "TECNICO" && (
          <PagosInformadosCard ordenId={orden.id} onResuelto={fetchOrden} />
        )}
        <OrdenCostosCard
          ordenId={orden.id}
          presupuesto={orden.presupuesto}
          trabajoARealizar={orden.trabajoARealizar ?? null}
          costoFinal={orden.costoFinal}
          sena={orden.sena || 0}
          totalCobrado={orden.totalCobrado || 0}
          descuentoCobro={orden.descuentoCobro || 0}
          aplicadoNotasCredito={orden.aplicadoNotasCredito ?? 0}
          estadoCobro={orden.estadoCobro}
          estado={orden.estado}
          origenPresupuesto={(orden as any).origenPresupuesto || null}
          onUpdateField={handleUpdateField}
          onCobrar={puedeCobrar ? () => setShowCobrarDialog(true) : undefined}
          readOnly={userRole === "TECNICO"}
          detalle={detalleCobro}
        />
        {isAdmin && (
          <OrdenComisionCard
            ordenId={orden.id}
            tecnicoId={orden.tecnicoId}
            recibidoPorId={(orden as any).recibidoPor?.id}
            porcentajeComision={(orden as any).porcentajeComision}
            version={commissionCardVersion({ ...orden, repuestos: (orden as any).repuestos })}
            horasTrabajadas={(orden as any).horasTrabajadas || 0}
            onUpdateField={handleUpdateField}
          />
        )}
      </div>

      {/* Diálogo de Cobro */}
      {orden && orden.costoFinal && (
        <CobrarOrdenDialog
          open={showCobrarDialog}
          onOpenChange={setShowCobrarDialog}
          orden={{
            id: orden.id,
            numeroOrden: orden.numeroOrden,
            codigoOrden: orden.codigoOrden,
            costoFinal: orden.costoFinal || 0,
            totalCobrado: orden.totalCobrado || 0,
            estadoCobro: orden.estadoCobro || "PENDIENTE",
            descuentoCobro: orden.descuentoCobro || 0,
            aplicadoNotasCredito: orden.aplicadoNotasCredito ?? 0,
            clienteId: orden.cliente?.id,
            clienteNombre: orden.cliente?.nombre,
            estado: orden.estado,
          }}
          onSuccess={() => fetchOrden()}
        />
      )}

      {orden && (
        <ConfirmarReparadoDialog
          open={showReparadoDialog}
          onOpenChange={setShowReparadoDialog}
          orden={{
            id: orden.id,
            numeroOrden: orden.numeroOrden,
            codigoOrden: orden.codigoOrden,
            presupuesto: orden.presupuesto,
            costoFinal: orden.costoFinal,
            sena: orden.sena || 0,
            totalCobrado: orden.totalCobrado || 0,
            descuentoCobro: orden.descuentoCobro || 0,
            clienteNombre: orden.cliente?.nombre,
            telefono: orden.telefonoContacto || orden.cliente?.telefono,
            imei: orden.imei,
            tipoDispositivo: orden.tipoDispositivo,
            problemaReportado: orden.problemaReportado,
            logoUrl: (orden as any).organizationLogoUrl ?? null,
            organizationName: (orden as any).organizationName ?? null,
          }}
          onSuccess={() => {
            fetchOrden()
            toast.success("Orden marcada como reparada")
          }}
        />
      )}

      {orden && (
          <EditarEquipoDialog
            orden={orden}
            open={editarEquipoOpen}
            onOpenChange={setEditarEquipoOpen}
            onSaved={(patch) => setOrden((prev) => (prev ? { ...prev, ...patch } : prev))}
          />
      )}

      {orden && showNCDialog && (
        <NotaCreditoDialog
          open={showNCDialog}
          onOpenChange={setShowNCDialog}
          ordenId={orden.id}
          totalCobrado={orden.totalCobrado || 0}
          onSuccess={() => {
            fetchOrden()
            void mutate(`/api/ordenes/${orden.id}/notas-credito`)
            void mutate((k) => typeof k === "string" && k.startsWith(orderCommissionKeyPrefix(orden.id)))
          }}
        />
      )}

      {/* Diálogo de Entrega con Firma */}
      {orden && (
        <EntregaDialog
          open={showEntregaDialog}
          onClose={() => { setShowEntregaDialog(false); setSinCobroEntrega(false) }}
          onSuccess={handleEntregaSuccess}
          orden={{
            id: orden.id,
            numeroOrden: orden.numeroOrden,
            codigoOrden: orden.codigoOrden,
            dispositivo: orden.dispositivo,
            estado: orden.estado,
            cliente: {
              nombre: orden.cliente?.nombre || "Sin nombre",
              telefono: orden.cliente?.telefono || "",
            },
            estadoCobro: orden.estadoCobro,
            pendienteCobro: (orden.costoFinal || 0) - (orden.descuentoCobro || 0) - (orden.totalCobrado || 0),
            costoFinal: orden.costoFinal,
            repuestos: (orden as any).repuestos || [],
          }}
          encargadoNombre={session?.user?.name || "Usuario"}
          esRetiro={orden.estado === "SIN_REPARACION" && !sinCobroEntrega}
          sinCobro={sinCobroEntrega}
          garantiaDiasDefault={(orden as any).organizationGarantiaDiasDefault ?? 30}
          garantiaExclusionesDefault={(orden as any).organizationGarantiaExclusionesDefault ?? null}
          garantiaPresupuesto={{
            dias: (orden as any).garantiaPresupuestoDias ?? null,
            alcance: (orden as any).garantiaPresupuestoAlcance ?? null,
          }}
        />
      )}

      {/* Mobile: la acción principal siempre a mano, sobre la barra de navegación */}
      {accionPrincipal && (
        <FormActionBar alwaysSticky className="lg:hidden">
          {acciones.cobrarSecundario && (
            <Button variant="outline" className="h-11 flex-1" onClick={() => setShowCobrarDialog(true)}>
              <DollarSign className="h-4 w-4 mr-2" />
              Cobrar {formatPrice(saldoPendiente)}
            </Button>
          )}
          <Button className="h-11 flex-1" onClick={ejecutarAccionPrincipal} loading={updating && accionPrincipal.tipo !== "cobrar"}>
            {accionPrincipal.tipo === "cobrar" ? (
              <>
                <DollarSign className="h-4 w-4 mr-2" />
                Cobrar {formatPrice(saldoPendiente)}
              </>
            ) : (
              <>
                {accionPrincipal.label}
                <ArrowRight className="h-4 w-4 ml-2" />
              </>
            )}
          </Button>
        </FormActionBar>
      )}
    </div>
  )
}

// Warning si mismo item de inventario aparece en repuestos_orden Y en cotización ACEPTADA.
// Provoca doble cuento de costo en reportes. Admin debe quitar de uno de los dos lados.
function DobleCargaWarning({ orden }: { orden: any }) {
  const repuestoIds = new Set<string>(
    ((orden as any).repuestos || [])
      .map((r: any) => r.inventarioId)
      .filter((id: any): id is string => !!id)
  )
  const cotizaciones = ((orden as any).cotizaciones || []) as any[]
  const duplicados: Array<{ id: string; nombre: string }> = []
  const vistos = new Set<string>()
  for (const c of cotizaciones) {
    if (c.deleted_at || c.estado !== "ACEPTADA") continue
    const items = (c.items_cotizacion || []) as any[]
    for (const it of items) {
      const invId = it.inventario_id
      if (!invId || !repuestoIds.has(invId) || vistos.has(invId)) continue
      vistos.add(invId)
      duplicados.push({ id: invId, nombre: it.descripcion || it.inventario?.nombre || "Ítem" })
    }
  }
  if (duplicados.length === 0) return null
  return (
    <div className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-lg p-3">
      <AlertTriangle className="h-4 w-4 mt-0.5 flex-shrink-0" />
      <div>
        <div className="font-medium mb-1">Posible doble carga de repuestos</div>
        <div>
          {duplicados.length === 1 ? "El ítem " : "Los ítems "}
          <strong>{duplicados.map((d) => d.nombre).join(", ")}</strong>
          {duplicados.length === 1 ? " está" : " están"} en un presupuesto aceptado y también en la pestaña Repuestos.
          Reportes de costo lo van a contar dos veces. Eliminá de un lado.
        </div>
      </div>
    </div>
  )
}

