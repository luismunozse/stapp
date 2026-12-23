"use client"

import { useState } from "react"
import useSWR from "swr"
import { puedeEditar, puedeRevisar } from "@/lib/cotizacion-puede-revisar"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { estadoConfig } from "./estado-config"
import { StatusPill } from "@/components/ui/status-pill"
import {
  FileText,
  Plus,
  Send,
  Edit,
  Trash2,
  XCircle,
  Mail,
  PenTool,
  Download,
  Share2,
  Link2,
  Copy,
  History,
  AlertTriangle,
} from "lucide-react"

import { WhatsAppIcon } from "@/components/icons/whatsapp-icon"
import { precioVentaRepuesto } from "@/lib/db-utils"
import { useCurrency } from "@/contexts/currency-context"
import { generateWhatsAppUrl } from "@/lib/notifications/whatsapp-templates"
import { useHasFeature } from "@/hooks/use-subscription"
import { CotizacionForm } from "./cotizacion-form"
import { CotizacionApprovalDialog } from "./cotizacion-approval-dialog"
import { CambiarCotizacionPresupuesto, CotizacionPresupuesto } from "./cotizacion-presupuesto"
import { useMoneda } from "@/hooks/use-moneda"
import type { MonedaExtranjera } from "@/lib/currency/convert"
import { SignatureDisplay } from "@/components/firma/signature-display"
import { useModal } from "@/contexts/modal-context"
import { EmptyState } from "@/components/ui/empty-state"
import { ListaAnimada } from "@/components/ui/lista-animada"

interface Cotizacion {
  id: string
  numeroCotizacion: string
  estado: string
  fechaVencimiento: string | null
  notas: string | null
  terminos?: string | null
  descuentoGlobalTipo?: string | null
  descuentoGlobalValor?: number | null
  ivaPorcentaje?: number | null
  sectorId?: string | null
  subtotal: number
  iva: number
  total: number
  createdAt: string
  publicToken: string | null
  firmaAprobacion: string | null
  firmaMime: string | null
  fechaAprobacion: string | null
  clienteNombre?: string | null
  clienteTelefono?: string | null
  /** No nulo: esta fila fue reemplazada por la revision con este id. */
  reemplazadaPor?: string | null
  ventaId?: string | null
  convertidaAOrdenId?: string | null
  origen?: string | null
  /** No nulo: esta fila es una revision de la cotizacion con este id. */
  revisionDe?: string | null
  items: {
    id: string
    descripcion: string
    cantidad: number
    precioUnitario: number
    subtotal: number
    servicioId?: string | null
    clase?: "SERVICIO" | "REPUESTO" | null
    monedaOrigen?: MonedaExtranjera | null
    precioOrigen?: number | null
    tipoCambio?: number | null
  }[]
}

interface RepuestoOrden {
  id: string
  inventarioId?: string | null
  inventario?: { id: string; nombre: string; stock: number } | null
  nombre?: string
  cantidad: number
  /** COSTO unitario: lo que pagó el taller. El servidor lo devuelve en NULL a
   *  los roles sin acceso a inventario. */
  precioUnitario: number | null
  /** Precio de VENTA unitario: lo que se le cobra al cliente.
   *  NULL en repuestos cargados antes de la migración 286. */
  precioVentaUnitario?: number | null
  /** Línea en divisa de la orden (443): moneda y precio de venta de origen. */
  monedaOrigen?: MonedaExtranjera | null
  precioOrigen?: number | null
}

interface CotizacionListProps {
  ordenId: string
  clienteEmail?: string | null
  readOnly?: boolean
  repuestos?: RepuestoOrden[]
  /** Cost/margin data is ADMIN-only. Defaults to hidden (fail-closed). */
  mostrarCostos?: boolean
  /** Notifica al padre cuando una acción de esta lista puede haber cambiado
   *  el estado de la orden vinculada (compartir, enviar, aprobar, rechazar
   *  o eliminar una cotización), para que refresque su propio `orden`. */
  onOrdenChanged?: () => void
}

const fetcher = async (url: string) => {
  const res = await fetch(url)
  if (!res.ok) throw new Error("No se pudieron cargar los presupuestos")
  return res.json()
}

export function CotizacionList({ ordenId, clienteEmail, readOnly = false, repuestos = [], mostrarCostos, onOrdenChanged }: CotizacionListProps) {
  const { formatPrice, formatDate, pais } = useCurrency()
  const [showForm, setShowForm] = useState(false)
  const [prefillFromRepuestos, setPrefillFromRepuestos] = useState(false)
  const [editingCotizacion, setEditingCotizacion] = useState<Cotizacion | null>(null)
  const [sendingId, setSendingId] = useState<string | null>(null)
  const [approvingCotizacion, setApprovingCotizacion] = useState<Cotizacion | null>(null)
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null)
  const [recotizandoId, setRecotizandoId] = useState<string | null>(null)
  const { config: configMoneda } = useMoneda()
  const [revisingId, setRevisingId] = useState<string | null>(null)
  const { alert, confirm, showError, showSuccess, showWarning } = useModal()
  const { hasFeature: hasCotizaciones, loading: cotizacionesLoading } = useHasFeature("cotizaciones_online")
  const canCrear = cotizacionesLoading || hasCotizaciones

  // Un item de cotización es lo que se le COBRA al cliente, así que el prefill
  // sale del precio de venta y no de `precioUnitario`, que es el costo de
  // compra congelado (y que el servidor devuelve en NULL a los roles sin
  // acceso a inventario -- justamente el TECNICO que usa este botón).
  //
  // Una fila anterior a la migración 286 leída por un rol gateado no tiene
  // ningún precio utilizable: queda afuera del prefill y se avisa. Prefilear
  // esa fila en cero dejaba el formulario imposible de guardar, porque el
  // submit descarta los items con precio <= 0.
  const itemsPrefill = repuestos
    .map((r) => ({ repuesto: r, precioVenta: precioVentaRepuesto(r) }))
    .filter((x): x is { repuesto: RepuestoOrden; precioVenta: number } => x.precioVenta !== null)
    .map(({ repuesto, precioVenta }) => ({
      descripcion: repuesto.inventario?.nombre || repuesto.nombre || "",
      cantidad: repuesto.cantidad,
      precioUnitario: precioVenta,
      unidad: "Unidad",
      descuentoTipo: "porcentaje",
      descuentoValor: 0,
      // Sin vínculo al inventario: el repuesto ya está reservado por la orden y
      // aceptar el presupuesto lo reservaría otra vez. El costo tampoco se copia:
      // ya está en el repuesto y los reportes lo sumarían dos veces.
      inventarioId: null,
      clase: "REPUESTO" as const,
      repuestoOrdenId: repuesto.id,
      // Repuesto en divisa: va con su precio de origen y se convierte con la cotización del
      // presupuesto. Con la función apagada, igual que siempre.
      ...(configMoneda?.habilitada && repuesto.monedaOrigen === configMoneda.monedaExtranjera && repuesto.precioOrigen
        ? { moneda: repuesto.monedaOrigen, precioOrigen: Number(repuesto.precioOrigen) }
        : {}),
    }))
  const repuestosSinPrecio = repuestos.length - itemsPrefill.length

  const { data: cotizaciones = [], error: errorCarga, isLoading: loading, mutate } = useSWR<Cotizacion[]>(
    `/api/cotizaciones?ordenId=${ordenId}`,
    fetcher,
    { revalidateOnFocus: false, dedupingInterval: 5000 }
  )

  const handleSend = async (cotizacionId: string) => {
    if (!clienteEmail) {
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

    setSendingId(cotizacionId)
    try {
      const res = await fetch(`/api/cotizaciones/${cotizacionId}/enviar`, {
        method: "POST",
      })

      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "No se pudo enviar el presupuesto")
        return
      }

      await showSuccess("Presupuesto enviado")
      mutate()
      // El servidor puede transicionar la orden vinculada a PRESUPUESTADO.
      onOrdenChanged?.()
    } catch (error) {
      console.error("Error:", error)
      await showError("No se pudo enviar el presupuesto")
    } finally {
      setSendingId(null)
    }
  }

  const handleDelete = async (cotizacionId: string) => {
    const confirmed = await confirm({
      title: "Eliminar presupuesto",
      description: "¿Eliminar este presupuesto? Esta acción no se puede deshacer.",
      confirmText: "Eliminar",
      cancelText: "Cancelar",
      variant: "danger",
    })

    if (!confirmed) return

    try {
      const res = await fetch(`/api/cotizaciones/${cotizacionId}`, {
        method: "DELETE",
      })

      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "No se pudo eliminar el presupuesto")
        return
      }

      const { aviso } = await res.json().catch(() => ({}))
      mutate()
      // Eliminar la cotización puede revertir el estado de la orden vinculada.
      onOrdenChanged?.()
      if (aviso) await showWarning(aviso)
    } catch (error) {
      console.error("Error:", error)
      await showError("No se pudo eliminar el presupuesto")
    }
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
      // El PUT puede transicionar la orden vinculada (p.ej. al aceptar/rechazar).
      onOrdenChanged?.()
      if (aviso) await showWarning(aviso)
    } catch (error) {
      console.error("Error:", error)
    }
  }

  const handleShare = async (cotizacion: Cotizacion) => {
    if (!cotizacion.publicToken) return
    const baseUrl = window.location.origin
    const url = `${baseUrl}/cotizacion/${cotizacion.publicToken}`
    const wasBorador = cotizacion.estado === "BORRADOR"

    // Si está en BORRADOR, cambiar a ENVIADA para que sea visible en seguimiento
    if (wasBorador) {
      try {
        const res = await fetch(`/api/cotizaciones/${cotizacion.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ estado: "ENVIADA" }),
        })
        if (res.ok) {
          mutate() // Refresh list
          // El servidor transiciona la orden vinculada a PRESUPUESTADO.
          onOrdenChanged?.()
        }
      } catch {
        // Continue with share even if state change fails
      }
    }

    try {
      await navigator.clipboard.writeText(url)
      await showSuccess(wasBorador
        ? "Presupuesto enviado. Link copiado al portapapeles."
        : "Link copiado al portapapeles")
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
      `Podés verla acá: ${url}`

    if (cotizacion.estado === "BORRADOR") {
      try {
        const res = await fetch(`/api/cotizaciones/${cotizacion.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ estado: "ENVIADA" }),
        })
        if (res.ok) {
          mutate()
          // El servidor transiciona la orden vinculada a PRESUPUESTADO.
          onOrdenChanged?.()
        }
      } catch {
        // continuar igual
      }
    }

    const telefono = (cotizacion.clienteTelefono || "").replace(/\D/g, "")
    let waUrl: string
    if (telefono) {
      waUrl = generateWhatsAppUrl(telefono, mensaje, pais)
    } else {
      waUrl = `https://wa.me/?text=${encodeURIComponent(mensaje)}`
    }
    window.open(waUrl, "_blank", "noopener,noreferrer")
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
    } catch (error) {
      console.error("Error opening PDF:", error)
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

  // Revisar crea una cotizacion nueva (POST /api/cotizaciones/[id]/revisar):
  // la aceptada original queda intacta, con su firma y su stock reservado, y
  // el cliente tiene que firmar la revision de nuevo porque cambia lo que se
  // le esta cobrando. Por eso el aviso va antes de crearla, no despues.
  const handleRevisar = async (cotizacion: Cotizacion) => {
    const confirmed = await confirm({
      title: "Revisar presupuesto",
      description:
        "Se va a crear una nueva versión de este presupuesto con los mismos ítems. " +
        "La versión aceptada queda como está, con la firma del cliente; la nueva " +
        "versión va a necesitar que el cliente la firme de nuevo antes de valer.",
      confirmText: "Revisar",
      cancelText: "Cancelar",
      variant: "info",
    })

    if (!confirmed) return

    setRevisingId(cotizacion.id)
    try {
      const res = await fetch(`/api/cotizaciones/${cotizacion.id}/revisar`, {
        method: "POST",
      })

      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "Error al crear la revisión")
        return
      }

      const { id: revisionId } = await res.json()
      const actualizadas = await mutate()
      const revision = actualizadas?.find((c) => c.id === revisionId)
      if (revision) {
        setEditingCotizacion(revision)
      }
    } catch (error) {
      console.error("Error:", error)
      await showError("Error al crear la revisión")
    } finally {
      setRevisingId(null)
    }
  }

  if (loading) {
    return (
      <div className="space-y-3">
        {[...Array(3)].map((_, i) => (
          <div key={i} className="rounded-lg border bg-card p-4 space-y-2">
            <div className="flex justify-between">
              <div className="h-4 bg-muted animate-pulse rounded w-1/4" />
              <div className="h-4 bg-muted animate-pulse rounded w-16" />
            </div>
            <div className="h-3 bg-muted animate-pulse rounded w-2/3" />
            <div className="h-3 bg-muted animate-pulse rounded w-1/3" />
          </div>
        ))}
      </div>
    )
  }

  // La orden sigue avanzando mientras una revision espera firma (ver diseño
  // en docs/superpowers/specs/2026-08-25-revision-cotizacion-aceptada-design.md):
  // no cambia de estado ni pierde reservas, pero necesita un aviso visible de
  // que hay una version sin firmar.
  const revisionPendiente = cotizaciones.some(
    (c) => c.reemplazadaPor && cotizaciones.find((r) => r.id === c.reemplazadaPor)?.estado === "ENVIADA"
  )

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold flex items-center gap-2">
          <FileText className="h-4 w-4" />
          Presupuestos ({cotizaciones.length})
        </h3>
        {!readOnly && !showForm && !editingCotizacion && canCrear && (
          <div className="flex gap-2">
            {itemsPrefill.length > 0 && (
              <Button size="sm" variant="outline" onClick={() => { setPrefillFromRepuestos(true); setShowForm(true) }}>
                <Plus className="mr-1.5 h-4 w-4 sm:mr-2" />
                {/* Phones: short label so the header stays one row */}
                <span className="sm:hidden">Repuestos</span>
                <span className="hidden sm:inline">Desde repuestos</span>
              </Button>
            )}
            <Button size="sm" onClick={() => { setPrefillFromRepuestos(false); setShowForm(true) }}>
              <Plus className="mr-1.5 h-4 w-4 sm:mr-2" />
              <span className="sm:hidden">Nuevo</span>
              <span className="hidden sm:inline">Nuevo presupuesto</span>
            </Button>
          </div>
        )}
      </div>

      {revisionPendiente && (
        <Card className="border-warning/30 bg-warning-50 dark:bg-warning/15">
          <CardContent className="flex items-center gap-3 py-4 max-sm:p-3">
            <AlertTriangle className="h-5 w-5 text-warning-600 flex-shrink-0" />
            <p className="text-sm text-warning-700">
              Hay una revisión pendiente de firma del cliente. La orden sigue su curso con lo ya
              aceptado hasta que la nueva versión se firme.
            </p>
          </CardContent>
        </Card>
      )}

      {!readOnly && !showForm && !editingCotizacion && canCrear && repuestosSinPrecio > 0 && (
        <p className="text-xs text-muted-foreground">
          {repuestosSinPrecio === 1
            ? "Hay 1 repuesto sin precio de venta cargado: no se incluye al crear el presupuesto desde repuestos. Agregalo como item manual."
            : `Hay ${repuestosSinPrecio} repuestos sin precio de venta cargado: no se incluyen al crear el presupuesto desde repuestos. Agregalos como items manuales.`}
        </p>
      )}

      {showForm && (
        <CotizacionForm
          ordenId={ordenId}
          mostrarCostos={mostrarCostos}
          onClose={() => { setShowForm(false); setPrefillFromRepuestos(false) }}
          onSuccess={() => {
            setShowForm(false)
            setPrefillFromRepuestos(false)
            mutate()
            // El total del presupuesto mueve el monto de la orden.
            onOrdenChanged?.()
          }}
          {...(prefillFromRepuestos && itemsPrefill.length > 0 ? {
            initialData: { id: "", items: itemsPrefill },
          } : {})}
        />
      )}

      {editingCotizacion && (
        <CotizacionForm
          // Sin key, pasar de editar uno a editar otro deja los ítems del primero.
          key={`edit-${editingCotizacion.id}`}
          ordenId={ordenId}
          mostrarCostos={mostrarCostos}
          initialData={{
            id: editingCotizacion.id,
            items: editingCotizacion.items,
            notas: editingCotizacion.notas,
            fechaVencimiento: editingCotizacion.fechaVencimiento,
            // El formulario manda siempre IVA y descuento: sin esto los guarda en 0.
            terminos: editingCotizacion.terminos ?? undefined,
            descuentoGlobalTipo: editingCotizacion.descuentoGlobalTipo ?? undefined,
            descuentoGlobalValor: editingCotizacion.descuentoGlobalValor ?? undefined,
            ivaPorcentaje: editingCotizacion.ivaPorcentaje ?? undefined,
            sectorId: editingCotizacion.sectorId ?? undefined,
          }}
          aceptada={editingCotizacion.estado === "ACEPTADA"}
          onClose={() => setEditingCotizacion(null)}
          onSuccess={() => {
            setEditingCotizacion(null)
            mutate()
            // El total del presupuesto mueve el monto de la orden.
            onOrdenChanged?.()
          }}
        />
      )}

      {errorCarga && cotizaciones.length === 0 ? (
        <EmptyState
          icon={AlertTriangle}
          title="No se pudieron cargar los presupuestos"
          variant="error"
          action={{ label: "Reintentar", onClick: () => void mutate() }}
        />
      ) : cotizaciones.length === 0 && !showForm ? (
        <EmptyState
          icon={FileText}
          title="No hay presupuestos para esta orden"
          variant="search"
        />
      ) : (
        <ListaAnimada ids={cotizaciones.map((x) => x.id)} className="space-y-2 sm:space-y-3">
          {cotizaciones.map((cotizacion) => {
            const config = estadoConfig[cotizacion.estado] || estadoConfig.BORRADOR
            // Espeja la regla del servidor (app/api/cotizaciones/[id]/route.ts):
            // los items se pueden cambiar salvo con la cotizacion ACEPTADA o
            // RECHAZADA. En ACEPTADA hay firma del cliente y stock reservado
            // contra esos items, asi que editarla no es un permiso de UI.
            // Al guardar, el PUT recalcula presupuesto y costo_final de la
            // orden vinculada, asi que una ENVIADA editada no la deja stale.
            const canEdit = puedeEditar(cotizacion)
            // Una aceptada no se edita: se revisa. La revision es una cotizacion nueva y
            // la firmada queda congelada — ver el diseño en docs/superpowers/specs/
            // 2026-08-25-revision-cotizacion-aceptada-design.md
            const canRevisar = puedeRevisar(cotizacion)
            const canSend = ["BORRADOR", "ENVIADA"].includes(cotizacion.estado)
            const canDelete = cotizacion.estado !== "ACEPTADA"
            const isSuperseded = !!cotizacion.reemplazadaPor

            // Una fila reemplazada ya no es la version vigente: se muestra
            // colapsada, sin acciones, solo como registro de lo que se firmo.
            if (isSuperseded) {
              return (
                <Card key={cotizacion.id} className="opacity-75">
                  <CardHeader className="py-3 max-sm:px-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <CardTitle className="text-base text-muted-foreground">
                          {cotizacion.numeroCotizacion}
                        </CardTitle>
                        <Badge variant="outline">
                          <History className="mr-1 h-3 w-3" />
                          Versión anterior
                        </Badge>
                      </div>
                      <div className="text-lg font-bold text-muted-foreground">
                        {formatPrice(cotizacion.total)}
                      </div>
                    </div>
                  </CardHeader>
                  {cotizacion.firmaAprobacion && cotizacion.firmaMime && (
                    <CardContent className="py-3 max-sm:px-3">
                      <SignatureDisplay
                        signature={cotizacion.firmaAprobacion}
                        mime={cotizacion.firmaMime}
                        label="Firma de aprobación"
                        date={cotizacion.fechaAprobacion}
                      />
                    </CardContent>
                  )}
                </Card>
              )
            }

            return (
              <Card key={cotizacion.id}>
                <CardHeader className="py-3 max-sm:px-3 max-sm:pb-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                      <CardTitle className="text-base">
                        {cotizacion.numeroCotizacion}
                      </CardTitle>
                      <StatusPill tone={config.tone} icon={config.icon}>
                        {config.label}
                      </StatusPill>
                    </div>
                    <div className="shrink-0 text-base font-bold sm:text-lg">
                      {formatPrice(cotizacion.total)}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="py-3 space-y-2 max-sm:px-3 max-sm:pt-0 sm:space-y-3">
                  <div className="flex flex-row flex-wrap gap-x-3 text-xs text-muted-foreground sm:flex-nowrap sm:gap-4 sm:text-sm">
                    <span>Creado: {formatDate(cotizacion.createdAt)}</span>
                    {cotizacion.fechaVencimiento && (
                      <span>
                        Válido hasta: {formatDate(cotizacion.fechaVencimiento)}
                      </span>
                    )}
                  </div>

                  {/* Items preview */}
                  <div className="text-xs sm:text-sm">
                    <div className="font-medium mb-1 max-sm:hidden">Items:</div>
                    <ul className="list-disc list-inside text-muted-foreground">
                      {cotizacion.items.slice(0, 3).map((item) => (
                        <li key={item.descripcion}>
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
                    editable={!readOnly && canEdit && canCrear}
                    onCambiar={() => setRecotizandoId(cotizacion.id)}
                  />

                  {/* Firma de aprobacion */}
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
                  {/* Mobile/app: one swipeable row of actions instead of 3-4 wrapped rows */}
                  <div className="-mx-3 flex gap-2 overflow-x-auto border-t px-3 pt-2 [&::-webkit-scrollbar]:hidden [&>*]:shrink-0 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
                    {canSend && canCrear && (
                      !clienteEmail ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled
                          className="opacity-60"
                        >
                          <Mail className="mr-2 h-3 w-3" />
                          Sin email del cliente
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleSend(cotizacion.id)}
                          disabled={sendingId === cotizacion.id}
                        >
                          <Send className="mr-2 h-3 w-3" />
                          {sendingId === cotizacion.id ? "Enviando..." : "Enviar"}
                        </Button>
                      )
                    )}
                    {!readOnly && canEdit && canCrear && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setEditingCotizacion(cotizacion)}
                      >
                        <Edit className="mr-2 h-3 w-3" />
                        Editar
                      </Button>
                    )}
                    {!readOnly && canRevisar && canCrear && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleRevisar(cotizacion)}
                        disabled={revisingId === cotizacion.id}
                        title="Crea una versión nueva que el cliente tiene que volver a firmar"
                      >
                        <History className="mr-2 h-3 w-3" />
                        {revisingId === cotizacion.id ? "Creando revisión..." : "Revisar"}
                      </Button>
                    )}
                    {!readOnly && cotizacion.estado === "ENVIADA" && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-success-600 hover:text-success-700"
                          onClick={() => setApprovingCotizacion(cotizacion)}
                        >
                          <PenTool className="mr-2 h-3 w-3" />
                          Aprobar con firma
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
                    {!readOnly && canCrear && (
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
                    {!readOnly && canDelete && (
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
                      title="Ver PDF"
                    >
                      <Download className="mr-2 h-3 w-3" />
                      PDF
                    </Button>
                    {cotizacion.publicToken && (canCrear || cotizacion.estado !== "BORRADOR") && (
                      <Button
                        size="sm"
                        variant={cotizacion.estado === "BORRADOR" ? "default" : "ghost"}
                        onClick={() => handleShare(cotizacion)}
                        title={cotizacion.estado === "BORRADOR" ? "Enviar y copiar link" : "Copiar link público"}
                      >
                        {cotizacion.estado === "BORRADOR" ? (
                          <><Send className="mr-2 h-3 w-3" />Enviar y compartir</>
                        ) : (
                          <><Link2 className="mr-2 h-3 w-3" />Compartir</>
                        )}
                      </Button>
                    )}
                    {cotizacion.publicToken && (canCrear || cotizacion.estado !== "BORRADOR") && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-success-600 hover:text-success-700"
                        onClick={() => handleShareWhatsApp(cotizacion)}
                        title={cotizacion.clienteTelefono ? "Compartir por WhatsApp al cliente" : "Compartir por WhatsApp"}
                      >
                        <WhatsAppIcon className="mr-2 h-3 w-3" />
                        WhatsApp
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })}

          {cotizaciones.length > 1 && (
            <div className="flex items-center justify-between border-t pt-3 px-1 mt-1">
              <span className="text-sm font-medium text-muted-foreground">
                Total ({cotizaciones.length} presupuestos)
              </span>
              <span className="text-lg font-bold">
                {formatPrice(cotizaciones.reduce((sum, c) => sum + c.total, 0))}
              </span>
            </div>
          )}
        </ListaAnimada>
      )}

      {recotizandoId && (
        <CambiarCotizacionPresupuesto
          presupuestoId={recotizandoId}
          onClose={() => setRecotizandoId(null)}
          onCambiada={async () => {
            setRecotizandoId(null)
            await mutate()
            // El total del presupuesto mueve el monto de la orden.
            onOrdenChanged?.()
          }}
        />
      )}

      {/* Approval Dialog */}
      {approvingCotizacion && (
        <CotizacionApprovalDialog
          open={!!approvingCotizacion}
          onClose={() => setApprovingCotizacion(null)}
          onSuccess={() => { mutate(); onOrdenChanged?.() }}
          cotizacion={approvingCotizacion}
        />
      )}
    </div>
  )
}
