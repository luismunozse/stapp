"use client"

import { useState, useEffect } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import {
  Mail,
  Clock,
  CheckCircle,
  XCircle,
  Bell,
  ArrowRight,
  FileText,
  MessageSquare,
  Wrench,
  Package,
  Camera,
  History,
  DollarSign,
} from "lucide-react"
import { WhatsAppIcon } from "@/components/icons/whatsapp-icon"
import { useCurrency } from "@/contexts/currency-context"
import { ESTADO_LABELS } from "@/lib/orden-state-machine"
import { AvisoNoCargo } from "@/components/ordenes/aviso-no-cargo"

interface NotificationLog {
  id: string
  tipo: string
  canal: string
  estado: string
  estado_entrega?: string | null
  bounce_tipo?: string | null
  destinatario: string
  asunto?: string
  created_at: string
  /** Solo en un WhatsApp que STApp preparó y no pudo mandar. */
  whatsappUrl?: string | null
}

interface OrdenEvento {
  id: string
  tipo: string
  estado_anterior: string | null
  estado_nuevo: string | null
  descripcion: string | null
  metadata: Record<string, unknown> | null
  created_at: string
  users: { nombre: string } | null
}

interface TimelineEntry {
  id: string
  source: "evento" | "notificacion"
  date: string
  // evento fields
  tipo?: string
  estadoAnterior?: string | null
  estadoNuevo?: string | null
  descripcion?: string | null
  usuario?: string | null
  // notificacion fields
  canal?: string
  estadoEnvio?: string
  estadoEntrega?: string | null
  destinatario?: string
  asunto?: string
  whatsappUrl?: string | null
}

interface NotificationHistoryProps {
  ordenId: string
}

const eventoConfig: Record<string, { label: string; icon: typeof Clock; color: string }> = {
  CAMBIO_ESTADO: { label: "Cambio de estado", icon: ArrowRight, color: "text-info-text" },
  PRESUPUESTO_DEFINIDO: { label: "Presupuesto definido", icon: FileText, color: "text-purple-700 dark:text-purple-300" },
  PRESUPUESTO_APROBADO: { label: "Presupuesto aprobado", icon: CheckCircle, color: "text-success-text" },
  PRESUPUESTO_RECHAZADO: { label: "Presupuesto rechazado", icon: XCircle, color: "text-destructive-text" },
  NOTA: { label: "Diagnóstico", icon: MessageSquare, color: "text-muted-foreground" },
  REPUESTO_AGREGADO: { label: "Repuesto agregado", icon: Package, color: "text-orange-700 dark:text-orange-300" },
  FOTO_AGREGADA: { label: "Foto agregada", icon: Camera, color: "text-indigo-700 dark:text-indigo-300" },
  REPARACION: { label: "Reparación", icon: Wrench, color: "text-warning-text" },
  AVANCE: { label: "Avance", icon: Wrench, color: "text-teal-700 dark:text-teal-300" },
  TOTAL_MODIFICADO: { label: "Total modificado", icon: DollarSign, color: "text-warning-text" },
  COTIZACION_CAMBIADA: { label: "Cotización cambiada", icon: DollarSign, color: "text-warning-text" },
}

const ESTADO_ENVIO: Record<string, { label: string; icon: typeof Clock; color: string }> = {
  ENVIADO: { label: "Enviado", icon: CheckCircle, color: "text-success-text border-green-300 dark:border-green-700" },
  // Sigue siendo cierto si el taller después lo manda a mano, que no queda registrado.
  PENDIENTE: { label: "No salió solo", icon: Clock, color: "text-warning-text border-amber-300 dark:border-amber-700" },
  FALLIDO: { label: "Fallido", icon: XCircle, color: "text-destructive-text border-red-300 dark:border-red-700" },
}

export function NotificationHistory({ ordenId }: NotificationHistoryProps) {
  const { formatDateTime } = useCurrency()
  const [timeline, setTimeline] = useState<TimelineEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [incompleto, setIncompleto] = useState(false)

  useEffect(() => {
    fetchTimeline()
  }, [ordenId])

  const fetchTimeline = async () => {
    try {
      const [eventosRes, notifsRes] = await Promise.all([
        fetch(`/api/ordenes/${ordenId}/eventos`),
        fetch(`/api/notificaciones?ordenId=${ordenId}`),
      ])

      const entries: TimelineEntry[] = []

      if (eventosRes.ok) {
        const eventos: OrdenEvento[] = await eventosRes.json()
        for (const e of eventos) {
          entries.push({
            id: e.id,
            source: "evento",
            date: e.created_at,
            tipo: e.tipo,
            estadoAnterior: e.estado_anterior,
            estadoNuevo: e.estado_nuevo,
            descripcion: e.descripcion,
            usuario: e.users?.nombre || null,
          })
        }
      }

      if (notifsRes.ok) {
        const notifs: NotificationLog[] = await notifsRes.json()
        for (const n of notifs) {
          entries.push({
            id: n.id,
            source: "notificacion",
            date: n.created_at,
            whatsappUrl: n.whatsappUrl,
            canal: n.canal,
            estadoEnvio: n.estado,
            estadoEntrega: n.estado_entrega,
            destinatario: n.destinatario,
            asunto: n.asunto,
            tipo: n.tipo,
          })
        }
      }

      entries.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      setTimeline(entries)
      setIncompleto(!eventosRes.ok || !notifsRes.ok)
    } catch {
      setIncompleto(true)
    } finally {
      setLoading(false)
    }
  }

  const estadoLabel = (estado: string | null | undefined) => {
    if (!estado) return estado
    return (ESTADO_LABELS as Record<string, string>)[estado] || estado
  }

  // Solo se ofrece mandar el último WhatsApp: los anteriores hablan de un estado que ya pasó.
  const ultimoWhatsapp = timeline.find((e) => e.source === "notificacion" && e.canal === "WHATSAPP")

  if (loading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <History className="h-5 w-5" />
            Historial de la orden
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="text-sm text-muted-foreground">Cargando...</div>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <History className="h-5 w-5" />
          Historial de la orden
        </CardTitle>
      </CardHeader>
      <CardContent>
        {incompleto && (
          <div className="mb-3">
            <AvisoNoCargo que="todo el historial" onReintentar={() => void fetchTimeline()} />
          </div>
        )}
        {timeline.length === 0 && incompleto ? null : timeline.length === 0 ? (
          <div className="text-sm text-muted-foreground py-4 text-center">
            No hay actividad registrada para esta orden
          </div>
        ) : (
          <div className="relative">
            {/* Vertical line */}
            <div className="absolute left-[15px] top-2 bottom-2 w-px bg-border" />

            <div className="space-y-4">
              {timeline.map((entry) => (
                <div key={`${entry.source}-${entry.id}`} className="flex gap-3 relative">
                  {/* Dot */}
                  <div className={`relative z-10 mt-1 h-[10px] w-[10px] shrink-0 rounded-full border-2 ${
                    entry.source === "notificacion"
                      ? "border-green-500 bg-green-100 dark:bg-green-950"
                      : "border-blue-500 bg-blue-100 dark:bg-blue-950"
                  }`} style={{ marginLeft: "6px" }} />

                  {/* Content */}
                  <div className="flex-1 min-w-0 pb-1">
                    {entry.source === "evento" ? (
                      <EventoEntry entry={entry} estadoLabel={estadoLabel} formatDateTime={formatDateTime} />
                    ) : (
                      <NotificacionEntry
                        entry={entry}
                        formatDateTime={formatDateTime}
                        enlaceParaEnviar={entry === ultimoWhatsapp ? entry.whatsappUrl : null}
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function EventoEntry({
  entry,
  estadoLabel,
  formatDateTime,
}: {
  entry: TimelineEntry
  estadoLabel: (s: string | null | undefined) => string | null | undefined
  formatDateTime: (s: string) => string
}) {
  const config = eventoConfig[entry.tipo || ""] || { label: entry.tipo, icon: Clock, color: "text-muted-foreground" }
  const Icon = config.icon

  return (
    <div>
      <div className="flex items-center gap-2 flex-wrap">
        <Icon className={`h-3.5 w-3.5 ${config.color}`} />
        <span className="font-medium text-sm">{config.label}</span>
        {entry.tipo === "CAMBIO_ESTADO" && entry.estadoAnterior && entry.estadoNuevo && (
          <span className="text-sm text-muted-foreground flex items-center gap-1">
            <Badge variant="outline" className="text-xs font-normal">{estadoLabel(entry.estadoAnterior)}</Badge>
            <ArrowRight className="h-3 w-3" />
            <Badge variant="outline" className="text-xs font-normal">{estadoLabel(entry.estadoNuevo)}</Badge>
          </span>
        )}
      </div>
      {entry.descripcion && (
        <p className="text-sm text-muted-foreground mt-0.5">{entry.descripcion}</p>
      )}
      <div className="flex items-center gap-2 mt-1 text-xs text-muted-foreground">
        <Clock className="h-3 w-3" />
        <span>{formatDateTime(entry.date)}</span>
        {entry.usuario && <span>por {entry.usuario}</span>}
      </div>
    </div>
  )
}

function NotificacionEntry({
  entry,
  formatDateTime,
  enlaceParaEnviar,
}: {
  entry: TimelineEntry
  formatDateTime: (s: string) => string
  enlaceParaEnviar?: string | null
}) {
  const envio = ESTADO_ENVIO[entry.estadoEnvio ?? ""] ?? ESTADO_ENVIO.FALLIDO
  return (
    <div>
      <div className="flex items-center gap-2 flex-wrap">
        {entry.canal === "EMAIL" ? (
          <Mail className="h-3.5 w-3.5 text-info-text" />
        ) : (
          <WhatsAppIcon className="h-3.5 w-3.5 text-success-text" />
        )}
        <span className="font-medium text-sm">
          Notificación {entry.canal === "EMAIL" ? "por email" : "por WhatsApp"}
        </span>
        <Badge variant="outline" className={`text-xs ${envio.color}`}>
          <envio.icon className="h-3 w-3 mr-1" />
          {envio.label}
        </Badge>
        {entry.estadoEntrega === "ENTREGADO" && (
          <Badge variant="outline" className="text-xs font-normal text-success-text border-success-200">Entregado</Badge>
        )}
        {entry.estadoEntrega === "REBOTADO" && (
          <Badge variant="destructive" className="text-xs font-normal">Rebotó</Badge>
        )}
        {entry.estadoEntrega === "QUEJA" && (
          <Badge variant="destructive" className="text-xs font-normal">Marcado como spam</Badge>
        )}
        {entry.estadoEnvio === "ENVIADO" && !entry.estadoEntrega && (
          <Badge variant="outline" className="text-xs font-normal text-muted-foreground">Sin confirmar</Badge>
        )}
      </div>
      {entry.destinatario && (
        <p className="text-sm text-muted-foreground mt-0.5">{entry.destinatario}</p>
      )}
      {enlaceParaEnviar && (
        <a
          href={enlaceParaEnviar}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-success-text underline sm:min-h-0"
        >
          <WhatsAppIcon className="h-3.5 w-3.5" />
          Enviar por WhatsApp
        </a>
      )}
      <div className="flex items-center gap-2 mt-1 text-xs text-muted-foreground">
        <Clock className="h-3 w-3" />
        <span>{formatDateTime(entry.date)}</span>
      </div>
    </div>
  )
}
