"use client"

import { useState } from "react"
import Link from "next/link"
import { CAUSA_RECLAMO_INFO } from "@/lib/garantias/cobertura"
import { RESOLUCION_INFO } from "@/lib/garantias/resolucion"
import { CheckCircle, Clock, MessageSquareWarning, Truck, Wrench, XCircle, type LucideIcon } from "lucide-react"
import { Badge, type BadgeProps } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ETIQUETA_FASE_RECLAMO, type FaseReclamo } from "@/lib/garantias/reclamo-estado"
import type { ReclamoGarantiaApi } from "@/lib/garantias/formato"
import type { AccionReclamo } from "./decidir-reclamo-dialog"
import { ReclamoProveedorDialog } from "./reclamo-proveedor-dialog"
import { cn } from "@/lib/utils"

const FASE: Record<FaseReclamo, { variant: NonNullable<BadgeProps["variant"]>; icon: LucideIcon; punto: string }> = {
  ABIERTO: { variant: "warningSoft", icon: Clock, punto: "bg-warning" },
  ACEPTADO: { variant: "infoSoft", icon: Wrench, punto: "bg-info" },
  RECHAZADO: { variant: "destructiveSoft", icon: XCircle, punto: "bg-destructive" },
  RESUELTO: { variant: "successSoft", icon: CheckCircle, punto: "bg-success" },
}

export function FaseReclamoBadge({ fase }: { fase: FaseReclamo }) {
  const f = FASE[fase]
  return (
    <Badge variant={f.variant} showIcon icon={f.icon} className="whitespace-nowrap">
      {ETIQUETA_FASE_RECLAMO[fase]}
    </Badge>
  )
}

export interface ReclamosTimelineProps {
  reclamos: ReclamoGarantiaApi[]
  formatDate: (d: string) => string
  /** Solo ADMIN: Aceptar / Rechazar en los reclamos por decidir, y el reclamo al proveedor en los aceptados. */
  puedeDecidir?: boolean
  onDecidir?: (reclamo: ReclamoGarantiaApi, accion: AccionReclamo) => void
}

/** Los reclamos de una garantía como línea de tiempo, del más nuevo al más viejo. */
export function ReclamosTimeline({ reclamos, formatDate, puedeDecidir = false, onDecidir }: ReclamosTimelineProps) {
  const [proveedor, setProveedor] = useState<ReclamoGarantiaApi | null>(null)
  if (reclamos.length === 0) return null
  return (
    <div className="space-y-2">
      <h4 className="flex items-center gap-2 text-sm font-medium">
        <MessageSquareWarning className="h-4 w-4" aria-hidden="true" />
        Reclamos ({reclamos.length})
      </h4>
      <ol className="relative space-y-4 border-l border-border pl-5" aria-label="Historial de reclamos">
        {reclamos.map((r) => (
          <li key={r.id} className="relative">
            <span
              aria-hidden="true"
              className={cn("absolute -left-[1.6rem] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-background", FASE[r.fase].punto)}
            />
            <div className="flex flex-wrap items-center gap-2">
              <FaseReclamoBadge fase={r.fase} />
              <span className="text-xs text-muted-foreground">
                {formatDate(r.fechaReclamo)}
                {r.registradoPor ? ` · ${r.registradoPor}` : ""}
              </span>
            </div>
            {r.causa ? (
              <p className="mt-1 text-xs font-medium text-muted-foreground">{CAUSA_RECLAMO_INFO[r.causa].label}</p>
            ) : null}
            <p className="mt-1 text-sm">{r.descripcion}</p>
            {r.unidad && (r.unidad.numeroSerie || r.unidad.cantidad > 1) ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {r.unidad.numeroSerie ? `Serie reclamada: ${r.unidad.numeroSerie}` : `Unidades reclamadas: ${r.unidad.cantidad}`}
              </p>
            ) : null}
            {r.tipoResolucion && r.tipoResolucion !== "REINGRESO" ? (
              <p className="mt-1 text-sm font-medium">{RESOLUCION_INFO[r.tipoResolucion].label}</p>
            ) : null}
            {r.vigenciaForzadaMotivo ? (
              <p className="mt-1 text-xs text-muted-foreground">
                Registrado fuera de garantía: {r.vigenciaForzadaMotivo}
              </p>
            ) : null}
            {r.fase === "RECHAZADO" && (r.motivoRechazo || r.resolucion) ? (
              <p className="mt-1 text-sm text-muted-foreground">
                <span className="font-medium text-foreground">Motivo del rechazo:</span> {r.motivoRechazo || r.resolucion}
              </p>
            ) : null}
            {r.ordenReingreso ? (
              <p className="mt-1 text-sm">
                <Link
                  href={`/ordenes/${r.ordenReingreso.id}`}
                  className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline"
                >
                  {r.ordenReingreso.numero ? `Orden de re-ingreso ${r.ordenReingreso.numero}` : "Ver orden de re-ingreso"}
                </Link>
              </p>
            ) : null}
            {r.fase === "RESUELTO" && r.resolucion ? (
              <p className="mt-1 text-sm text-muted-foreground">
                {r.resolucion}
                {r.fechaResolucion ? ` (${formatDate(r.fechaResolucion)})` : ""}
              </p>
            ) : null}
            {r.decididoPor && r.fase !== "ABIERTO" ? (
              <p className="mt-1 text-xs text-muted-foreground">Decidió: {r.decididoPor}</p>
            ) : null}
            {puedeDecidir && (r.fase === "ACEPTADO" || r.fase === "RESUELTO") ? (
              <Button size="sm" variant="outline" className="mt-2 min-h-11 gap-1.5" onClick={() => setProveedor(r)}>
                <Truck className="h-4 w-4" aria-hidden="true" />
                Reclamo al proveedor
              </Button>
            ) : null}
            {puedeDecidir && r.fase === "ABIERTO" && onDecidir ? (
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" className="min-h-11 gap-1.5" onClick={() => onDecidir(r, "aceptar")}>
                  <CheckCircle className="h-4 w-4" aria-hidden="true" />
                  Aceptar
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="min-h-11 gap-1.5 text-destructive-text"
                  onClick={() => onDecidir(r, "rechazar")}
                >
                  <XCircle className="h-4 w-4" aria-hidden="true" />
                  Rechazar
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ol>
      {proveedor ? (
        <ReclamoProveedorDialog reclamoId={proveedor.id} detalle={proveedor.descripcion} onClose={() => setProveedor(null)} />
      ) : null}
    </div>
  )
}
