"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { FileText, Pencil, Trash2, ExternalLink, Bell, AlertCircle } from "lucide-react"
import { format } from "date-fns"
import { es } from "date-fns/locale"
import type { EstadoTurno, TipoTurno, TurnoConRelaciones } from "@/types"
import { StatusBanner } from "@/components/ui/status-banner"
import { FieldSectionLabel } from "@/components/ui/field-section-label"
import { ESTADO_LABELS } from "@/lib/turno-colors"
import { TurnoEstadoBadge } from "@/components/agenda/turno-estado-badge"
import { useModal } from "@/contexts/modal-context"
import { useTelefonoClienteOculto } from "@/hooks/use-telefono-cliente-oculto"
import { AroCarga } from "@/components/ui/spinner"

const TIPO_LABELS: Record<TipoTurno, string> = {
  visita_diagnostico: "Visita de diagnóstico",
  reparacion_onsite: "Reparación en sitio",
  retiro: "Retiro de equipo",
  entrega: "Entrega de equipo",
  mantenimiento: "Mantenimiento",
}

const ESTADOS_EDITABLES: EstadoTurno[] = [
  "agendado", "confirmado", "en_camino", "realizado", "cancelado", "no_show",
]

interface TurnoDetailSheetProps {
  open: boolean
  onClose: () => void
  turno: TurnoConRelaciones | null
  onChanged: () => void
  onEdit: (turno: TurnoConRelaciones) => void
  /**
   * TECNICO: el servidor solo le deja cambiar estado y notas de sus turnos
   * (PATCH) y nunca borrar (DELETE). Editar y Eliminar le daban siempre 403,
   * así que no se muestran.
   */
  soloEstado?: boolean
}

export function TurnoDetailSheet({ open, onClose, turno, onChanged, onEdit, soloEstado = false }: TurnoDetailSheetProps) {
  const { confirm } = useModal()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const telefonoOculto = useTelefonoClienteOculto()
  const [error, setError] = useState<string | null>(null)

  if (!turno) return null

  const cliente = turno.cliente
  const snap = turno.clienteSnapshot
  const tieneOrden = !!turno.ordenId
  const puedeEditarEstado = !tieneOrden && turno.estado !== "orden_generada"

  const updateEstado = async (nuevo: EstadoTurno) => {
    if (busy) return
    setError(null)
    setBusy(true)
    try {
      const res = await fetch(`/api/turnos/${turno.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estado: nuevo }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error || "Error al cambiar estado")
      }
      onChanged()
    } catch (err: any) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const handleEliminar = async () => {
    if (busy) return
    const ok = await confirm({
      title: "¿Eliminar este turno?",
      description: "Esta acción no se puede deshacer.",
      confirmText: "Eliminar",
      variant: "danger",
    })
    if (!ok) return
    setError(null)
    setBusy(true)
    try {
      const res = await fetch(`/api/turnos/${turno.id}`, { method: "DELETE" })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error || "Error al eliminar")
      }
      onChanged()
      onClose()
    } catch (err: any) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const handleGenerarOrden = () => {
    router.push(`/ordenes?fromTurno=${turno.id}`)
  }

  const handleReenviarConfirmacion = async () => {
    if (busy) return
    setError(null)
    setBusy(true)
    try {
      const res = await fetch(`/api/turnos/${turno.id}/notificar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tipo: "confirmacion" }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error || "Error al enviar")
      }
    } catch (err: any) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className="sm:max-w-[560px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center justify-between pr-8">
            <DialogTitle>Detalle del turno</DialogTitle>
            <TurnoEstadoBadge estado={turno.estado} />
          </div>
          <DialogDescription>
            {TIPO_LABELS[turno.tipo]}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Fecha */}
          <div>
            <FieldSectionLabel>Fecha y hora</FieldSectionLabel>
            <p className="font-medium">
              {format(new Date(turno.inicio), "EEEE d 'de' MMMM, HH:mm", { locale: es })}
              {turno.fin && (
                <span className="text-muted-foreground">
                  {" "}— {format(new Date(turno.fin), "HH:mm")}
                </span>
              )}
            </p>
          </div>

          {/* Cliente */}
          <div>
            <FieldSectionLabel>Cliente</FieldSectionLabel>
            {cliente ? (
              <div>
                <p className="font-medium">{cliente.nombre}</p>
                <p className="text-sm text-muted-foreground">{cliente.telefono || (telefonoOculto ? "Teléfono oculto" : "")}</p>
              </div>
            ) : snap ? (
              <div>
                <p className="font-medium">{snap.nombre} <span className="text-xs text-warning-700 dark:text-warning-600">(sin registrar)</span></p>
                <p className="text-sm text-muted-foreground">{snap.telefono || (telefonoOculto ? "Teléfono oculto" : "")}</p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Sin cliente</p>
            )}
          </div>

          {/* Técnico */}
          {turno.tecnico && (
            <div>
              <FieldSectionLabel>Técnico</FieldSectionLabel>
              <p className="font-medium">{turno.tecnico.nombre}</p>
            </div>
          )}

          {/* Dirección */}
          {turno.direccion && (
            <div>
              <FieldSectionLabel>Dirección</FieldSectionLabel>
              <p className="text-sm">{turno.direccion}</p>
            </div>
          )}

          {/* Equipo */}
          {(turno.tipoDispositivo || turno.marca || turno.modelo || turno.numeroSerie) && (
            <div>
              <FieldSectionLabel>Equipo</FieldSectionLabel>
              <p className="text-sm">
                {[turno.tipoDispositivo, turno.marca, turno.modelo, turno.numeroSerie].filter(Boolean).join(" — ")}
              </p>
            </div>
          )}

          {turno.problemaReportado && (
            <div>
              <FieldSectionLabel>Problema reportado</FieldSectionLabel>
              <p className="text-sm whitespace-pre-wrap">{turno.problemaReportado}</p>
            </div>
          )}

          {turno.notas && (
            <div>
              <FieldSectionLabel>Notas internas</FieldSectionLabel>
              <p className="text-sm whitespace-pre-wrap">{turno.notas}</p>
            </div>
          )}

          {/* Orden vinculada */}
          {turno.orden && (
            <div className="border rounded-lg p-3 bg-muted/30">
              <FieldSectionLabel className="mb-1">Orden generada</FieldSectionLabel>
              <Link
                href={`/ordenes/${turno.orden.id}`}
                className="font-medium text-primary hover:underline flex items-center gap-1"
              >
                {turno.orden.codigoOrden || `#${turno.orden.numeroOrden}`}
                <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
          )}

          {/* Cambio de estado */}
          {puedeEditarEstado && (
            <div>
              <FieldSectionLabel className="mb-1">Cambiar estado</FieldSectionLabel>
              <Select
                value={turno.estado}
                onValueChange={(v) => updateEstado(v as EstadoTurno)}
                disabled={busy}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ESTADOS_EDITABLES.map((e) => (
                    <SelectItem key={e} value={e}>{ESTADO_LABELS[e]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {error && (
            <StatusBanner tone="danger" icon={AlertCircle}>{error}</StatusBanner>
          )}

          {/* Acciones */}
          <div className="flex flex-wrap gap-2 pt-2 border-t">
            {!tieneOrden && turno.estado !== "cancelado" && (
              <Button onClick={handleGenerarOrden} disabled={busy}>
                <FileText className="mr-2 h-4 w-4" />
                Generar orden
              </Button>
            )}
            {!tieneOrden && !soloEstado && (
              <Button variant="outline" onClick={() => onEdit(turno)} disabled={busy}>
                <Pencil className="mr-2 h-4 w-4" />
                Editar
              </Button>
            )}
            {/* El aviso lo manda el servidor: con el teléfono oculto el botón sigue sirviendo. */}
            {(turno.cliente?.telefono || turno.clienteSnapshot?.telefono || telefonoOculto) && (
              <Button variant="outline" onClick={handleReenviarConfirmacion} disabled={busy}>
                <Bell className="mr-2 h-4 w-4" />
                Reenviar aviso
              </Button>
            )}
            {!tieneOrden && !soloEstado && (
              <Button
                variant="ghost"
                className="text-destructive-text hover:text-destructive-text/80"
                onClick={handleEliminar}
                disabled={busy}
              >
                {busy ? <AroCarga className="mr-2 h-4 w-4" /> : <Trash2 className="mr-2 h-4 w-4" />}
                Eliminar
              </Button>
            )}
            <Button variant="ghost" onClick={onClose} disabled={busy} className="ml-auto">
              Cerrar
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
