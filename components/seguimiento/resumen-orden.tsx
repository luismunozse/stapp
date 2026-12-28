import type { ElementType, ReactNode } from "react"
import { MapPin, Timer, Wallet, HandHelping } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { WhatsAppIcon } from "@/components/icons/whatsapp-icon"
import { STATUS_TONE_CLASSES, type StatusTone } from "@/components/ui/status-pill"
import { formatMontoPublico } from "@/lib/monto-publico"
import type { TimeRemaining } from "@/lib/seguimiento-state"
import type { PagoSeguimiento } from "./pagar-orden"
import { cn } from "@/lib/utils"

export interface AccionResumen {
  texto: string
  /** Ancla de la página donde se hace, si hay dónde ir. */
  boton?: { label: string; href: string }
}

interface ResumenOrdenProps {
  icono: ElementType
  tono: StatusTone
  titulo: string
  descripcion: string
  /** Late mientras el taller está trabajando. */
  enCurso: boolean
  tiempoRestante: TimeRemaining | null
  accion: AccionResumen | null
  pago?: PagoSeguimiento | null
  /** Sólo cuando el equipo sigue en el taller. */
  direccion: string | null
  whatsapp: { label: string; href: string } | null
}

/**
 * Lo primero que ve el cliente: qué pasa, qué tiene que hacer, cuánto debe y
 * dónde retirar. El detalle (progreso, historial, diagnóstico) va debajo.
 */
export function ResumenOrden({
  icono: Icono,
  tono,
  titulo,
  descripcion,
  enCurso,
  tiempoRestante,
  accion,
  pago,
  direccion,
  whatsapp,
}: ResumenOrdenProps) {
  const colores = STATUS_TONE_CLASSES[tono]
  const fmt = (n: number) => formatMontoPublico(n, pago?.moneda)

  return (
    <section aria-label="Resumen de tu orden">
      <Card className={cn("border", colores.border)}>
        <CardContent className="p-5 space-y-4">
          <div className="flex items-center gap-4">
            <div
              className={cn(
                "h-14 w-14 rounded-2xl flex items-center justify-center shrink-0",
                colores.bg,
                enCurso && "animate-pulse motion-reduce:animate-none"
              )}
            >
              <Icono className={cn("h-7 w-7", colores.text)} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className={cn("font-bold text-lg", colores.text)}>{titulo}</h2>
              <p className="text-sm text-muted-foreground mt-0.5">{descripcion}</p>
            </div>
          </div>

          {tiempoRestante && (
            <p
              className={cn(
                "flex items-center gap-2 text-sm px-3 py-2 rounded-lg",
                tiempoRestante.urgency === "overdue"
                  ? "bg-destructive/10 text-destructive-text"
                  : tiempoRestante.urgency === "soon"
                    ? "bg-warning-50 text-warning-text"
                    : "bg-muted text-muted-foreground"
              )}
            >
              <Timer className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Estimado: <strong>{tiempoRestante.text}</strong>
                {tiempoRestante.urgency === "overdue" && ". Escribile al taller para saber más."}
              </span>
            </p>
          )}

          {(accion || pago || direccion) && (
            <dl className="space-y-3 border-t pt-4">
              {accion && (
                <Dato icono={HandHelping} label="Qué tenés que hacer">
                  {accion.texto}
                </Dato>
              )}
              {pago && (
                <Dato icono={Wallet} label="Cuánto debés">
                  <span className="text-xl font-bold tabular-nums">{fmt(pago.saldo)}</span>
                  {pago.avisoPendiente && (
                    <span className="block text-sm text-muted-foreground">
                      Ya avisaste un pago de {fmt(pago.avisoPendiente.monto)}. Falta que el taller lo confirme.
                    </span>
                  )}
                </Dato>
              )}
              {direccion && (
                <Dato icono={MapPin} label="Dónde retirar">
                  {direccion}
                </Dato>
              )}
            </dl>
          )}

          {(accion?.boton || whatsapp) && (
            <div className="flex flex-col gap-2 sm:flex-row">
              {accion?.boton && (
                <Button asChild className="h-11 flex-1">
                  <a href={accion.boton.href}>{accion.boton.label}</a>
                </Button>
              )}
              {whatsapp && (
                <Button asChild variant="outline" className="h-11 flex-1">
                  <a href={whatsapp.href} target="_blank" rel="noopener noreferrer">
                    <WhatsAppIcon className="mr-2 h-5 w-5 text-success-text" />
                    {whatsapp.label}
                  </a>
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  )
}

function Dato({ icono: Icono, label, children }: { icono: ElementType; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <Icono className="h-5 w-5 shrink-0 mt-0.5 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0">
        <dt className="text-sm text-muted-foreground">{label}</dt>
        <dd className="font-medium">{children}</dd>
      </div>
    </div>
  )
}
