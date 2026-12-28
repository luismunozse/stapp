import { supabaseAdmin } from "@/lib/supabase"

/**
 * Reembolsos y contracargos de pagos de suscripción (MercadoPago, Creem, Rebill).
 *
 * Un pago que se devuelve por completo deja de pagar el período que había
 * extendido. Al recibir la reversión:
 *   1. El pago queda REFUNDED. El enum subscription_payment_status no distingue
 *      contracargo de reembolso; la diferencia queda en el motivo que el webhook
 *      guarda en webhook_events.
 *   2. A la suscripción se le descuenta el tiempo que ese pago había sumado
 *      (period_end - period_start del pago). Solo si sigue con el mismo
 *      proveedor del pago revertido: si la organización ya paga por otro medio,
 *      ese período no depende de este pago. La excepción es Creem, que al
 *      activarse conserva un vencimiento más lejano ya pago por otro medio: ver
 *      `recortarVencimientoHeredado` y el corte por DIAS_MARGEN_CREEM.
 *        - Si después del descuento todavía queda período por delante (había
 *          otro pago apilado), sigue ACTIVE con la fecha corregida.
 *        - Si no queda, pero OTRO pago vigente cubre el día de hoy (el caso
 *          del contracargo de un cobro de hace meses con el mes actual pago),
 *          no se toca: no se le corta el sistema a quien pagó este período.
 *          Queda en el log para revisar a mano.
 *        - Si no, pasa a PAST_DUE —el estado que lib/subscriptions.ts trata
 *          como sin acceso pago— y current_period_end se trae a ahora. Dejar la
 *          fecha original en el futuro permitía recuperar el período devuelto
 *          con solo adherir al débito automático: la adhesión reactivaba la
 *          suscripción y el primer cobro recién se hacía en esa fecha.
 *
 * Orden e idempotencia: primero se toma el pago con un UPDATE condicionado
 * (SUCCEEDED → REFUNDED) y después se ajusta la suscripción. El descuento de
 * período no es idempotente, así que solo lo aplica la entrega que ganó el
 * pago: una entrega duplicada sale con already_processed. Si el ajuste de la
 * suscripción falla, el pago se devuelve a SUCCEEDED y se relanza el error para
 * que el proveedor reintente.
 *
 * Los reembolsos parciales NO pasan por acá: se loguean y no revocan.
 */

export type ReversalKind = "REFUND" | "CHARGEBACK"
export type ReversalProvider = "MERCADOPAGO" | "CREEM" | "REBILL"

export interface RegisteredSubscriptionPayment {
  id: string
  organization_id: string
  status: string
  period_start?: string | null
  period_end?: string | null
}

export interface ReversalResult {
  status: "PROCESSED" | "SKIPPED"
  reason: string
  organizationId?: string | null
  subscriptionPaymentId?: string | null
}

export const REGISTERED_PAYMENT_COLUMNS = "id, organization_id, status, period_start, period_end"

/** Busca el pago registrado por su id en el proveedor. */
export async function findSubscriptionPayment(
  provider: ReversalProvider,
  providerPaymentId: string
): Promise<RegisteredSubscriptionPayment | null> {
  const { data, error } = await supabaseAdmin
    .from("subscription_payments")
    .select(REGISTERED_PAYMENT_COLUMNS)
    .eq("payment_provider", provider)
    .eq("provider_payment_id", providerPaymentId)
    .maybeSingle()
  if (error) throw error
  return (data as RegisteredSubscriptionPayment | null) ?? null
}

export function reversalReason(kind: ReversalKind): string {
  return kind === "CHARGEBACK"
    ? "payment_charged_back_access_revoked"
    : "payment_refunded_access_revoked"
}

/** Milisegundos de período que sumó el pago, o null si no quedó registrado. */
function duracionDelPago(payment: RegisteredSubscriptionPayment): number | null {
  if (!payment.period_start || !payment.period_end) return null
  const inicio = new Date(payment.period_start).getTime()
  const fin = new Date(payment.period_end).getTime()
  if (isNaN(inicio) || isNaN(fin) || fin <= inicio) return null
  return fin - inicio
}

/**
 * Cuánto puede pasarse el vencimiento de la fecha del pago de Creem y seguir
 * siendo de ese pago: el alta lo calcula con la hora del aviso, no la de Creem.
 */
export const DIAS_MARGEN_CREEM = 2

type AjusteSuscripcion = "REVOCADA" | "PERIODO_RECORTADO" | "CUBIERTA_POR_OTRO_PAGO" | "SIN_CAMBIOS"

/**
 * Le saca a la suscripción el período que había sumado el pago revertido.
 * Lanza si falla una lectura o escritura.
 */
async function descontarPeriodoDelPago(
  payment: RegisteredSubscriptionPayment,
  provider: ReversalProvider
): Promise<AjusteSuscripcion> {
  const { data: sub, error: subReadError } = await supabaseAdmin
    .from("subscriptions")
    .select("id, status, payment_provider, current_period_end")
    .eq("organization_id", payment.organization_id)
    .maybeSingle()
  if (subReadError) throw subReadError

  // Sin suscripción, con otro proveedor o ya sin acceso pago: nada que quitar.
  if (!sub) return "SIN_CAMBIOS"
  if (sub.status !== "ACTIVE" && sub.status !== "TRIALING") return "SIN_CAMBIOS"

  const ahora = new Date()
  const finActual = sub.current_period_end ? new Date(sub.current_period_end) : null
  const finDelPago = payment.period_end ? new Date(payment.period_end) : null

  if (sub.payment_provider !== provider) {
    return sub.payment_provider === "CREEM" &&
      finActual && finDelPago && finActual > ahora &&
      finActual.getTime() === finDelPago.getTime()
      ? recortarVencimientoHeredado(sub.id, payment, ahora)
      : "SIN_CAMBIOS"
  }

  // Creem no apila: si el vencimiento queda bien después del fin de este pago,
  // lo puso otro (el anual de MercadoPago que se conservó, o un cobro
  // posterior). Descontarle este mes le sacaría tiempo que sí está pago.
  if (
    provider === "CREEM" && finActual && finDelPago && finActual > ahora &&
    finActual.getTime() - finDelPago.getTime() > DIAS_MARGEN_CREEM * 24 * 60 * 60 * 1000
  ) {
    return "CUBIERTA_POR_OTRO_PAGO"
  }

  const duracion = duracionDelPago(payment)

  // Había otro pago apilado: el período se acorta y sigue vigente.
  if (finActual && duracion !== null) {
    const nuevoFin = new Date(finActual.getTime() - duracion)
    if (nuevoFin > ahora) {
      const { error } = await supabaseAdmin
        .from("subscriptions")
        .update({ current_period_end: nuevoFin.toISOString(), updated_at: ahora.toISOString() })
        .eq("id", sub.id)
        .in("status", ["ACTIVE", "TRIALING"])
      if (error) throw error
      return "PERIODO_RECORTADO"
    }
  }

  // ¿Otro pago vigente cubre el día de hoy?
  const { data: otros, error: otrosError } = await supabaseAdmin
    .from("subscription_payments")
    .select("id")
    .eq("organization_id", payment.organization_id)
    .eq("payment_provider", provider)
    .eq("status", "SUCCEEDED")
    .neq("id", payment.id)
    .lte("period_start", ahora.toISOString())
    .gt("period_end", ahora.toISOString())
    .limit(1)
  if (otrosError) throw otrosError
  if (Array.isArray(otros) && otros.length > 0) return "CUBIERTA_POR_OTRO_PAGO"

  const { error } = await supabaseAdmin
    .from("subscriptions")
    .update({
      status: "PAST_DUE",
      // Nunca queda período a futuro sobre un pago devuelto.
      ...(finActual && finActual > ahora ? { current_period_end: ahora.toISOString() } : {}),
      updated_at: ahora.toISOString(),
    })
    .eq("id", sub.id)
    .in("status", ["ACTIVE", "TRIALING"])
  if (error) throw error
  return "REVOCADA"
}

/**
 * La suscripción pasó a Creem conservando el vencimiento del pago que ahora se
 * devuelve: ese tiempo ya no está pago. Vuelve a la fecha del pago vigente más
 * lejano; si no hay ninguno no se toca, y queda en el log para revisar.
 */
async function recortarVencimientoHeredado(
  subscriptionId: string,
  payment: RegisteredSubscriptionPayment,
  ahora: Date
): Promise<AjusteSuscripcion> {
  const { data: otro, error: otroError } = await supabaseAdmin
    .from("subscription_payments")
    .select("period_end")
    .eq("organization_id", payment.organization_id)
    .eq("status", "SUCCEEDED")
    .neq("id", payment.id)
    .gt("period_end", ahora.toISOString())
    .order("period_end", { ascending: false })
    .limit(1)
    .maybeSingle()
  if (otroError) throw otroError

  if (!otro?.period_end) {
    console.error(
      `[subscription-reversal] REVISAR A MANO: se devolvió el pago ${payment.id} (org ${payment.organization_id}), ` +
        `que daba el vencimiento actual, y no hay otro pago vigente`
    )
    return "SIN_CAMBIOS"
  }

  const { error } = await supabaseAdmin
    .from("subscriptions")
    .update({ current_period_end: otro.period_end, updated_at: ahora.toISOString() })
    .eq("id", subscriptionId)
    .eq("payment_provider", "CREEM")
    .in("status", ["ACTIVE", "TRIALING"])
  if (error) throw error
  return "PERIODO_RECORTADO"
}

/** Revoca el acceso pago que dio `payment` y lo marca REFUNDED. Idempotente. */
export async function revokeSubscriptionPayment(
  payment: RegisteredSubscriptionPayment | null,
  kind: ReversalKind,
  provider: ReversalProvider
): Promise<ReversalResult> {
  if (!payment) {
    return { status: "SKIPPED", reason: "refund_payment_not_registered" }
  }

  const base = {
    organizationId: payment.organization_id,
    subscriptionPaymentId: payment.id,
  }

  if (payment.status === "REFUNDED") {
    return { status: "SKIPPED", reason: "already_processed", ...base }
  }
  if (payment.status !== "SUCCEEDED") {
    // Un pago PENDING/FAILED no extendió el período: no hay acceso que quitar.
    return {
      status: "SKIPPED",
      reason: `refund_payment_status_${payment.status.toLowerCase()}`,
      ...base,
    }
  }

  // Tomar el pago: solo la entrega que lo pasa de SUCCEEDED a REFUNDED ajusta
  // la suscripción.
  const { data: marked, error: payError } = await supabaseAdmin
    .from("subscription_payments")
    .update({ status: "REFUNDED" })
    .eq("id", payment.id)
    .eq("status", "SUCCEEDED")
    .select("id")
  if (payError) throw payError

  const markedRows = Array.isArray(marked) ? marked : marked ? [marked] : []
  if (markedRows.length === 0) {
    // Otra entrega concurrente de la misma reversión lo marcó primero.
    return { status: "SKIPPED", reason: "already_processed", ...base }
  }

  let ajuste: AjusteSuscripcion
  try {
    ajuste = await descontarPeriodoDelPago(payment, provider)
  } catch (err) {
    // La suscripción no se pudo ajustar: se suelta el pago para que el
    // reintento del proveedor vuelva a encontrarlo sin marcar y complete.
    const { error: undoError } = await supabaseAdmin
      .from("subscription_payments")
      .update({ status: "SUCCEEDED" })
      .eq("id", payment.id)
      .eq("status", "REFUNDED")
    if (undoError) {
      console.error(
        `[subscription-reversal] REVISAR A MANO: el pago ${payment.id} (org ${payment.organization_id}) ` +
          `quedó REFUNDED pero la suscripción no se ajustó`,
        undoError
      )
    }
    throw err
  }

  console.warn(
    `[subscription-reversal] ${provider} ${kind} del pago ${payment.id} ` +
      `(org ${payment.organization_id}): pago REFUNDED, suscripción ${ajuste}`
  )

  if (ajuste === "PERIODO_RECORTADO") {
    return {
      status: "PROCESSED",
      reason: kind === "CHARGEBACK" ? "payment_charged_back_period_shortened" : "payment_refunded_period_shortened",
      ...base,
    }
  }
  if (ajuste === "CUBIERTA_POR_OTRO_PAGO") {
    return {
      status: "PROCESSED",
      reason:
        kind === "CHARGEBACK"
          ? "payment_charged_back_covered_by_other_payment"
          : "payment_refunded_covered_by_other_payment",
      ...base,
    }
  }
  return { status: "PROCESSED", reason: reversalReason(kind), ...base }
}
