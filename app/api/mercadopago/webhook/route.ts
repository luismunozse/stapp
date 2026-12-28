import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { verifyWebhookSignature } from "@/lib/mercadopago"
import { organizationAcceptsBilling } from "@/lib/account-deletion/org-state"
import { beginWebhookEvent, finishWebhookEvent } from "@/lib/webhook-log"
import {
  findSubscriptionPayment,
  revokeSubscriptionPayment,
  type ReversalKind,
} from "@/lib/subscription-reversals"
import { pasarAFreePorAviso } from "@/lib/subscriptions/baja-a-free"
import { sumarMeses } from "@/lib/subscriptions/periodo"
import { MOTIVO_DOS_COBROS, dejarUnSoloCobro } from "@/lib/subscriptions/un-solo-cobro"
import { escapeHtml } from "@/lib/escape-html"

/**
 * Antigüedad máxima de un pago aprobado para que una notificación lo acredite
 * sola. MercadoPago reintenta sus avisos durante unos pocos días; un aviso por
 * un pago más viejo que esto no es un reintento. Como el IPN no se puede
 * verificar por firma, cualquiera que conozca el id de un pago aprobado viejo
 * que no quedó en subscription_payments (porque se acreditó a mano, o es
 * anterior a la tabla) podía reenviarlo y llevarse un período nuevo contado
 * desde hoy. Esos pagos se acreditan desde SuperAdmin → Pagos (reconciliación
 * manual), que sí pasa `permitirPagoAntiguo`.
 */
export const DIAS_MAX_PAGO_SIN_REGISTRAR = 15

export async function POST(request: NextRequest) {
  // Capturamos el body como texto primero para poder parsearlo y loguearlo
  // aunque venga roto. Si MP nos manda algo no-JSON queremos saberlo.
  let bodyText = ""
  let body: any = null
  try {
    bodyText = await request.text()
    body = bodyText ? JSON.parse(bodyText) : {}
  } catch (parseErr) {
    console.error("[mp-webhook] body no es JSON válido:", bodyText.slice(0, 200))
    // Logueamos igual el intento
    const log = await beginWebhookEvent({
      provider: "MERCADOPAGO",
      payload: { raw: bodyText.slice(0, 1000) },
      headers: collectHeaders(request),
    })
    await finishWebhookEvent(log, {
      status: "ERROR",
      httpStatus: 400,
      errorMessage: "invalid_json_body",
    })
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const xSignature = request.headers.get("x-signature")
  const xRequestId = request.headers.get("x-request-id")

  // MP firma usando data.id del query string. Body como fallback.
  const url = new URL(request.url)
  const dataIdFromQuery =
    url.searchParams.get("data.id") ||
    url.searchParams.get("id") ||
    null
  const dataIdFromBody =
    body?.data?.id != null ? String(body.data.id) : null
  const dataIdForSig = dataIdFromQuery || dataIdFromBody

  // Verificación de firma. En desarrollo (sin secret) se acepta con
  // bypassedNoSecret=true. Antes esto se silenciaba con `return true`,
  // ahora dejamos rastro en webhook_events para diagnosticar después.
  const sigCheck = verifyWebhookSignature(xSignature, xRequestId, dataIdForSig)

  // Iniciar registro del evento ANTES de cualquier procesamiento o rechazo,
  // para que cualquier intento (incluso uno con firma inválida) quede auditado.
  const log = await beginWebhookEvent({
    provider: "MERCADOPAGO",
    eventType: body?.type ?? null,
    providerEventId: dataIdForSig,
    providerRequestId: xRequestId,
    payload: body,
    rawPayload: bodyText,
    headers: collectHeaders(request),
    signatureValid: sigCheck.valid,
  })

  // Estrategia de verificación según el formato de la notificación:
  //
  //  - Webhooks v2 (`{ type, data: { id } }`): traen x-signature HMAC que SÍ
  //    podemos reproducir con el manifest documentado. La exigimos: un v2 mal
  //    firmado es sospechoso y se rechaza.
  //
  //  - IPN legacy (`{ topic, resource }`, que MP manda al notification_url de la
  //    preferencia): su x-signature NO se reproduce con el manifest v2 (probado
  //    contra el v1 real con el mismo secret que valida los v2 — ninguna variante
  //    matchea). No se pueden HMAC-verificar. En vez de descartarlos —y perder los
  //    pagos por preferencia, que SOLO llegan por este canal— confiamos en el
  //    re-fetch autenticado a la API de MP dentro del handler: el recurso debe
  //    existir y estar approved bajo NUESTRO access token, y el organization_id
  //    sale del external_reference del propio MP. Una notificación falsa no puede
  //    inyectar un pago inexistente ni redirigir fondos.
  const isV2 = typeof body?.type === "string"
  const ipnTopic =
    typeof body?.topic === "string" ? (body.topic as string) : null

  if (isV2 && !sigCheck.valid) {
    console.error(
      `[mp-webhook] Firma v2 inválida (${sigCheck.reason}) para data.id=${dataIdForSig}`
    )
    await finishWebhookEvent(log, {
      status: "INVALID_SIGNATURE",
      httpStatus: 401,
      errorMessage: `signature_${sigCheck.reason}`,
    })
    return NextResponse.json(
      { error: "Invalid signature", reason: sigCheck.reason },
      { status: 401 }
    )
  }

  try {
    let result: HandleResult = { status: "SKIPPED", reason: "unknown_event_shape" }

    if (isV2) {
      const { type, data } = body
      switch (type) {
        case "payment":
          result = await handlePaymentNotification(String(data?.id || ""))
          break

        case "subscription_preapproval":
          result = await handlePreApprovalNotification(String(data?.id || ""))
          break

        case "subscription_authorized_payment":
          result = await handleAuthorizedPaymentNotification(String(data?.id || ""))
          break

        default:
          console.log(`[mp-webhook] Unhandled v2 event type: ${type}`)
          result = { status: "SKIPPED", reason: `unhandled_event_${type}` }
      }
    } else if (ipnTopic) {
      // En IPN el id del recurso viaja en el query (`?id=...&topic=...`),
      // capturado en dataIdForSig. El body.resource de merchant_order es una
      // URL completa, así que usamos dataIdForSig (id pelado) en ambos casos.
      const resourceId = dataIdForSig || ""
      switch (ipnTopic) {
        case "payment":
          result = await handlePaymentNotification(resourceId)
          break

        case "merchant_order":
          result = await handleMerchantOrderNotification(resourceId)
          break

        default:
          console.log(`[mp-webhook] Unhandled IPN topic: ${ipnTopic}`)
          result = { status: "SKIPPED", reason: `unhandled_ipn_topic_${ipnTopic}` }
      }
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
    console.error("[mp-webhook] Error procesando webhook:", error)

    // Contar reintentos previos de este mismo evento para detectar fallos recurrentes
    const eventId = dataIdForSig
    let retryCount = 0
    let requiresManualReview = false

    if (eventId) {
      const { count } = await supabaseAdmin
        .from("webhook_events")
        .select("id", { count: "exact", head: true })
        .eq("provider_event_id", String(eventId))
        .eq("status", "ERROR")

      retryCount = (count ?? 0) + 1 // +1 por el error actual

      // Si superó 3 reintentos, marcar como requiere intervención manual
      if (retryCount >= 3) {
        requiresManualReview = true
        console.error(
          `[mp-webhook] Payment ${eventId} falló ${retryCount} veces. ` +
          `Marcado como requiere intervención manual.`
        )
      }
    }

    await finishWebhookEvent(log, {
      status: "ERROR",
      httpStatus: 500,
      error,
    })

    // Actualizar retry_count y requires_manual_review en el evento
    if (log.id) {
      try {
        await supabaseAdmin
          .from("webhook_events")
          .update({
            retry_count: retryCount,
            requires_manual_review: requiresManualReview,
          })
          .eq("id", log.id)
      } catch {
        // ignorar errores de actualización de tracking
      }
    }

    // Notificar al superadmin si es un fallo recurrente (3+ reintentos)
    if (requiresManualReview) {
      try {
        const adminEmail = process.env.SUPERADMIN_EMAIL || "admin@stapp.com.ar"
        const apiKey = process.env.ENVIALOSIMPLE_API_KEY
        if (apiKey) {
          await fetch("https://backend.envialosimple.email/api/v1/mail/send", {
            method: "POST",
            headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              from: process.env.EMAIL_FROM || "noreply@stapp.com.ar",
              to: adminEmail,
              // El id viaja en el query string de un IPN que no se puede
              // verificar por firma: lo escribe quien manda el request. Al
              // asunto va solo lo alfanumérico y al HTML, escapado.
              subject: `[ALERTA] Webhook MercadoPago falla ${retryCount}x — payment ${idParaAsunto(eventId)}`,
              html: `<p>El webhook para payment_id <strong>${escapeHtml(String(eventId))}</strong> falló <strong>${retryCount}</strong> veces.</p>
                     <p><strong>Error:</strong> ${escapeHtml(error instanceof Error ? error.message : String(error))}</p>
                     <p>Requiere intervención manual desde el panel de SuperAdmin → Pagos.</p>`,
            }),
          }).catch(() => {})
        }
      } catch (notifErr) {
        // No bloquear el webhook por un error de notificación
        console.error("[mp-webhook] Error enviando alerta:", notifErr)
      }
    }

    return NextResponse.json(
      { error: "Webhook handler failed" },
      { status: 500 }
    )
  }
}

/** Deja el id apto para el asunto de un mail: sin saltos de línea ni HTML. */
function idParaAsunto(id: unknown): string {
  return String(id ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64)
}

function collectHeaders(req: NextRequest): Record<string, string> {
  return {
    "x-signature": req.headers.get("x-signature") || "",
    "x-request-id": req.headers.get("x-request-id") || "",
    "content-type": req.headers.get("content-type") || "",
    "user-agent": req.headers.get("user-agent") || "",
  }
}

// ============================================================
// Handlers de eventos
// ============================================================

export interface HandleResult {
  status: "PROCESSED" | "SKIPPED"
  reason?: string
  organizationId?: string | null
  subscriptionPaymentId?: string | null
  /** El pago quedó aplicado, pero puede haber otro cobro activo sin cancelar. */
  requiresManualReview?: boolean
}

/**
 * Procesa una notificación de pago de MercadoPago.
 *
 * Esta función está EXPORTADA porque también la usa el endpoint de
 * reconciliación manual /api/superadmin/payments/reconcile-mp:
 * cuando un pago real no impactó por la razón que sea, el superadmin
 * pega el Payment ID y se vuelve a correr esta lógica con idempotencia.
 *
 * Idempotencia: si el (provider_payment_id, payment_provider) ya existe
 * en subscription_payments, retornamos sin tocar la suscripción.
 *
 * SEPARACIÓN DE PASOS:
 *   (a) Registrar el pago como recibido (SUCCEEDED) → siempre se guarda
 *   (b) Activar/renovar la suscripción → si falla, se deshace el registro
 *       del pago y se relanza el error para que MercadoPago reintente
 */
export interface PaymentExternalRef {
  organization_id?: string
  billing_period?: string
  plan_id?: string
  plan_slug?: string
}

export interface PaymentHandlingOptions {
  /**
   * Acreditar aunque el pago sea más viejo que DIAS_MAX_PAGO_SIN_REGISTRAR.
   * Solo la reconciliación manual del superadmin.
   */
  permitirPagoAntiguo?: boolean
  /** Adhesión que generó el pago, si el aviso la traía (el pago no siempre la expone). */
  preApprovalId?: string
}

export async function handlePaymentNotification(
  paymentId: string,
  externalRefOverride?: PaymentExternalRef,
  options: PaymentHandlingOptions = {}
): Promise<HandleResult> {
  if (!paymentId) {
    return { status: "SKIPPED", reason: "missing_payment_id" }
  }

  // Obtener detalles del pago desde MercadoPago
  const response = await fetch(
    `https://api.mercadopago.com/v1/payments/${paymentId}`,
    {
      headers: {
        Authorization: `Bearer ${process.env.MERCADOPAGO_ACCESS_TOKEN}`,
      },
    }
  )

  if (!response.ok) {
    const errText = await response.text()
    console.error(`[MP webhook] Error fetching payment ${paymentId}:`, errText)
    throw new Error(`MP API error fetching payment ${paymentId}: ${errText}`)
  }

  const payment = await response.json()

  // Reembolso total o contracargo de un pago ya registrado. El estado viene del
  // re-fetch autenticado de arriba, no del body de la notificación. Va antes de
  // leer external_reference porque los cobros recurrentes no lo traen: el pago
  // se ubica por su id y la organización sale del registro propio.
  if (payment.status === "refunded" || payment.status === "charged_back") {
    const kind: ReversalKind = payment.status === "charged_back" ? "CHARGEBACK" : "REFUND"
    const registered = await findSubscriptionPayment("MERCADOPAGO", String(paymentId))
    const reversal = await revokeSubscriptionPayment(registered, kind, "MERCADOPAGO")
    console.log(
      `[MP webhook] Payment ${paymentId} status=${payment.status}: ${reversal.status} (${reversal.reason})`
    )
    return reversal
  }

  // Reembolso parcial: el pago sigue approved con monto devuelto. No se revoca
  // el acceso ni se acorta el período (no se le corta el sistema a quien pagó
  // la mayor parte); queda con su propio motivo en webhook_events para que el
  // superadmin lo revise.
  const reembolsoParcial =
    payment.status === "approved" && Number(payment.transaction_amount_refunded) > 0
  if (reembolsoParcial) {
    console.warn(
      `[MP webhook] Payment ${paymentId} con reembolso parcial ` +
        `(${payment.transaction_amount_refunded} de ${payment.transaction_amount}) - no se revoca el acceso`
    )
  }

  // Extraer external_reference. Los pagos generados por una suscripción
  // recurrente no cargan external_reference: lo lleva sólo el preapproval
  // padre. En ese caso el caller (handleAuthorizedPaymentNotification) lo
  // inyecta via override después de consultarlo del preapproval.
  let externalRef: PaymentExternalRef
  if (externalRefOverride) {
    externalRef = externalRefOverride
  } else {
    try {
      externalRef = JSON.parse(payment.external_reference || "{}")
    } catch {
      console.error(`[MP webhook] Invalid external_reference for payment ${paymentId}:`, payment.external_reference)
      const fromPreApproval = await resolveExternalRefFromPreApproval(payment, paymentId)
      if (!fromPreApproval) return { status: "SKIPPED", reason: "invalid_external_reference" }
      externalRef = fromPreApproval
    }
  }

  // Cobro del débito automático que llegó como `payment` (o por la
  // reconciliación manual): no trae external_reference. MercadoPago no
  // garantiza mandar un `subscription_authorized_payment` en estado
  // "processed" para cada cobro, y sin este rescate el pago quedaba SKIPPED
  // (missing_organization_id) y había que renovar a mano. Se resuelve la
  // organización por la adhesión (preapproval) de la que salió el pago.
  if (!externalRef.organization_id) {
    const fromPreApproval = await resolveExternalRefFromPreApproval(payment, paymentId)
    if (fromPreApproval) externalRef = fromPreApproval
  }

  const organizationId = externalRef.organization_id
  if (!organizationId) {
    console.error(`[MP webhook] No organization_id in external_reference for payment ${paymentId}`)
    return { status: "SKIPPED", reason: "missing_organization_id" }
  }

  // Validar que la organización exista y esté activa
  const { data: org, error: orgError } = await supabaseAdmin
    .from("organizations")
    .select("id, activo, deleted_at")
    .eq("id", organizationId)
    .single()

  if (orgError || !org || org.activo === false || org.deleted_at) {
    console.error(`[MP webhook] Organization ${organizationId} not found or inactive (payment ${paymentId})`, orgError)
    return {
      status: "SKIPPED",
      reason: "org_not_found_or_inactive",
      organizationId,
    }
  }

  // Solo procesar pagos aprobados
  if (payment.status !== "approved") {
    console.log(`[MP webhook] Payment ${paymentId} status: ${payment.status} - ignorando`)
    return {
      status: "SKIPPED",
      reason: `payment_status_${payment.status}`,
      organizationId,
    }
  }

  // Idempotencia: si ya registramos este pago, salir temprano (MP reintenta múltiples veces)
  const { data: existingPayment } = await supabaseAdmin
    .from("subscription_payments")
    .select("id")
    .eq("provider_payment_id", String(paymentId))
    .eq("payment_provider", "MERCADOPAGO")
    .maybeSingle()

  if (existingPayment) {
    console.log(`[MP webhook] Payment ${paymentId} ya registrado (id=${existingPayment.id}) - skip`)
    // La entrega anterior pudo cortarse entre el pago y la baja del otro cobro.
    const unSoloCobro = await dejarUnSoloCobro(organizationId)
    return {
      status: "SKIPPED",
      reason: !unSoloCobro
        ? MOTIVO_DOS_COBROS
        : reembolsoParcial ? "refund_partial_no_revoca" : "already_processed",
      organizationId,
      subscriptionPaymentId: existingPayment.id,
      ...(unSoloCobro ? {} : { requiresManualReview: true }),
    }
  }

  // Resolver el plan del pago.
  // Prioridad: plan_id > plan_slug > plan de la suscripción activa > 'profesional' > cualquier PREMIUM.
  let targetPlan: { id: string; slug: string | null } | null = null

  if (externalRef.plan_id) {
    const { data } = await supabaseAdmin
      .from("plans")
      .select("id, slug")
      .eq("id", externalRef.plan_id)
      .maybeSingle()
    if (data) targetPlan = data
  }

  if (!targetPlan && externalRef.plan_slug) {
    const { data } = await supabaseAdmin
      .from("plans")
      .select("id, slug")
      .eq("slug", externalRef.plan_slug)
      .maybeSingle()
    if (data) targetPlan = data
  }

  // Fallback: plan asignado a la suscripción activa de la org
  if (!targetPlan) {
    const { data: activeSub } = await supabaseAdmin
      .from("subscriptions")
      .select("plan_id, plans(id, slug)")
      .eq("organization_id", organizationId)
      .maybeSingle()
    if (activeSub?.plans) {
      const p = activeSub.plans as unknown as { id: string; slug: string | null }
      targetPlan = { id: p.id, slug: p.slug }
    }
  }

  // Fallback: plan Profesional (antes era el único PREMIUM)
  if (!targetPlan) {
    const { data } = await supabaseAdmin
      .from("plans")
      .select("id, slug")
      .eq("slug", "profesional")
      .maybeSingle()
    if (data) targetPlan = data
  }

  // Ultimo fallback: cualquier PREMIUM activo con mayor tier_order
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

  // --- PASO (a): Registrar el pago SIEMPRE, incluso si no hay plan ---
  // paid_at: usar date_approved si está, si no caer a now
  const paidAtRaw = payment.date_approved || payment.date_created
  const paidAt = paidAtRaw ? new Date(paidAtRaw) : new Date()
  const paidAtIso = isNaN(paidAt.getTime()) ? new Date().toISOString() : paidAt.toISOString()

  // Un pago aprobado hace mucho que nunca se registró no se acredita solo
  // (ver DIAS_MAX_PAGO_SIN_REGISTRAR).
  if (!options.permitirPagoAntiguo && !isNaN(paidAt.getTime())) {
    const diasDesdeElPago = (Date.now() - paidAt.getTime()) / (24 * 60 * 60 * 1000)
    if (diasDesdeElPago > DIAS_MAX_PAGO_SIN_REGISTRAR) {
      console.error(
        `[MP webhook] Payment ${paymentId} aprobado hace ${Math.floor(diasDesdeElPago)} días y sin registrar ` +
          `(org ${organizationId}): no se acredita solo. Reconciliar desde SuperAdmin → Pagos si corresponde.`
      )
      return {
        status: "SKIPPED",
        reason: "payment_too_old_manual_reconcile",
        organizationId,
      }
    }
  }

  // Necesitamos un subscription_id. Intentar obtener la existente o crearla.
  let subscriptionId: string | null = null
  const { data: existingSub } = await supabaseAdmin
    .from("subscriptions")
    .select("id, status, current_period_start, current_period_end, payment_provider, mercadopago_preapproval_id")
    .eq("organization_id", organizationId)
    .maybeSingle()

  subscriptionId = existingSub?.id ?? null

  // El taller ya se pasó a Creem y este cobro es de antes: un débito de la
  // adhesión que dejó, o un pago suelto aprobado antes de activar Creem que
  // recién se avisa. La plata entró y suma su período, pero el proveedor sigue
  // siendo Creem. (Si el débito es de una adhesión nueva, el cambio de
  // proveedor lo hace el aviso de la adhesión.)
  const adhesionDelPago = options.preApprovalId ?? preApprovalIdFromPayment(payment)
  const esDebitoAutomatico = !!adhesionDelPago || !!externalRefOverride
  const sigueEnCreem =
    existingSub?.payment_provider === "CREEM" &&
    existingSub.status === "ACTIVE" &&
    (esDebitoAutomatico ||
      (!!existingSub.current_period_start && paidAt < new Date(existingSub.current_period_start)))

  // Calcular período anticipadamente para guardarlo con el pago
  const billingPeriod = externalRef.billing_period || "MONTHLY"
  const periodMonths = billingPeriod === "YEARLY" ? 12 : 1
  const now = new Date()

  let periodStart = now
  if (
    existingSub?.status === "ACTIVE" &&
    existingSub.current_period_end &&
    new Date(existingSub.current_period_end) > now
  ) {
    periodStart = new Date(existingSub.current_period_end)
  }
  const periodEnd = sumarMeses(periodStart, periodMonths)

  // Registrar el pago como SUCCEEDED independientemente de si podemos activar la suscripción
  const { data: insertedPayment, error: payInsertError } = await supabaseAdmin
    .from("subscription_payments")
    .insert({
      subscription_id: subscriptionId,
      organization_id: organizationId,
      amount: payment.transaction_amount ?? 0,
      currency: payment.currency_id || "ARS",
      payment_provider: "MERCADOPAGO",
      provider_payment_id: String(paymentId),
      status: "SUCCEEDED",
      paid_at: paidAtIso,
      plan_name: targetPlan ? (targetPlan.slug ?? "Profesional") : null,
      period_start: periodStart.toISOString(),
      period_end: periodEnd.toISOString(),
    })
    .select("id")
    .single()

  if (payInsertError) {
    // 23505 = unique_violation contra subscription_payments_provider_payment_uniq
    // (migracion 305): otra notificacion concurrente del MISMO pago ya lo
    // registro. El SELECT de idempotencia de mas arriba no alcanza porque
    // MercadoPago manda varias notificaciones casi simultaneas y todas leen
    // antes de que alguna commitee.
    //
    // Se sale ACA, sin tocar la suscripcion. Es el punto exacto donde se
    // regalaba un mes: el calculo del periodo arranca desde current_period_end
    // cuando la suscripcion ya esta ACTIVE, asi que la notificacion duplicada
    // apilaba otro mes sobre un unico pago.
    if ((payInsertError as { code?: string }).code === "23505") {
      console.log(
        `[MP webhook] Payment ${paymentId} ya registrado por una notificacion concurrente - skip`
      )
      return {
        status: "SKIPPED",
        reason: "already_processed",
        organizationId,
      }
    }

    console.error(`[MP webhook] Error inserting subscription_payment for org ${organizationId} (payment ${paymentId}):`, payInsertError)
    throw payInsertError
  }

  const paymentRecordId = insertedPayment?.id ?? null

  // Si no hay plan, el pago queda registrado pero la suscripción no se activa
  if (!targetPlan) {
    console.error(
      `[MP webhook] No target plan found for payment ${paymentId}, ` +
      `org=${organizationId}, ref_plan_id=${externalRef.plan_id ?? "none"}, ` +
      `ref_plan_slug=${externalRef.plan_slug ?? "none"}. ` +
      `Pago registrado (id=${paymentRecordId}) pero suscripción NO activada.`
    )
    return {
      status: "SKIPPED",
      reason: "plan_not_found",
      organizationId,
      subscriptionPaymentId: paymentRecordId,
    }
  }

  // --- PASO (b): Activar/renovar la suscripción ---
  const premiumPlan = targetPlan

  console.log(
    `[MP webhook] Resolved plan: id=${targetPlan.id}, slug=${targetPlan.slug} ` +
    `for payment ${paymentId}, org=${organizationId}`
  )

  try {
    // Actualizar o crear suscripción
    const { error: subError } = await supabaseAdmin
      .from("subscriptions")
      .upsert(
        {
          organization_id: organizationId,
          plan_id: premiumPlan.id,
          status: "ACTIVE",
          billing_period: billingPeriod,
          payment_provider: sigueEnCreem ? "CREEM" : "MERCADOPAGO",
          mercadopago_payer_id: payment.payer?.id?.toString() || null,
          current_period_start: periodStart.toISOString(),
          current_period_end: periodEnd.toISOString(),
          cancel_at_period_end: false,
          canceled_at: null,
        },
        {
          onConflict: "organization_id",
        }
      )

    if (subError) {
      console.error(`[MP webhook] Error upserting subscription for org ${organizationId} (payment ${paymentId}):`, subError)
      throw subError
    }

    // Actualizar subscription_id en el pago si no lo teníamos
    if (!subscriptionId) {
      const { data: newSub } = await supabaseAdmin
        .from("subscriptions")
        .select("id")
        .eq("organization_id", organizationId)
        .single()
      if (newSub && paymentRecordId) {
        await supabaseAdmin
          .from("subscription_payments")
          .update({ subscription_id: newSub.id })
          .eq("id", paymentRecordId)
      }
    }
  } catch (subActivationError) {
    // PASO (b) falló con el pago ya registrado en PASO (a).
    //
    // Antes se dejaba el pago guardado, la suscripción en PAST_DUE y se
    // respondía 200: quien acababa de pagar quedaba bloqueado, y como el pago
    // ya figuraba registrado, cada reintento de MercadoPago salía por
    // already_processed. No lo arreglaba nadie.
    //
    // Ahora se deshace el registro del pago y se relanza el error: el webhook
    // responde 500, MercadoPago reintenta y la notificación se procesa entera
    // de nuevo. La suscripción no se toca (no se castiga a quien pagó), y a la
    // tercera falla sale el mail de alerta.
    console.error(
      `[MP webhook] Subscription activation failed for org ${organizationId} (payment ${paymentId}). ` +
      `Se deshace el registro del pago (id=${paymentRecordId}) para que el reintento lo procese completo.`,
      subActivationError
    )

    if (paymentRecordId) {
      const { error: undoError } = await supabaseAdmin
        .from("subscription_payments")
        .delete()
        .eq("id", paymentRecordId)
      if (undoError) {
        console.error(
          `[MP webhook] REVISAR A MANO: el pago ${paymentId} quedó registrado (id=${paymentRecordId}) ` +
          `sin activar la suscripción de la org ${organizationId} y no se pudo deshacer.`,
          undoError
        )
      }
    }

    throw subActivationError
  }

  console.log(`[MP webhook] MercadoPago payment ${paymentId} processed for org ${organizationId}`)

  // Con el pago ya aplicado se corta el otro cobro. Va fuera del try de arriba:
  // si falla, el pago queda y el aviso se marca para revisar.
  const unSoloCobro = await dejarUnSoloCobro(organizationId)
  const debitoSinIdentificar =
    sigueEnCreem && esDebitoAutomatico && existingSub?.mercadopago_preapproval_id !== adhesionDelPago
  if (debitoSinIdentificar) {
    console.error(
      `[MP webhook] REVISAR A MANO: la org ${organizationId} paga por Creem y MercadoPago le debitó ` +
        `el pago ${paymentId} por la adhesión ${adhesionDelPago ?? "desconocida"}, que no es la guardada.`
    )
  }

  return {
    status: "PROCESSED",
    organizationId,
    subscriptionPaymentId: paymentRecordId,
    ...(unSoloCobro && !debitoSinIdentificar
      ? {}
      : { reason: MOTIVO_DOS_COBROS, requiresManualReview: true }),
  }
}

/**
 * Id de la adhesión (preapproval) que generó un pago, si es un cobro del
 * débito automático. MercadoPago lo expone en distintos lugares según la
 * versión de la API, así que se miran todos.
 */
export function preApprovalIdFromPayment(payment: any): string | null {
  const candidates = [
    payment?.metadata?.preapproval_id,
    payment?.point_of_interaction?.transaction_data?.subscription_id,
    payment?.subscription_id,
  ]
  for (const c of candidates) {
    if (c != null && String(c).trim() !== "") return String(c).trim()
  }
  return null
}

async function resolveExternalRefFromPreApproval(
  payment: any,
  paymentId: string
): Promise<PaymentExternalRef | null> {
  const preApprovalId = preApprovalIdFromPayment(payment)
  if (!preApprovalId) return null

  const res = await fetch(`https://api.mercadopago.com/preapproval/${preApprovalId}`, {
    headers: { Authorization: `Bearer ${process.env.MERCADOPAGO_ACCESS_TOKEN}` },
  })

  if (res.ok) {
    const preApproval = await res.json()
    try {
      const ref = JSON.parse(preApproval?.external_reference || "{}") as PaymentExternalRef
      if (ref.organization_id) {
        console.log(
          `[MP webhook] Payment ${paymentId} resuelto por preapproval ${preApprovalId} → org ${ref.organization_id}`
        )
        await cancelarSiEsAdhesionReemplazada(preApproval, preApprovalId, ref.organization_id)
        return ref
      }
    } catch {
      console.error(
        `[MP webhook] Invalid external_reference in preapproval ${preApprovalId} (payment ${paymentId})`
      )
    }
  } else {
    console.error(
      `[MP webhook] Error fetching preapproval ${preApprovalId} (payment ${paymentId}):`,
      await res.text()
    )
  }

  // Último recurso: la adhesión vigente guardada en la suscripción.
  const { data: sub } = await supabaseAdmin
    .from("subscriptions")
    .select("organization_id, billing_period")
    .eq("mercadopago_preapproval_id", preApprovalId)
    .maybeSingle()

  if (sub?.organization_id) {
    console.log(
      `[MP webhook] Payment ${paymentId} resuelto por subscriptions.mercadopago_preapproval_id=${preApprovalId} → org ${sub.organization_id}`
    )
    return {
      organization_id: sub.organization_id,
      billing_period: sub.billing_period ?? undefined,
    }
  }

  if (!res.ok) {
    // Sin la API de MP ni registro propio no hay a quién imputarlo: que MP
    // reintente en vez de descartar el cobro.
    throw new Error(`MP API error fetching preapproval ${preApprovalId} for payment ${paymentId}`)
  }
  return null
}

export async function handlePreApprovalNotification(
  preApprovalId: string
): Promise<HandleResult> {
  if (!preApprovalId) {
    return { status: "SKIPPED", reason: "missing_preapproval_id" }
  }

  const response = await fetch(
    `https://api.mercadopago.com/preapproval/${preApprovalId}`,
    {
      headers: {
        Authorization: `Bearer ${process.env.MERCADOPAGO_ACCESS_TOKEN}`,
      },
    }
  )

  if (!response.ok) {
    const errText = await response.text()
    console.error(`[MP webhook] Error fetching preapproval ${preApprovalId}:`, errText)
    // Una adhesión que no existe no va a aparecer por reintentar.
    if (response.status === 404) {
      return { status: "SKIPPED", reason: "preapproval_not_found" }
    }
    // Cualquier otro error (MP caído, 429, token) se relanza: antes se
    // respondía 200 con SKIPPED, MercadoPago daba el aviso por entregado y el
    // alta o la baja de la adhesión se perdía sin dejar rastro.
    throw new Error(`MP API error fetching preapproval ${preApprovalId}: ${errText}`)
  }

  const preApproval = await response.json()

  let externalRef: {
    organization_id?: string
    plan_id?: string
    billing_period?: "MONTHLY" | "YEARLY"
  }
  try {
    externalRef = JSON.parse(preApproval.external_reference || "{}")
  } catch {
    return { status: "SKIPPED", reason: "invalid_external_reference" }
  }

  const organizationId = externalRef.organization_id
  if (!organizationId) return { status: "SKIPPED", reason: "missing_organization_id" }
  if (!(await organizationAcceptsBilling(organizationId))) {
    return { status: "SKIPPED", reason: "org_deleted_or_missing", organizationId }
  }

  const statusMap: Record<string, "ACTIVE" | "CANCELED" | "PAST_DUE"> = {
    authorized: "ACTIVE",
    paused: "PAST_DUE",
    cancelled: "CANCELED",
  }

  const status = statusMap[preApproval.status]

  // Un estado que no conocemos no se traduce a ACTIVE por default: activar una
  // suscripcion por un estado que no entendemos es regalar el plan pago.
  if (!status) {
    console.log(`[MP webhook] PreApproval ${preApprovalId} en estado ${preApproval.status} - sin accion`)
    return { status: "SKIPPED", reason: `preapproval_status_${preApproval.status}`, organizationId }
  }

  const { data: actual, error: actualError } = await supabaseAdmin
    .from("subscriptions")
    .select("id, status, payment_provider, mercadopago_preapproval_id, current_period_end, canceled_at")
    .eq("organization_id", organizationId)
    .maybeSingle()
  if (actualError) throw actualError

  // Una baja o pausa solo cuenta si es de la adhesion VIGENTE, la que quedo
  // guardada al autorizarse. La de cualquier otra —una vieja que el taller ya
  // reemplazo, una que ya se dio de baja, o una que nunca llego a autorizarse
  // y MercadoPago vence sola— no toca la suscripcion: sin esto, abandonar un
  // checkout de adhesion le cancelaba el plan a quien paga por link.
  // La alta de una adhesion nueva si pisa a la anterior.
  if (status !== "ACTIVE" && actual?.mercadopago_preapproval_id !== preApprovalId) {
    console.log(
      `[MP webhook] PreApproval ${preApprovalId} no es la vigente (${actual?.mercadopago_preapproval_id ?? "ninguna"}) - sin accion`
    )
    return { status: "SKIPPED", reason: "preapproval_no_vigente", organizationId }
  }

  // La suscripcion ya no se cobra por MercadoPago (el superadmin la paso a
  // pago manual y por eso dio de baja la adhesion): la baja no dice nada sobre
  // el plan. Solo se deja de guardar la adhesion.
  if (
    status !== "ACTIVE" &&
    actual?.payment_provider &&
    actual.payment_provider !== "MERCADOPAGO"
  ) {
    if (status === "CANCELED") {
      const { error: limpiarError } = await supabaseAdmin
        .from("subscriptions")
        .update({ ...SIN_ADHESION })
        .eq("id", actual.id)
        .eq("mercadopago_preapproval_id", preApprovalId)
      if (limpiarError) throw limpiarError
    }
    return { status: "SKIPPED", reason: "preapproval_de_otro_proveedor", organizationId }
  }

  // Aviso repetido de una adhesion que el taller ya cambio por Creem y que no se
  // pudo dar de baja: no vuelve a ser el proveedor, se reintenta la baja.
  if (
    status === "ACTIVE" &&
    actual?.status === "ACTIVE" &&
    actual.payment_provider === "CREEM" &&
    actual.mercadopago_preapproval_id === preApprovalId
  ) {
    const unSoloCobro = await dejarUnSoloCobro(organizationId)
    return {
      status: "SKIPPED",
      reason: unSoloCobro ? "preapproval_reemplazada_por_creem" : MOTIVO_DOS_COBROS,
      organizationId,
      ...(unSoloCobro ? {} : { requiresManualReview: true }),
    }
  }

  // Alta de una adhesion nueva con otra todavia guardada (cambio de plan, de
  // periodo o de tarjeta): la anterior se da de baja en MercadoPago ANTES de
  // guardar la nueva. Si no, las dos siguen debitando y "Cancelar" solo corta
  // la ultima.
  let adhesionAnteriorSinCancelar = false
  if (
    status === "ACTIVE" &&
    actual?.mercadopago_preapproval_id &&
    actual.mercadopago_preapproval_id !== preApprovalId
  ) {
    const baja = await cancelarPreApprovalEnMP(actual.mercadopago_preapproval_id)
    if (baja === "REINTENTAR") {
      // Falla transitoria: no se guarda la nueva todavia (se perderia el id de
      // la vieja) y se deja que MercadoPago reintente el aviso.
      throw new Error(
        `No se pudo cancelar la adhesion anterior ${actual.mercadopago_preapproval_id} ` +
          `al autorizar ${preApprovalId} (org ${organizationId})`
      )
    }
    if (baja === "RECHAZADA") {
      adhesionAnteriorSinCancelar = true
      console.error(
        `[MP webhook] REVISAR A MANO: MercadoPago rechazo la baja de la adhesion anterior ` +
          `${actual.mercadopago_preapproval_id} de la org ${organizationId}; puede seguir debitando.`
      )
    }
  }

  // La baja de la adhesion corta los cobros futuros, no lo ya pagado: con el
  // periodo vigente la suscripcion sigue ACTIVE hasta su fin, marcada para
  // cancelar (al vencer, hasValidAccess la pasa al plan Free).
  if (
    status === "CANCELED" &&
    actual?.status === "ACTIVE" &&
    actual.current_period_end &&
    new Date(actual.current_period_end) > new Date()
  ) {
    const { error: bajaError } = await supabaseAdmin
      .from("subscriptions")
      .update({
        cancel_at_period_end: true,
        canceled_at: actual.canceled_at ?? new Date().toISOString(),
        ...SIN_ADHESION,
      })
      .eq("id", actual.id)
      .eq("mercadopago_preapproval_id", preApprovalId)
    if (bajaError) throw bajaError
    console.log(`[MP webhook] PreApproval ${preApprovalId} cancelada: acceso hasta ${actual.current_period_end}`)
    return { status: "PROCESSED", organizationId }
  }

  // Baja sin periodo pago por delante (vencido, o sin primer cobro): no hay nada
  // que esperar, pasa al plan Free. Salvo que el superadmin la haya cancelado de
  // inmediato: ese bloqueo no lo levanta el aviso de MercadoPago, solo se deja
  // de guardar la adhesion.
  if (status === "CANCELED" && actual) {
    if (actual.status === "CANCELED") {
      const { error: limpiarError } = await supabaseAdmin
        .from("subscriptions")
        .update({ ...SIN_ADHESION })
        .eq("id", actual.id)
        .eq("mercadopago_preapproval_id", preApprovalId)
      if (limpiarError) throw limpiarError
    } else {
      await pasarAFreePorAviso(actual, { columna: "mercadopago_preapproval_id", valor: preApprovalId })
    }
    console.log(`[MP webhook] PreApproval ${preApprovalId} cancelada sin periodo pago por delante`)
    return { status: "PROCESSED", organizationId }
  }

  // Lo mismo con la pausa: el taller freno los cobros futuros, pero el periodo
  // que ya pago sigue siendo suyo. Al vencer corre la gracia de siempre y, si
  // no la reanudo, el barrido la pasa a PAST_DUE.
  if (
    status === "PAST_DUE" &&
    actual?.status === "ACTIVE" &&
    actual.current_period_end &&
    new Date(actual.current_period_end) > new Date()
  ) {
    console.log(`[MP webhook] PreApproval ${preApprovalId} pausada con periodo pago hasta ${actual.current_period_end} - sin accion`)
    return { status: "SKIPPED", reason: "preapproval_pausada_periodo_vigente", organizationId }
  }

  // Se escribe el plan de la adhesion: sin esto la organizacion queda ACTIVE
  // sobre el plan que tuviera antes — adhiere al Profesional y sigue con los
  // limites del Free.
  //
  // NO se escribe current_period_start/end: el periodo lo fija el primer cobro,
  // que llega como subscription_authorized_payment. El guard de la Task 4 cubre
  // la adhesion cuyo cobro nunca llega.
  const { error: updateError } = await supabaseAdmin
    .from("subscriptions")
    .update({
      status,
      plan_id: externalRef.plan_id ?? undefined,
      billing_period: externalRef.billing_period ?? undefined,
      payment_provider: "MERCADOPAGO",
      mercadopago_preapproval_id: preApprovalId,
      // Cuándo se autorizó la adhesión vigente: desde ahí corre la gracia del
      // primer cobro en el barrido diario, y solo cuentan los pagos posteriores.
      // Un aviso repetido de la misma adhesión no lo mueve.
      ...(status === "ACTIVE" && actual?.mercadopago_preapproval_id !== preApprovalId
        ? { mercadopago_preapproval_at: new Date().toISOString() }
        : {}),
      // Volver a adherir deja sin efecto una cancelacion pendiente.
      ...(status === "ACTIVE" ? { cancel_at_period_end: false, canceled_at: null } : {}),
    })
    .eq("organization_id", organizationId)
  if (updateError) throw updateError

  console.log(`[MP webhook] PreApproval ${preApprovalId} updated to ${status}`)

  // Si venia pagando por Creem, esa suscripcion se da de baja: si no, le cobran
  // las dos.
  const unSoloCobro = status === "ACTIVE" ? await dejarUnSoloCobro(organizationId) : true
  const motivo = adhesionAnteriorSinCancelar
    ? "adhesion_anterior_sin_cancelar"
    : unSoloCobro ? null : MOTIVO_DOS_COBROS
  return {
    status: "PROCESSED",
    organizationId,
    ...(motivo ? { reason: motivo, requiresManualReview: true } : {}),
  }
}

/** Campos que dejan a la suscripcion sin adhesion al debito automatico. */
const SIN_ADHESION = {
  mercadopago_preapproval_id: null,
  mercadopago_preapproval_at: null,
} as const

/**
 * Da de baja una adhesion en MercadoPago.
 *
 *  - "CANCELADA": quedo cancelada (o ya lo estaba, o no existe).
 *  - "REINTENTAR": falla transitoria (red, 5xx, 429).
 *  - "RECHAZADA": MercadoPago no la acepta y reintentar no cambia nada.
 */
async function cancelarPreApprovalEnMP(
  preApprovalId: string
): Promise<"CANCELADA" | "REINTENTAR" | "RECHAZADA"> {
  let res: Response
  try {
    res = await fetch(`https://api.mercadopago.com/preapproval/${preApprovalId}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${process.env.MERCADOPAGO_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ status: "cancelled" }),
    })
  } catch (err) {
    console.error(`[MP webhook] Error de red cancelando la adhesion ${preApprovalId}:`, err)
    return "REINTENTAR"
  }

  if (res.ok || res.status === 404) return "CANCELADA"

  const errText = await res.text()
  console.error(`[MP webhook] MercadoPago no cancelo la adhesion ${preApprovalId} (${res.status}):`, errText)
  if (res.status >= 500 || res.status === 429) return "REINTENTAR"

  // Un 4xx puede ser "ya esta cancelada": se confirma leyendola.
  try {
    const actual = await fetch(`https://api.mercadopago.com/preapproval/${preApprovalId}`, {
      headers: { Authorization: `Bearer ${process.env.MERCADOPAGO_ACCESS_TOKEN}` },
    })
    if (actual.ok) {
      const data = await actual.json()
      if (data?.status === "cancelled") return "CANCELADA"
    }
  } catch {
    // se informa como rechazada
  }
  return "RECHAZADA"
}

/**
 * Un cobro que sale de una adhesion que el taller ya reemplazo por otra: la
 * vieja se da de baja para que no vuelva a debitar. El pago en si se acredita
 * igual (la plata entro), pero no se repite.
 *
 * Es el arreglo hacia atras de las adhesiones duplicadas que ya existen: las
 * que se reemplacen de ahora en mas se cancelan al autorizar la nueva.
 *
 * Solo actua cuando la adhesion que cobro es claramente ANTERIOR a la vigente
 * (se creo antes de que la vigente se autorizara). Ante la duda no cancela
 * nada. Nunca lanza: un fallo aca no puede frenar el registro del pago.
 */
async function cancelarSiEsAdhesionReemplazada(
  preApproval: any,
  preApprovalId: string,
  organizationId: string
): Promise<void> {
  try {
    if (preApproval?.status === "cancelled") return

    const { data: sub } = await supabaseAdmin
      .from("subscriptions")
      .select("mercadopago_preapproval_id, mercadopago_preapproval_at")
      .eq("organization_id", organizationId)
      .maybeSingle()

    const vigente = sub?.mercadopago_preapproval_id
    if (!vigente || vigente === preApprovalId) return

    const creada = preApproval?.date_created ? new Date(preApproval.date_created).getTime() : NaN
    const vigenteDesde = sub?.mercadopago_preapproval_at
      ? new Date(sub.mercadopago_preapproval_at).getTime()
      : NaN
    if (isNaN(creada) || isNaN(vigenteDesde) || creada >= vigenteDesde) return

    const baja = await cancelarPreApprovalEnMP(preApprovalId)
    if (baja === "CANCELADA") {
      console.warn(
        `[MP webhook] Adhesion ${preApprovalId} de la org ${organizationId} seguia cobrando despues de ` +
          `ser reemplazada por ${vigente}: se dio de baja en MercadoPago.`
      )
    } else {
      console.error(
        `[MP webhook] REVISAR A MANO: la adhesion reemplazada ${preApprovalId} de la org ${organizationId} ` +
          `sigue activa en MercadoPago (${baja}).`
      )
    }
  } catch (err) {
    console.error(`[MP webhook] Error revisando la adhesion ${preApprovalId}:`, err)
  }
}

/**
 * Procesa una notificación `subscription_authorized_payment` (cobro recurrente
 * de una suscripción/preapproval).
 *
 * Por qué un handler separado: el `data.id` de este evento NO es un payment id
 * de `/v1/payments`, es un `authorized_payment` id que vive bajo el preapproval.
 * Antes mandábamos ese id a `handlePaymentNotification`, que hacía
 * `GET /v1/payments/{id}` y devolvía 404 → throw → webhook 500 → MP reintenta
 * 3x → suscripción nunca se renovaba sola.
 *
 * Flujo correcto:
 *   1. GET /authorized_payments/{id} → trae { payment: { id }, preapproval_id, status }
 *   2. Si status != "processed" (ej. "scheduled" / "recycling" / "rejected"),
 *      no hay nada que aplicar todavía
 *   3. GET /preapproval/{preapproval_id} → trae external_reference con
 *      organization_id / plan_id / plan_slug / billing_period (el payment hijo
 *      no carga external_reference)
 *   4. Delegar en handlePaymentNotification(realPaymentId, externalRef) para
 *      reusar idempotencia + activación/renovación.
 */
export async function handleAuthorizedPaymentNotification(
  authorizedPaymentId: string
): Promise<HandleResult> {
  if (!authorizedPaymentId) {
    return { status: "SKIPPED", reason: "missing_authorized_payment_id" }
  }

  const response = await fetch(
    `https://api.mercadopago.com/authorized_payments/${authorizedPaymentId}`,
    {
      headers: {
        Authorization: `Bearer ${process.env.MERCADOPAGO_ACCESS_TOKEN}`,
      },
    }
  )

  if (!response.ok) {
    const errText = await response.text()
    console.error(
      `[MP webhook] Error fetching authorized_payment ${authorizedPaymentId}:`,
      errText
    )
    throw new Error(
      `MP API error fetching authorized_payment ${authorizedPaymentId}: ${errText}`
    )
  }

  const authPayment = await response.json()

  // status posibles: scheduled | processed | recycling | rejected | cancelled.
  // Sólo "processed" significa que el cobro se concretó. El resto son ruido o
  // intentos fallidos que MP va a reintentar por su cuenta.
  if (authPayment.status !== "processed") {
    console.log(
      `[MP webhook] authorized_payment ${authorizedPaymentId} status=${authPayment.status} - ignorando`
    )
    return {
      status: "SKIPPED",
      reason: `authorized_payment_status_${authPayment.status}`,
    }
  }

  const realPaymentId = authPayment.payment?.id
  const preApprovalId = authPayment.preapproval_id

  if (!realPaymentId) {
    console.error(
      `[MP webhook] authorized_payment ${authorizedPaymentId} processed pero sin payment.id`
    )
    return {
      status: "SKIPPED",
      reason: "missing_payment_id_in_authorized_payment",
    }
  }

  if (!preApprovalId) {
    console.error(
      `[MP webhook] authorized_payment ${authorizedPaymentId} sin preapproval_id`
    )
    return { status: "SKIPPED", reason: "missing_preapproval_id" }
  }

  // El payment generado por una suscripción no carga external_reference,
  // por eso vamos al preapproval padre a buscarlo.
  const preApprovalRes = await fetch(
    `https://api.mercadopago.com/preapproval/${preApprovalId}`,
    {
      headers: {
        Authorization: `Bearer ${process.env.MERCADOPAGO_ACCESS_TOKEN}`,
      },
    }
  )

  if (!preApprovalRes.ok) {
    const errText = await preApprovalRes.text()
    console.error(
      `[MP webhook] Error fetching preapproval ${preApprovalId} (authorized_payment ${authorizedPaymentId}):`,
      errText
    )
    throw new Error(
      `MP API error fetching preapproval ${preApprovalId}: ${errText}`
    )
  }

  const preApproval = await preApprovalRes.json()

  let externalRef: PaymentExternalRef
  try {
    externalRef = JSON.parse(preApproval.external_reference || "{}")
  } catch {
    console.error(
      `[MP webhook] Invalid external_reference in preapproval ${preApprovalId}:`,
      preApproval.external_reference
    )
    return { status: "SKIPPED", reason: "invalid_external_reference" }
  }

  if (!externalRef.organization_id) {
    console.error(
      `[MP webhook] preapproval ${preApprovalId} sin organization_id en external_reference`
    )
    return { status: "SKIPPED", reason: "missing_organization_id" }
  }

  await cancelarSiEsAdhesionReemplazada(
    preApproval,
    String(preApprovalId),
    externalRef.organization_id
  )

  // Reusar handlePaymentNotification con el payment id real + external_ref
  // del preapproval. Idempotencia se mantiene: registra por provider_payment_id
  // y si ya existe, salta.
  return await handlePaymentNotification(String(realPaymentId), externalRef, {
    preApprovalId: String(preApprovalId),
  })
}

/**
 * Procesa una notificación IPN `merchant_order`.
 *
 * La merchant_order agrupa los pagos de una preferencia. Es redundante con el
 * topic=payment (que trae el paymentId directo), pero la procesamos por si
 * llega antes o si el topic=payment no llegara: buscamos la orden y delegamos
 * cada pago a handlePaymentNotification, que es idempotente y valida `approved`.
 *
 * Como en el resto del flujo IPN, la confianza viene del fetch autenticado a la
 * API de MP (con nuestro access token), no de la firma.
 */
export async function handleMerchantOrderNotification(
  merchantOrderId: string
): Promise<HandleResult> {
  if (!merchantOrderId) {
    return { status: "SKIPPED", reason: "missing_merchant_order_id" }
  }

  const response = await fetch(
    `https://api.mercadopago.com/merchant_orders/${merchantOrderId}`,
    {
      headers: {
        Authorization: `Bearer ${process.env.MERCADOPAGO_ACCESS_TOKEN}`,
      },
    }
  )

  if (!response.ok) {
    const errText = await response.text()
    console.error(
      `[MP webhook] Error fetching merchant_order ${merchantOrderId}:`,
      errText
    )
    throw new Error(
      `MP API error fetching merchant_order ${merchantOrderId}: ${errText}`
    )
  }

  const order = await response.json()
  const payments: Array<{ id: string | number }> = Array.isArray(order?.payments)
    ? order.payments
    : []

  if (payments.length === 0) {
    return { status: "SKIPPED", reason: "merchant_order_no_payments" }
  }

  // Delegamos cada pago al handler de pagos (idempotente + valida approved).
  // Devolvemos el último PROCESSED si lo hubo, si no el último resultado.
  let result: HandleResult = {
    status: "SKIPPED",
    reason: "merchant_order_no_processable_payments",
  }
  for (const p of payments) {
    const r = await handlePaymentNotification(String(p.id))
    if (r.status === "PROCESSED") result = r
    else if (result.status !== "PROCESSED") result = r
  }
  return result
}

// GET para verificación de webhook (algunos proveedores lo requieren)
export async function GET() {
  return NextResponse.json({ status: "ok" })
}
