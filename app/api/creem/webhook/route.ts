import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { organizationAcceptsBilling } from "@/lib/account-deletion/org-state"
import { fechaDeAltaEnCreem, verifyCreemSignature } from "@/lib/creem"
import { isCreemLiveEvent, isCreemTestEvent, isProductionDeployment } from "@/lib/creem-mode"
import { pasarAFreePorAviso } from "@/lib/subscriptions/baja-a-free"
import { sumarMeses } from "@/lib/subscriptions/periodo"
import { MOTIVO_DOS_COBROS, dejarUnSoloCobro } from "@/lib/subscriptions/un-solo-cobro"
import { beginWebhookEvent, finishWebhookEvent } from "@/lib/webhook-log"
import {
  DIAS_MARGEN_CREEM,
  REGISTERED_PAYMENT_COLUMNS,
  findSubscriptionPayment,
  revokeSubscriptionPayment,
  type RegisteredSubscriptionPayment,
  type ReversalKind,
} from "@/lib/subscription-reversals"

/**
 * Webhook de Creem (cobro internacional, MoR).
 *
 * Firma: HMAC-SHA256 del raw body, hex, en el header `creem-signature`.
 *
 * Modelo de eventos (evita doble registro del primer cobro):
 *  - Producto ONETIME (ej. plan anual): el pago lo registra `checkout.completed`.
 *  - Producto RECURRING (ej. plan mensual): Creem dispara checkout.completed +
 *    subscription.active + subscription.paid para el MISMO cobro. Para no
 *    duplicar, el PAGO lo registra SOLO `subscription.paid` (cada cobro,
 *    incluido el primero). checkout.completed y subscription.active solo
 *    ACTIVAN la suscripción (sin insertar pago).
 *
 * Reversiones: `refund.created` (reembolso) y `dispute.created` (contracargo)
 * revocan el acceso del pago revertido (ver lib/subscription-reversals.ts). Un
 * reembolso parcial solo se registra.
 *
 * Idempotencia: subscription_payments (provider_payment_id + payment_provider).
 *
 * Un solo cobro: al activarse Creem se da de baja la adhesión de MercadoPago
 * que hubiera (ver lib/subscriptions/un-solo-cobro.ts). Si no se puede, el pago
 * queda registrado igual y el evento marcado para revisión manual.
 * Lo mismo con otra suscripción de Creem: contratar de nuevo (de mensual a
 * anual, o tras un cobro rechazado) crea una aparte y la anterior seguiría
 * cobrando. Queda la más nueva, aunque el aviso de la vieja llegue después.
 *
 * Sandbox: en producción solo se procesan los eventos de modo real
 * (`mode: "prod"`). Los de sandbox y los que no declaran modo se registran en
 * webhook_events y se ignoran (ver lib/creem-mode.ts). No activan, no renuevan
 * y tampoco cancelan: una suscripción de prueba no decide sobre un plan real.
 */

interface HandleResult {
  status: "PROCESSED" | "SKIPPED"
  reason?: string
  organizationId?: string | null
  subscriptionPaymentId?: string | null
  requiresManualReview?: boolean
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text()
  const signature = request.headers.get("creem-signature")

  let body: any = null
  try {
    body = rawBody ? JSON.parse(rawBody) : {}
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const valid = verifyCreemSignature(rawBody, signature)

  const log = await beginWebhookEvent({
    provider: "CREEM",
    eventType: body?.eventType ?? null,
    providerEventId: body?.id ?? null,
    payload: body,
    rawPayload: rawBody,
    headers: {
      "creem-signature": signature || "",
      "content-type": request.headers.get("content-type") || "",
    },
    signatureValid: valid,
  })

  if (!valid) {
    await finishWebhookEvent(log, {
      status: "INVALID_SIGNATURE",
      httpStatus: 401,
      errorMessage: "creem_signature_invalid",
    })
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 })
  }

  if (isProductionDeployment() && !isCreemLiveEvent(body)) {
    const esSandbox = isCreemTestEvent(body)
    console.warn(
      `[creem-webhook] Evento ${esSandbox ? "de sandbox" : "sin modo real declarado"} ignorado en producción: ` +
        `${body?.eventType ?? ""} ${body?.id ?? ""}`
    )
    const result: HandleResult = {
      status: "SKIPPED",
      reason: esSandbox ? "creem_test_mode_event" : "creem_unknown_mode_event",
    }
    await finishWebhookEvent(log, {
      status: "SKIPPED",
      httpStatus: 200,
      organizationId: null,
      subscriptionPaymentId: null,
      errorMessage: result.reason ?? null,
    })
    return NextResponse.json({ received: true, result })
  }

  try {
    const eventType: string = body?.eventType ?? ""
    const object = body?.object ?? {}
    let result: HandleResult = { status: "SKIPPED", reason: `unhandled_event_${eventType}` }

    switch (eventType) {
      case "checkout.completed":
        result = await handleCheckoutCompleted(object)
        break
      case "subscription.active":
        // Solo activa; el pago lo registra subscription.paid.
        result = await handleSubscriptionActivate(object)
        break
      case "subscription.paid":
        result = await handleSubscriptionPaid(object)
        break
      case "subscription.canceled":
      case "subscription.expired":
        result = await handleSubscriptionEnded(object, eventType)
        break
      case "refund.created":
        result = await handlePaymentReversal(object, "REFUND")
        break
      case "dispute.created":
        result = await handlePaymentReversal(object, "CHARGEBACK")
        break
      default:
        console.log(`[creem-webhook] Unhandled event: ${eventType}`)
    }

    await finishWebhookEvent(log, {
      status: result.status === "PROCESSED" ? "PROCESSED" : "SKIPPED",
      httpStatus: 200,
      organizationId: result.organizationId ?? null,
      subscriptionPaymentId: result.subscriptionPaymentId ?? null,
      errorMessage: result.reason ?? null,
      requiresManualReview: result.requiresManualReview,
    })

    return NextResponse.json({ received: true, result })
  } catch (error) {
    console.error("[creem-webhook] Error procesando webhook:", error)
    await finishWebhookEvent(log, { status: "ERROR", httpStatus: 500, error })
    return NextResponse.json({ error: "Webhook handler failed" }, { status: 500 })
  }
}

// ============================================================
// Helpers
// ============================================================

interface PlanRow {
  id: string
  slug: string | null
}

async function resolvePlan(
  metadata: Record<string, any> | undefined,
  productId: string | null
): Promise<PlanRow | null> {
  if (metadata?.plan_id) {
    const { data } = await supabaseAdmin
      .from("plans").select("id, slug").eq("id", String(metadata.plan_id)).maybeSingle()
    if (data) return data
  }
  if (metadata?.plan_slug) {
    const { data } = await supabaseAdmin
      .from("plans").select("id, slug").eq("slug", String(metadata.plan_slug)).maybeSingle()
    if (data) return data
  }
  if (productId) {
    const { data } = await supabaseAdmin
      .from("plans")
      .select("id, slug")
      .or(`creem_product_id_monthly.eq.${productId},creem_product_id_yearly.eq.${productId}`)
      .maybeSingle()
    if (data) return data
  }
  const { data } = await supabaseAdmin
    .from("plans").select("id, slug").eq("slug", "profesional").maybeSingle()
  return data ?? null
}

function addMonths(from: Date, months: number): Date {
  return sumarMeses(from, months)
}

interface ActivationContext {
  organizationId: string
  plan: PlanRow
  billingPeriod: "MONTHLY" | "YEARLY"
  periodStart: Date
  periodEnd: Date
  creemCustomerId?: string | null
  creemSubscriptionId?: string | null
  /** Alta de la suscripción en Creem, si el aviso la trae. */
  creemSubscriptionCreatedAt?: string | null
}

interface Activacion {
  subscriptionId: string | null
  /** Suscripción de Creem que quedó de más y hay que cortar. */
  creemDeMas?: string
  /** Hay dos suscripciones de Creem y no se pudo saber cuál es la nueva. */
  sinDefinir?: boolean
}

/** `null` si no se pudo saber. */
async function esAnteriorALaVigente(ctx: ActivationContext, vigenteId: string): Promise<boolean | null> {
  try {
    const entrante = ctx.creemSubscriptionCreatedAt
      ? new Date(ctx.creemSubscriptionCreatedAt)
      : await fechaDeAltaEnCreem(ctx.creemSubscriptionId!)
    const vigente = await fechaDeAltaEnCreem(vigenteId)
    // La guardada no existe en Creem (un id del sandbox): no compite.
    if (!vigente) return false
    if (!entrante || isNaN(entrante.getTime())) return null
    return entrante < vigente
  } catch (err) {
    console.error(
      `[creem-webhook] REVISAR A MANO: la org ${ctx.organizationId} tiene dos suscripciones de Creem ` +
        `(${vigenteId} y ${ctx.creemSubscriptionId}) y no se pudo saber cuál es la nueva:`,
      err
    )
    return null
  }
}

/** Activa/renueva la suscripción (sin insertar pago). */
async function upsertCreemSubscription(ctx: ActivationContext): Promise<Activacion> {
  const { data: previa, error: previaError } = await supabaseAdmin
    .from("subscriptions")
    .select("id, status, payment_provider, current_period_end, creem_subscription_id")
    .eq("organization_id", ctx.organizationId)
    .maybeSingle()
  if (previaError) throw previaError

  // Quien ya tenía pago más tiempo (un anual de MercadoPago) no lo pierde por
  // pasar a Creem. Se compara, no se suma: en una renovación manda la fecha de
  // Creem, que siempre es posterior. Sin proveedor de pago es el plan Free.
  const finPago =
    previa?.status === "ACTIVE" && previa.payment_provider && previa.current_period_end
      ? new Date(previa.current_period_end)
      : null
  const periodEnd = finPago && finPago > ctx.periodEnd ? finPago : ctx.periodEnd

  // Renovación de la suscripción de Creem que el taller ya cambió por
  // MercadoPago (la baja falló): el cobro cuenta, pero el proveedor sigue
  // siendo el que eligió último.
  const reemplazada =
    previa?.payment_provider === "MERCADOPAGO" &&
    !!ctx.creemSubscriptionId &&
    previa.creem_subscription_id === ctx.creemSubscriptionId

  // Otra suscripción de Creem que la guardada. Con la guardada al día manda la
  // más nueva; si está impaga o dada de baja, la que cobró.
  const otraDeCreem: string | null =
    previa?.creem_subscription_id && previa.creem_subscription_id !== ctx.creemSubscriptionId
      ? previa.creem_subscription_id
      : null
  if (previa && otraDeCreem && ctx.creemSubscriptionId && previa.payment_provider === "CREEM" && previa.status === "ACTIVE") {
    const anterior = await esAnteriorALaVigente(ctx, otraDeCreem)
    if (anterior !== false) {
      // La vigente no se toca, salvo el tiempo que este cobro haya pagado de más.
      if (finPago && periodEnd > finPago) {
        const { error } = await supabaseAdmin
          .from("subscriptions")
          .update({ current_period_end: periodEnd.toISOString() })
          .eq("id", previa.id)
        if (error) throw error
      }
      return anterior
        ? { subscriptionId: previa.id, creemDeMas: ctx.creemSubscriptionId }
        : { subscriptionId: previa.id, sinDefinir: true }
    }
  }

  const { error } = await supabaseAdmin
    .from("subscriptions")
    .upsert(
      {
        organization_id: ctx.organizationId,
        plan_id: ctx.plan.id,
        status: "ACTIVE",
        billing_period: ctx.billingPeriod,
        payment_provider: reemplazada ? "MERCADOPAGO" : "CREEM",
        creem_customer_id: ctx.creemCustomerId ?? null,
        creem_subscription_id: ctx.creemSubscriptionId ?? null,
        current_period_start: ctx.periodStart.toISOString(),
        current_period_end: periodEnd.toISOString(),
        cancel_at_period_end: false,
        canceled_at: null,
      },
      { onConflict: "organization_id" }
    )
  if (error) {
    console.error(`[creem-webhook] Error upserting subscription ${ctx.organizationId}:`, error)
    throw error
  }
  const { data } = await supabaseAdmin
    .from("subscriptions").select("id").eq("organization_id", ctx.organizationId).maybeSingle()
  return { subscriptionId: data?.id ?? null, ...(otraDeCreem ? { creemDeMas: otraDeCreem } : {}) }
}

/** Cierra un evento ya aplicado: corta el otro cobro y, si no puede, pide revisión manual. */
async function conUnSoloCobro(
  result: HandleResult,
  organizationId: string,
  activacion?: Activacion
): Promise<HandleResult> {
  const unico = await dejarUnSoloCobro(organizationId, activacion?.creemDeMas)
  if (unico && !activacion?.sinDefinir) return result
  // El id va en el motivo: la fila ya guarda la otra y no queda en ningún lado más.
  const reason = activacion?.creemDeMas ? `${MOTIVO_DOS_COBROS}:${activacion.creemDeMas}` : MOTIVO_DOS_COBROS
  return { ...result, reason, requiresManualReview: true }
}

/** Registra un pago (idempotente) y activa la suscripción. */
async function registerCreemPayment(
  ctx: ActivationContext,
  payment: { amount: number; currency: string; providerPaymentId: string }
): Promise<HandleResult> {
  const { data: existing } = await supabaseAdmin
    .from("subscription_payments")
    .select("id")
    .eq("provider_payment_id", payment.providerPaymentId)
    .eq("payment_provider", "CREEM")
    .maybeSingle()

  if (existing) {
    // La entrega anterior pudo cortarse entre el pago y la baja del otro cobro.
    return conUnSoloCobro(
      {
        status: "SKIPPED",
        reason: "already_processed",
        organizationId: ctx.organizationId,
        subscriptionPaymentId: existing.id,
      },
      ctx.organizationId
    )
  }

  const activacion = await upsertCreemSubscription(ctx)

  const { data: inserted, error: payErr } = await supabaseAdmin
    .from("subscription_payments")
    .insert({
      subscription_id: activacion.subscriptionId,
      organization_id: ctx.organizationId,
      amount: payment.amount,
      currency: payment.currency,
      payment_provider: "CREEM",
      provider_payment_id: payment.providerPaymentId,
      status: "SUCCEEDED",
      paid_at: new Date().toISOString(),
      plan_name: ctx.plan.slug ?? "Profesional",
      period_start: ctx.periodStart.toISOString(),
      period_end: ctx.periodEnd.toISOString(),
    })
    .select("id")
    .single()

  if (payErr) {
    // 23505 = unique_violation contra subscription_payments_provider_payment_uniq
    // (migracion 305): otra entrega concurrente del MISMO evento ya registro el
    // pago. Se reconoce en vez de devolver 500 y hacer que Creem reintente.
    //
    // DEUDA CONOCIDA: aca la suscripcion YA fue extendida por upsertCreemSubscription,
    // que corre antes del insert. La ventana es mucho mas chica que la de MercadoPago
    // (Creem no manda notificaciones multiples del mismo pago) pero existe. Cerrarla
    // pide invertir el orden, y el insert necesita el subscription_id que devuelve
    // ese upsert: es un cambio propio.
    if ((payErr as { code?: string }).code === "23505") {
      console.log(`[creem-webhook] Payment ${payment.providerPaymentId} ya registrado - skip`)
      return {
        status: "SKIPPED",
        reason: "already_processed",
      }
    }

    console.error(`[creem-webhook] Error inserting payment for org ${ctx.organizationId}:`, payErr)
    throw payErr
  }

  return conUnSoloCobro(
    {
      status: "PROCESSED",
      organizationId: ctx.organizationId,
      subscriptionPaymentId: inserted?.id ?? null,
    },
    ctx.organizationId,
    activacion
  )
}

// ============================================================
// Handlers de eventos
// ============================================================

async function handleCheckoutCompleted(object: any): Promise<HandleResult> {
  const metadata = object?.metadata ?? {}
  const organizationId = metadata.organization_id
  if (!organizationId) return { status: "SKIPPED", reason: "missing_organization_id" }
  if (!(await organizationAcceptsBilling(organizationId))) {
    return { status: "SKIPPED", reason: "org_deleted_or_missing", organizationId }
  }

  const order = object?.order ?? {}
  const productId = object?.product?.id ?? order?.product ?? null
  const plan = await resolvePlan(metadata, productId)
  if (!plan) return { status: "SKIPPED", reason: "plan_not_found", organizationId }

  const billingPeriod: "MONTHLY" | "YEARLY" =
    metadata.billing_period === "YEARLY" ? "YEARLY" : "MONTHLY"
  const now = new Date()
  const periodEnd = addMonths(now, billingPeriod === "YEARLY" ? 12 : 1)

  const ctx: ActivationContext = {
    organizationId,
    plan,
    billingPeriod,
    periodStart: now,
    periodEnd,
    creemCustomerId: object?.customer?.id ?? null,
    creemSubscriptionId: object?.subscription?.id ?? null,
    creemSubscriptionCreatedAt: object?.subscription?.created_at ?? null,
  }

  // Recurrente: solo activamos; el pago lo registra subscription.paid (evita
  // doble registro del primer cobro). Onetime: registramos el pago acá.
  if (object?.subscription?.id) {
    const activacion = await upsertCreemSubscription(ctx)
    return conUnSoloCobro(
      { status: "PROCESSED", reason: "subscription_activated", organizationId },
      organizationId,
      activacion
    )
  }

  const amount = Number(order?.amount ?? 0) / 100
  const currency = String(order?.currency ?? "USD")
  const providerPaymentId = String(order?.id ?? object?.id ?? "")
  if (!providerPaymentId) {
    return { status: "SKIPPED", reason: "missing_order_id", organizationId }
  }
  return registerCreemPayment(ctx, { amount, currency, providerPaymentId })
}

async function handleSubscriptionActivate(object: any): Promise<HandleResult> {
  const metadata = object?.metadata ?? {}
  const organizationId = metadata.organization_id
  if (!organizationId) return { status: "SKIPPED", reason: "missing_organization_id" }
  if (!(await organizationAcceptsBilling(organizationId))) {
    return { status: "SKIPPED", reason: "org_deleted_or_missing", organizationId }
  }

  const plan = await resolvePlan(metadata, object?.product?.id ?? null)
  if (!plan) return { status: "SKIPPED", reason: "plan_not_found", organizationId }

  const billingPeriod: "MONTHLY" | "YEARLY" =
    metadata.billing_period === "YEARLY" ? "YEARLY" : "MONTHLY"
  const now = new Date()
  const periodEndRaw = object?.current_period_end_date
  const periodEnd = periodEndRaw
    ? new Date(periodEndRaw)
    : addMonths(now, billingPeriod === "YEARLY" ? 12 : 1)

  const activacion = await upsertCreemSubscription({
    organizationId,
    plan,
    billingPeriod,
    periodStart: now,
    periodEnd,
    creemCustomerId: object?.customer?.id ?? null,
    creemSubscriptionId: String(object?.id ?? "") || null,
    creemSubscriptionCreatedAt: object?.created_at ?? null,
  })
  return conUnSoloCobro(
    { status: "PROCESSED", reason: "subscription_activated", organizationId },
    organizationId,
    activacion
  )
}

async function handleSubscriptionPaid(object: any): Promise<HandleResult> {
  const metadata = object?.metadata ?? {}
  const organizationId = metadata.organization_id
  if (!organizationId) return { status: "SKIPPED", reason: "missing_organization_id" }
  if (!(await organizationAcceptsBilling(organizationId))) {
    return { status: "SKIPPED", reason: "org_deleted_or_missing", organizationId }
  }

  const plan = await resolvePlan(metadata, object?.product?.id ?? null)
  if (!plan) return { status: "SKIPPED", reason: "plan_not_found", organizationId }

  const billingPeriod: "MONTHLY" | "YEARLY" =
    metadata.billing_period === "YEARLY" ? "YEARLY" : "MONTHLY"
  const now = new Date()
  const periodEndRaw = object?.current_period_end_date
  const periodEnd = periodEndRaw
    ? new Date(periodEndRaw)
    : addMonths(now, billingPeriod === "YEARLY" ? 12 : 1)

  const amount = Number(object?.product?.price ?? 0) / 100
  const currency = String(object?.product?.currency ?? "USD")
  const subId = String(object?.id ?? "")
  // Una renovación por período: clave subId:periodEnd.
  const providerPaymentId = `${subId}:${periodEnd.toISOString()}`

  return registerCreemPayment(
    {
      organizationId,
      plan,
      billingPeriod,
      periodStart: now,
      periodEnd,
      creemCustomerId: object?.customer?.id ?? null,
      creemSubscriptionId: subId || null,
      creemSubscriptionCreatedAt: object?.created_at ?? null,
    },
    { amount, currency, providerPaymentId }
  )
}

async function handleSubscriptionEnded(
  object: any,
  eventType: string
): Promise<HandleResult> {
  const metadata = object?.metadata ?? {}
  const organizationId = metadata.organization_id
  if (!organizationId) return { status: "SKIPPED", reason: "missing_organization_id" }

  const { data: actual, error: readError } = await supabaseAdmin
    .from("subscriptions")
    .select("id, status, payment_provider, creem_subscription_id, current_period_end, canceled_at")
    .eq("organization_id", organizationId)
    .maybeSingle()
  if (readError) throw readError

  if (!actual || actual.payment_provider !== "CREEM") {
    return { status: "SKIPPED", reason: "subscription_not_creem", organizationId }
  }

  // La baja o el vencimiento de OTRA suscripción de Creem (una anterior que el
  // taller ya reemplazó) no toca la vigente. Tampoco si lo vigente es un pago
  // único, que no guarda id.
  const subId = String(object?.id ?? "")
  if (subId && actual.creem_subscription_id !== subId) {
    console.log(
      `[creem-webhook] ${eventType} de ${subId}, que no es la vigente (${actual.creem_subscription_id ?? "pago único"}) - sin acción`
    )
    return { status: "SKIPPED", reason: "creem_subscription_no_vigente", organizationId }
  }

  const ahora = new Date()

  // La baja corta los cobros futuros, no lo ya pagado: con período vigente la
  // suscripción sigue ACTIVE hasta su fin, marcada para cancelar (el barrido
  // diario y hasValidAccess la pasan al plan Free al vencer). Antes quedaba
  // CANCELED en el momento, también cuando el propio taller cancelaba desde
  // el panel: perdía los días que había pagado.
  if (
    eventType === "subscription.canceled" &&
    actual.status === "ACTIVE" &&
    actual.current_period_end &&
    new Date(actual.current_period_end) > ahora
  ) {
    const { error } = await supabaseAdmin
      .from("subscriptions")
      .update({
        cancel_at_period_end: true,
        canceled_at: actual.canceled_at ?? ahora.toISOString(),
      })
      .eq("id", actual.id)
      .eq("status", "ACTIVE")
    if (error) {
      console.error(`[creem-webhook] Error updating subscription ${organizationId}:`, error)
      throw error
    }
    return { status: "PROCESSED", reason: "subscription_cancel_at_period_end", organizationId }
  }

  // Creem no pudo cobrar la renovación, pero el vencimiento guardado es muy
  // posterior al de Creem: lo pagó por otro medio (un anual de MercadoPago que
  // se conservó al pasarse). Ese tiempo no se le quita.
  const finCreem = object?.current_period_end_date ? new Date(object.current_period_end_date) : null
  const finGuardado = actual.current_period_end ? new Date(actual.current_period_end) : null
  if (
    eventType === "subscription.expired" &&
    actual.status === "ACTIVE" &&
    finCreem && finGuardado && finGuardado > ahora &&
    finGuardado.getTime() - finCreem.getTime() > DIAS_MARGEN_CREEM * 24 * 60 * 60 * 1000
  ) {
    return { status: "SKIPPED", reason: "periodo_pago_por_otro_medio", organizationId }
  }

  // Baja sin período pago por delante: pasa al plan Free. Salvo que el
  // superadmin la haya cancelado de inmediato: ese bloqueo no lo levanta Creem.
  if (eventType === "subscription.canceled") {
    if (actual.status === "CANCELED") {
      return { status: "SKIPPED", reason: "subscription_ya_cancelada", organizationId }
    }
    await pasarAFreePorAviso(actual, { columna: "payment_provider", valor: "CREEM" })
    return { status: "PROCESSED", reason: "subscription_canceled", organizationId }
  }

  const { error } = await supabaseAdmin
    .from("subscriptions")
    .update({ status: "PAST_DUE" })
    .eq("id", actual.id)
    .eq("payment_provider", "CREEM")

  if (error) {
    console.error(`[creem-webhook] Error updating subscription ${organizationId}:`, error)
    throw error
  }
  return { status: "PROCESSED", reason: "subscription_past_due", organizationId }
}

/** Id de una referencia de Creem que puede venir expandida (objeto) o como string. */
function refId(value: unknown): string | null {
  if (typeof value === "string" && value) return value
  if (value && typeof value === "object" && "id" in value) {
    const id = (value as { id?: unknown }).id
    if (typeof id === "string" && id) return id
  }
  return null
}

function likeEscape(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/**
 * Ubica el pago revertido. Pago único: se registró con el id de la orden.
 * Cobro recurrente: con `${subscriptionId}:${periodEnd}`; si la transacción trae
 * el fin de período se busca exacto, si no el último cobro de esa suscripción.
 */
async function findCreemPaymentForReversal(
  object: any
): Promise<RegisteredSubscriptionPayment | null> {
  const transaction = object?.transaction ?? {}

  const orderId = refId(object?.order) ?? refId(transaction?.order)
  if (orderId) {
    const byOrder = await findSubscriptionPayment("CREEM", orderId)
    if (byOrder) return byOrder
  }

  const subId = refId(object?.subscription) ?? refId(transaction?.subscription)
  if (!subId) return null

  const periodEndRaw = transaction?.period_end
  if (periodEndRaw != null) {
    const periodEnd = new Date(periodEndRaw)
    if (!isNaN(periodEnd.getTime())) {
      const exact = await findSubscriptionPayment("CREEM", `${subId}:${periodEnd.toISOString()}`)
      if (exact) return exact
    }
  }

  const { data, error } = await supabaseAdmin
    .from("subscription_payments")
    .select(REGISTERED_PAYMENT_COLUMNS)
    .eq("payment_provider", "CREEM")
    .like("provider_payment_id", `${likeEscape(subId)}:%`)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return (data as RegisteredSubscriptionPayment | null) ?? null
}

async function handlePaymentReversal(object: any, kind: ReversalKind): Promise<HandleResult> {
  // Reembolso parcial: se registra en webhook_events y no se revoca. Montos en
  // centavos, como el resto de los objetos de Creem.
  if (kind === "REFUND") {
    const refunded = Number(object?.refund_amount)
    const paid = Number(object?.transaction?.amount_paid ?? object?.transaction?.amount)
    if (Number.isFinite(refunded) && Number.isFinite(paid) && refunded < paid) {
      console.warn(
        `[creem-webhook] Reembolso parcial ${object?.id ?? ""} (${refunded} de ${paid}) - no se revoca el acceso`
      )
      return { status: "SKIPPED", reason: "refund_partial" }
    }
  }

  const registered = await findCreemPaymentForReversal(object)
  return revokeSubscriptionPayment(registered, kind, "CREEM")
}

// GET para verificación / health-check.
export async function GET() {
  return NextResponse.json({ status: "ok" })
}
