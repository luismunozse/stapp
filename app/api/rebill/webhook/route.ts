import { NextRequest, NextResponse } from "next/server"
import { timingSafeEqual } from "crypto"
import { supabaseAdmin } from "@/lib/supabase"
import { organizationAcceptsBilling } from "@/lib/account-deletion/org-state"
import { beginWebhookEvent, finishWebhookEvent } from "@/lib/webhook-log"
import {
  findSubscriptionPayment,
  revokeSubscriptionPayment,
  type ReversalKind,
} from "@/lib/subscription-reversals"
import { sumarMeses } from "@/lib/subscriptions/periodo"

/**
 * Verificación de autenticidad del webhook de Rebill.
 *
 * Rebill todavía no expone firmas HMAC en sus webhooks (verificado al
 * momento de escribir esto). Mientras tanto, exigimos un shared secret
 * tipo "bearer token" que se configura como `REBILL_WEBHOOK_TOKEN` y se
 * setea en el panel de Rebill como header `Authorization` o
 * `X-Webhook-Token`. Esto previene que cualquier tercero pueda llamar
 * a `/api/rebill/webhook` y disparar lógica de pagos.
 *
 * Comportamiento:
 *  - Producción + sin token configurado → rechazo (fail-closed)
 *  - Dev + sin token → bypass con warning para poder testear local
 *  - Token configurado → comparación constant-time contra header
 */
type RebillAuthResult =
  | { valid: true; reason: string; bypassedNoSecret?: boolean }
  | { valid: false; reason: string }

function verifyRebillAuth(request: NextRequest): RebillAuthResult {
  const expected = process.env.REBILL_WEBHOOK_TOKEN

  if (!expected) {
    if (process.env.NODE_ENV === "production") {
      console.error(
        "[rebill-webhook] CRITICAL: REBILL_WEBHOOK_TOKEN no configurado en producción - rechazando webhook"
      )
      return { valid: false, reason: "missing_secret_in_production" }
    }
    console.warn(
      "[rebill-webhook] REBILL_WEBHOOK_TOKEN no configurado - aceptando sin verificar (solo dev)"
    )
    return { valid: true, reason: "no_secret_configured", bypassedNoSecret: true }
  }

  // Aceptamos el token en `Authorization: Bearer <token>` o en
  // `X-Webhook-Token`. Algunos paneles de Rebill solo permiten setear
  // headers custom, otros solo `Authorization`.
  const authHeader = request.headers.get("authorization") || ""
  const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : ""
  const customToken = request.headers.get("x-webhook-token")?.trim() || ""
  const provided = bearerToken || customToken

  if (!provided) return { valid: false, reason: "missing_auth_header" }

  // Comparación constant-time para evitar timing attacks.
  const a = Buffer.from(provided)
  const b = Buffer.from(expected)
  if (a.length !== b.length) return { valid: false, reason: "token_mismatch" }
  if (!timingSafeEqual(a, b)) return { valid: false, reason: "token_mismatch" }

  return { valid: true, reason: "ok" }
}

export async function POST(request: NextRequest) {
  let body: any = null
  let bodyText = ""
  try {
    bodyText = await request.text()
    body = bodyText ? JSON.parse(bodyText) : {}
  } catch {
    const log = await beginWebhookEvent({
      provider: "REBILL",
      payload: null,
      headers: {
        "content-type": request.headers.get("content-type"),
        "user-agent": request.headers.get("user-agent"),
      },
    })
    await finishWebhookEvent(log, {
      status: "ERROR",
      httpStatus: 400,
      errorMessage: "invalid_json_body",
    })
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const { event, data } = body || {}

  // Verificar autenticidad ANTES de procesar nada.
  const auth = verifyRebillAuth(request)

  const log = await beginWebhookEvent({
    provider: "REBILL",
    eventType: event ?? null,
    providerEventId: data?.id != null ? String(data.id) : null,
    payload: body,
    rawPayload: bodyText,
    headers: {
      "content-type": request.headers.get("content-type"),
      "user-agent": request.headers.get("user-agent"),
      "x-rebill-signature": request.headers.get("x-rebill-signature"),
    },
    signatureValid: auth.valid,
  })

  if (!auth.valid) {
    console.error(`[rebill-webhook] Auth inválida (${auth.reason})`)
    await finishWebhookEvent(log, {
      status: "INVALID_SIGNATURE",
      httpStatus: 401,
      errorMessage: `auth_${auth.reason}`,
    })
    return NextResponse.json(
      { error: "Unauthorized", reason: auth.reason },
      { status: 401 }
    )
  }

  try {
    let result: { organizationId?: string | null; reason?: string; processed: boolean } = {
      processed: false,
      reason: "unhandled_event",
    }

    switch (event) {
      case "payment.created":
      case "payment.updated":
        result = await handlePaymentEvent(data)
        break

      case "subscription.created":
      case "subscription.updated":
        result = await handleSubscriptionEvent(data)
        break

      default:
        console.log(`[rebill-webhook] Unhandled event: ${event}`)
        result = { processed: false, reason: `unhandled_event_${event}` }
    }

    await finishWebhookEvent(log, {
      status: result.processed ? "PROCESSED" : "SKIPPED",
      httpStatus: 200,
      organizationId: result.organizationId ?? null,
      errorMessage: result.reason ?? null,
    })

    return NextResponse.json({ received: true })
  } catch (error) {
    console.error("[rebill-webhook] Error procesando webhook:", error)
    await finishWebhookEvent(log, {
      status: "ERROR",
      httpStatus: 500,
      error,
    })
    return NextResponse.json(
      { error: "Webhook handler failed" },
      { status: 500 }
    )
  }
}

type RebillHandlerResult = {
  processed: boolean
  organizationId?: string | null
  reason?: string
}

// Estados de pago de Rebill que revierten el cobro. Se comparan en minúscula
// porque Rebill no es consistente con las mayúsculas entre versiones de la API.
const REBILL_REVERSAL_STATUS: Record<string, ReversalKind> = {
  refunded: "REFUND",
  chargeback: "CHARGEBACK",
  charged_back: "CHARGEBACK",
  chargedback: "CHARGEBACK",
}
const REBILL_PARTIAL_REFUND_STATUS = new Set(["partially_refunded", "partial_refund"])

async function handlePaymentEvent(data: any): Promise<RebillHandlerResult> {
  const payment = data
  const metadata = payment.metadata || {}
  const normalizedStatus = String(payment.status ?? "").toLowerCase()

  // Reembolso parcial: se registra en webhook_events y no se revoca el acceso.
  if (REBILL_PARTIAL_REFUND_STATUS.has(normalizedStatus)) {
    console.warn(`[rebill-webhook] Payment ${payment.id} con reembolso parcial - no se revoca el acceso`)
    return { processed: false, reason: "refund_partial", organizationId: metadata.organization_id ?? null }
  }

  // Reembolso total o contracargo. Va antes de exigir metadata: el pago se
  // ubica por su id y la organización sale del registro propio.
  const reversalKind = REBILL_REVERSAL_STATUS[normalizedStatus]
  if (reversalKind) {
    const registered = payment.id != null
      ? await findSubscriptionPayment("REBILL", String(payment.id))
      : null
    const reversal = await revokeSubscriptionPayment(registered, reversalKind, "REBILL")
    return {
      processed: reversal.status === "PROCESSED",
      reason: reversal.reason,
      organizationId: reversal.organizationId ?? null,
    }
  }
  const organizationId = metadata.organization_id

  if (!organizationId) {
    console.error("[rebill-webhook] No organization_id in payment metadata")
    return { processed: false, reason: "missing_organization_id" }
  }

  // Validar que la organización exista
  const { data: org } = await supabaseAdmin
    .from("organizations")
    .select("id, activo, deleted_at")
    .eq("id", organizationId)
    .single()

  if (!org || org.activo === false || org.deleted_at) {
    console.error(`[rebill-webhook] Organization ${organizationId} not found or inactive`)
    return { processed: false, reason: "org_not_found_or_inactive", organizationId }
  }

  // Solo procesar pagos aprobados
  if (payment.status !== "approved") {
    console.log(`[rebill-webhook] Payment ${payment.id} status: ${payment.status}`)

    // Si el pago falló, actualizar suscripción a PAST_DUE
    if (payment.status === "rejected" || payment.status === "failed") {
      await supabaseAdmin
        .from("subscriptions")
        .update({ status: "PAST_DUE" })
        .eq("organization_id", organizationId)
      return {
        processed: true,
        organizationId,
        reason: `payment_${payment.status}_marked_past_due`,
      }
    }
    return {
      processed: false,
      organizationId,
      reason: `payment_status_${payment.status}`,
    }
  }

  // Resolver plan: plan_id del metadata > plan_slug > fallback profesional
  let targetPlan: { id: string; slug: string | null } | null = null

  if (metadata.plan_id) {
    const { data } = await supabaseAdmin
      .from("plans")
      .select("id, slug")
      .eq("id", metadata.plan_id)
      .maybeSingle()
    if (data) targetPlan = data
  }

  if (!targetPlan && metadata.plan_slug) {
    const { data } = await supabaseAdmin
      .from("plans")
      .select("id, slug")
      .eq("slug", metadata.plan_slug)
      .maybeSingle()
    if (data) targetPlan = data
  }

  if (!targetPlan) {
    const { data } = await supabaseAdmin
      .from("plans")
      .select("id, slug")
      .eq("slug", "profesional")
      .maybeSingle()
    if (data) targetPlan = data
  }

  if (!targetPlan) {
    const { data } = await supabaseAdmin
      .from("plans")
      .select("id, slug")
      .eq("tipo", "PREMIUM")
      .eq("activo", true)
      .order("tier_order", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle()
    if (data) targetPlan = data
  }

  if (!targetPlan) {
    console.error("[rebill-webhook] No target plan found")
    return { processed: false, reason: "target_plan_not_found", organizationId }
  }

  const premiumPlan = targetPlan

  // Calcular período
  const billingPeriod = metadata.billing_period || "MONTHLY"
  const periodMonths = billingPeriod === "YEARLY" ? 12 : 1
  const periodStart = new Date()
  const periodEnd = sumarMeses(periodStart, periodMonths)

  // PASO (a): Registrar el pago SIEMPRE, incluso si la activación falla
  const { data: existingSub } = await supabaseAdmin
    .from("subscriptions")
    .select("id")
    .eq("organization_id", organizationId)
    .maybeSingle()

  const { data: insertedPayment, error: payInsertError } = await supabaseAdmin
    .from("subscription_payments")
    .insert({
      subscription_id: existingSub?.id ?? null,
      organization_id: organizationId,
      amount: payment.amount || payment.prices?.[0]?.amount,
      currency: payment.currency || "USD",
      payment_provider: "REBILL",
      provider_payment_id: payment.id,
      status: "SUCCEEDED",
      paid_at: new Date().toISOString(),
      plan_name: premiumPlan.slug ?? "Profesional",
      period_start: periodStart.toISOString(),
      period_end: periodEnd.toISOString(),
    })
    .select("id")
    .single()

  if (payInsertError) {
    // 23505 = unique_violation contra subscription_payments_provider_payment_uniq
    // (migracion 305): este pago ya estaba registrado (reentrega o entrega
    // concurrente). Se reconoce como ya procesado, igual que MercadoPago: un 500
    // haria que Rebill reintente sin fin. Se sale antes de tocar la suscripcion.
    if ((payInsertError as { code?: string }).code === "23505") {
      console.log(`[rebill-webhook] Payment ${payment.id} ya registrado - skip`)
      return { processed: false, reason: "already_processed", organizationId }
    }

    console.error(`[rebill-webhook] Error inserting payment for org ${organizationId}:`, payInsertError)
    throw payInsertError
  }

  // PASO (b): Activar/renovar la suscripción
  try {
    await supabaseAdmin
      .from("subscriptions")
      .upsert(
        {
          organization_id: organizationId,
          plan_id: premiumPlan.id,
          status: "ACTIVE",
          billing_period: billingPeriod,
          payment_provider: "REBILL",
          rebill_subscription_id: payment.subscriptionId || null,
          rebill_customer_id: payment.customerId || null,
          current_period_start: periodStart.toISOString(),
          current_period_end: periodEnd.toISOString(),
        },
        {
          onConflict: "organization_id",
        }
      )

    // Actualizar subscription_id en el pago si no existía antes
    if (!existingSub?.id && insertedPayment?.id) {
      const { data: newSub } = await supabaseAdmin
        .from("subscriptions")
        .select("id")
        .eq("organization_id", organizationId)
        .single()
      if (newSub) {
        await supabaseAdmin
          .from("subscription_payments")
          .update({ subscription_id: newSub.id })
          .eq("id", insertedPayment.id)
      }
    }
  } catch (subError) {
    console.error(
      `[rebill-webhook] Subscription activation failed for org ${organizationId}. ` +
      `Pago registrado (id=${insertedPayment?.id}), suscripción pendiente.`,
      subError
    )
    return { processed: true, organizationId, reason: "payment_registered_subscription_activation_failed" }
  }

  console.log(`[rebill-webhook] Payment ${payment.id} processed for org ${organizationId}`)
  return { processed: true, organizationId }
}

async function handleSubscriptionEvent(data: any): Promise<RebillHandlerResult> {
  const subscription = data
  const metadata = subscription.metadata || {}
  const organizationId = metadata.organization_id

  if (!organizationId) {
    console.error("[rebill-webhook] No organization_id in subscription metadata")
    return { processed: false, reason: "missing_organization_id" }
  }

  if (!(await organizationAcceptsBilling(organizationId))) {
    return { processed: false, reason: "org_deleted_or_missing", organizationId }
  }

  // Mapear estado de Rebill a nuestro sistema
  const statusMap: Record<string, "ACTIVE" | "CANCELED" | "PAST_DUE"> = {
    active: "ACTIVE",
    paused: "PAST_DUE",
    cancelled: "CANCELED",
    delinquent: "PAST_DUE",
  }

  const status = statusMap[subscription.status]

  // Un estado que no conocemos no se traduce a ACTIVE por default: activar una
  // suscripcion por un estado que no entendemos es dar el plan pago sin cobro.
  if (!status) {
    console.log(`[rebill-webhook] Subscription ${subscription.id} en estado ${subscription.status} - sin accion`)
    return { processed: false, reason: `subscription_status_${subscription.status}`, organizationId }
  }

  await supabaseAdmin
    .from("subscriptions")
    .update({
      status,
      rebill_subscription_id: subscription.id,
    })
    .eq("organization_id", organizationId)

  console.log(`[rebill-webhook] Subscription ${subscription.id} updated to ${status}`)
  return { processed: true, organizationId }
}

// GET para verificación de webhook
export async function GET() {
  return NextResponse.json({ status: "ok" })
}
