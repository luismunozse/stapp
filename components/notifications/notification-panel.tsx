"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { CheckCheck, Bell, X, ChevronDown, ChevronUp } from "lucide-react"
import { cn } from "@/lib/utils"
import { confirmarSalida } from "@/lib/cambios-sin-guardar"
import type { UserNotification } from "@/types/database"
import {
  ClipboardList,
  Receipt,
  Shield,
  Clock,
  Package,
  AlertTriangle,
  Megaphone,
  DollarSign,
  CalendarClock,
  MessageCircleOff,
  Wallet,
} from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"

function getNotificationIcon(type: string) {
  switch (type) {
    case "CAMBIO_ESTADO":
      return <ClipboardList className="h-4 w-4 text-blue-500" />
    case "PRESUPUESTO_DEFINIDO":
    case "PRESUPUESTO_APROBADO":
      return <Receipt className="h-4 w-4 text-success-text" />
    case "GARANTIA_CREADA":
      return <Shield className="h-4 w-4 text-purple-500" />
    case "RECORDATORIO_RETIRO":
      return <Clock className="h-4 w-4 text-orange-500" />
    case "ORDEN_ASIGNADA":
      return <ClipboardList className="h-4 w-4 text-cyan-500" />
    case "PRESUPUESTO_RECHAZADO":
      return <Receipt className="h-4 w-4 text-destructive-text" />
    case "INVENTARIO_BAJO":
      return <Package className="h-4 w-4 text-destructive-text" />
    case "NUEVO_RECLAMO":
      return <AlertTriangle className="h-4 w-4 text-yellow-500" />
    case "BROADCAST":
      return <Megaphone className="h-4 w-4 text-primary" />
    case "ALERTA_DIARIA":
    case "FECHA_VENCIDA":
      return <CalendarClock className="h-4 w-4 text-destructive-text" />
    case "PAGO_INFORMADO":
      return <Wallet className="h-4 w-4 text-success-text" />
    case "DEUDA_PENDIENTE":
      return <DollarSign className="h-4 w-4 text-orange-500" />
    case "WHATSAPP_DESCONECTADO":
      return <MessageCircleOff className="h-4 w-4 text-destructive-text" />
    default:
      return <Bell className="h-4 w-4 text-muted-foreground" />
  }
}

function timeAgo(dateStr: string, timezone: string): string {
  const now = Date.now()
  const date = new Date(dateStr).getTime()
  const diff = Math.floor((now - date) / 1000)

  if (diff < 60) return "ahora"
  if (diff < 3600) return `hace ${Math.floor(diff / 60)}m`
  if (diff < 86400) return `hace ${Math.floor(diff / 3600)}h`
  if (diff < 604800) return `hace ${Math.floor(diff / 86400)}d`
  return new Date(dateStr).toLocaleDateString("es-AR", {
    day: "numeric",
    month: "short",
    timeZone: timezone,
  })
}

function NotificationItem({
  notification,
  onRead,
  onDismiss,
  timezone,
}: {
  notification: UserNotification
  onRead: (id: string, actionUrl?: string | null) => void
  onDismiss: (id: string) => void
  timezone: string
}) {
  const isUnread = !notification.read_at
  const [expanded, setExpanded] = useState(false)

  // Detectar si el texto es largo y necesita expansión
  const bodyIsLong = (notification.body?.length || 0) > 120
  const titleIsLong = (notification.title?.length || 0) > 80

  return (
    <div
      className={cn(
        "group relative w-full flex items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-accent/50",
        isUnread && "bg-accent/30"
      )}
    >
      <div className="mt-0.5 shrink-0">
        {getNotificationIcon(notification.type)}
      </div>
      <div className="flex-1 min-w-0">
        <button
          type="button"
          onClick={() => onRead(notification.id, notification.action_url)}
          className={cn("block w-full text-left", notification.action_url && "cursor-pointer")}
        >
          <div className="flex items-start justify-between gap-2">
            <p className={cn(
              "text-sm",
              !expanded && "line-clamp-2",
              isUnread ? "font-semibold" : "font-medium text-muted-foreground"
            )}>
              {notification.title}
            </p>
            {isUnread && (
              <span className="mt-1.5 h-2 w-2 rounded-full bg-primary shrink-0" />
            )}
          </div>
          <p className={cn(
            "text-xs text-muted-foreground mt-0.5",
            !expanded && "line-clamp-3"
          )}>
            {notification.body}
          </p>
        </button>
          <div className="flex items-center gap-2 mt-1">
            <p className="text-xs text-muted-foreground/70">
              {timeAgo(notification.created_at, timezone)}
            </p>
            {(bodyIsLong || titleIsLong) && (
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
                className="text-xs text-primary hover:underline flex items-center gap-0.5"
              >
                {expanded ? (
                  <>
                    Ver menos <ChevronUp className="h-3 w-3" />
                  </>
                ) : (
                  <>
                    Ver más <ChevronDown className="h-3 w-3" />
                  </>
                )}
              </button>
            )}
          </div>
      </div>
      {/* Sin mouse no hay hover: en el celular está siempre a la vista. */}
      <button
        type="button"
        onClick={() => onDismiss(notification.id)}
        className="-mr-2 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 [@media(pointer:coarse)]:w-11"
        aria-label={`Descartar: ${notification.title}`}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

interface NotificationPanelProps {
  notifications: UserNotification[]
  unreadCount: number
  isLoading: boolean
  error?: unknown
  conDatos?: boolean
  refresh?: () => void
  markAsRead: (id: string) => void
  markAllAsRead: () => void
  dismiss: (id: string) => void
  onNavigate?: () => void
}

export function NotificationPanel({
  notifications,
  unreadCount,
  isLoading,
  error,
  conDatos = false,
  refresh,
  markAsRead,
  markAllAsRead,
  dismiss,
  onNavigate,
}: NotificationPanelProps) {
  const router = useRouter()
  const { timezone } = useCurrency()

  const handleRead = (id: string, actionUrl?: string | null) => {
    markAsRead(id)
    if (actionUrl) {
      onNavigate?.()
      // Pequeño delay para que el popover se cierre antes de navegar
      setTimeout(async () => {
        if (await confirmarSalida()) router.push(actionUrl)
      }, 50)
    }
  }

  return (
    <div className="flex flex-col max-h-[70vh]">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold text-sm">Notificaciones</h3>
          {unreadCount > 0 && (
            <span className="text-xs bg-primary/10 text-primary px-1.5 py-0.5 rounded-full font-medium">
              {unreadCount}
            </span>
          )}
        </div>
        {unreadCount > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs text-muted-foreground hover:text-foreground"
            onClick={markAllAsRead}
          >
            <CheckCheck className="h-3.5 w-3.5 mr-1" />
            Marcar todas
          </Button>
        )}
      </div>

      {/* List */}
      <div className="overflow-y-auto flex-1">
        {!!error && conDatos && (
          <div className="p-2">
            <ErrorDeCarga que="los avisos" error={error} conDatos onReintentar={() => refresh?.()} />
          </div>
        )}
        {isLoading ? (
          <div className="flex items-center justify-center py-8">
            <AroCarga className="h-5 w-5 text-muted-foreground" />
          </div>
        ) : error && !conDatos ? (
          <ErrorDeCarga que="los avisos" error={error} onReintentar={() => refresh?.()} />
        ) : notifications.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
            <Bell className="h-8 w-8 mb-2 opacity-50" />
            <p className="text-sm">Sin notificaciones</p>
          </div>
        ) : (
          <div className="divide-y">
            {notifications.map((n) => (
              <NotificationItem
                key={n.id}
                notification={n}
                onRead={handleRead}
                onDismiss={dismiss}
                timezone={timezone}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
