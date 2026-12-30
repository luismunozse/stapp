/**
 * Avisos de vencimiento para quien paga por única vez: nadie le cobra solo, así
 * que tiene que enterarse a tiempo. Lo usan el panel y los correos.
 */
import type { SubscriptionInfo } from "@/lib/subscriptions"
import { DIAS_GRACIA_PAGO_UNICO, esPagoUnico, venceLaGracia } from "@/lib/subscriptions/sweep-rules"
import { DEFAULT_TIMEZONE, todayInTimeZone } from "@/lib/timezone"

/** Desde cuántos días antes se avisa. */
export const DIAS_AVISO_PAGO_UNICO = 5

const MS_POR_DIA = 86_400_000

export interface AvisoPagoUnico {
  tipo: "por_vencer" | "vencido"
  /** Fin de lo pagado. */
  vence: string
  /** Hasta cuándo sigue con el plan completo; después pasa a Free. */
  margenHasta: string
  /** Queda un día o menos, o ya venció. */
  ultimoDia: boolean
}

export function margenHasta(vence: string): string {
  return new Date(new Date(vence).getTime() + DIAS_GRACIA_PAGO_UNICO * MS_POR_DIA).toISOString()
}

type Sub = Pick<
  SubscriptionInfo,
  "status" | "planTipo" | "paymentProvider" | "autoDebito" | "cancelAtPeriodEnd" | "currentPeriodEnd"
>

/** Qué avisar hoy, o null si no hay nada que avisar. */
export function avisoPagoUnico(sub: Sub | null, ahora: Date): AvisoPagoUnico | null {
  if (!sub || sub.status !== "ACTIVE" || sub.planTipo !== "PREMIUM") return null
  // Quien canceló ya sabe que termina.
  if (sub.cancelAtPeriodEnd || !sub.currentPeriodEnd) return null
  if (!esPagoUnico({ paymentProvider: sub.paymentProvider, tienePreapproval: sub.autoDebito })) return null

  const vence = sub.currentPeriodEnd
  const dias = (new Date(vence).getTime() - ahora.getTime()) / MS_POR_DIA
  if (dias > DIAS_AVISO_PAGO_UNICO) return null
  if (dias > 0) return { tipo: "por_vencer", vence, margenHasta: margenHasta(vence), ultimoDia: dias <= 1 }

  const terminoElMargen = venceLaGracia({
    tienePreapproval: false,
    currentPeriodEnd: vence,
    ahora,
    proveedor: sub.paymentProvider,
  })
  return terminoElMargen ? null : { tipo: "vencido", vence, margenHasta: margenHasta(vence), ultimoDia: true }
}

/** "hoy", "mañana", "ayer" o "el 4 de enero", según el calendario del taller. */
export function cuando(iso: string, ahora: Date, timeZone: string = DEFAULT_TIMEZONE): string {
  const fecha = new Date(iso)
  const enDias = (Date.parse(todayInTimeZone(timeZone, fecha)) - Date.parse(todayInTimeZone(timeZone, ahora))) / MS_POR_DIA
  if (enDias === 0) return "hoy"
  if (enDias === 1) return "mañana"
  if (enDias === -1) return "ayer"
  return `el ${new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "long", timeZone }).format(fecha)}`
}

const VUELTAS_DEL_PAGO = ["mp_success", "mp_pending", "mp_adhesion", "creem_success"]

/** Vuelve de pagar y el cobro puede no estar acreditado todavía: no hay que ofrecerle pagar de nuevo. */
export function volvioDePagar(params: { get(nombre: string): string | null } | null): boolean {
  return VUELTAS_DEL_PAGO.some((nombre) => params?.get(nombre) === "true")
}
