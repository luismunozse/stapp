/**
 * Integración con Creem (Merchant of Record) para cobro internacional en USD.
 *
 * MercadoPago cubre Argentina (ARS); Creem cubre el resto del mundo. Creem es
 * MoR: se encarga de impuestos/IVA globales, tarjetas internacionales y FX.
 *
 * Docs: https://docs.creem.io
 *  - Checkout: POST /v1/checkouts (header x-api-key) -> { checkout_url }
 *  - Webhooks: firma HMAC-SHA256 del raw body, hex, en header `creem-signature`.
 *  - Env: key `creem_test_*` = sandbox, `creem_*` = producción.
 */
import crypto from "crypto"

function getApiKey(): string {
  const key = process.env.CREEM_API_KEY
  if (!key) throw new Error("CREEM_API_KEY not configured")
  return key
}

/** La base URL se deduce del prefijo de la key (test vs prod), como recomienda Creem. */
function getBaseUrl(): string {
  const key = process.env.CREEM_API_KEY || ""
  return key.startsWith("creem_test_")
    ? "https://test-api.creem.io/v1"
    : "https://api.creem.io/v1"
}

export interface CreemCheckoutParams {
  productId: string
  /** Idempotencia + correlación con nuestro lado. */
  requestId?: string
  email?: string | null
  successUrl: string
  /** Lo recuperamos en el webhook: organization_id, plan_id, etc. */
  metadata?: Record<string, string>
}

export interface CreemCheckoutResult {
  checkoutId?: string
  checkoutUrl: string
}

export async function createCreemCheckout(
  params: CreemCheckoutParams
): Promise<CreemCheckoutResult> {
  const res = await fetch(`${getBaseUrl()}/checkouts`, {
    method: "POST",
    headers: {
      "x-api-key": getApiKey(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      product_id: params.productId,
      request_id: params.requestId,
      success_url: params.successUrl,
      ...(params.email ? { customer: { email: params.email } } : {}),
      ...(params.metadata ? { metadata: params.metadata } : {}),
    }),
  })

  if (!res.ok) {
    const errText = await res.text()
    throw new Error(`Creem checkout error (${res.status}): ${errText.slice(0, 500)}`)
  }

  const data = await res.json()
  const checkoutUrl = data?.checkout_url
  if (!checkoutUrl) {
    throw new Error(`Creem checkout sin checkout_url: ${JSON.stringify(data).slice(0, 300)}`)
  }
  return { checkoutId: data?.id, checkoutUrl }
}

/** Corre dentro de los webhooks de pago: sin tope, Creem colgado los deja sin responder. */
const TIMEOUT_BAJA_MS = 10_000

/** La consulta de alta va antes de la baja y Creem espera 15 s la respuesta del webhook. */
const TIMEOUT_CONSULTA_MS = 4_000

/** `null` si Creem no la conoce (los ids que quedaron del sandbox). */
async function leerSuscripcionDeCreem(
  subscriptionId: string,
  timeoutMs: number
): Promise<{ status?: string; canceled_at?: string | null; created_at?: string } | null> {
  const res = await fetch(
    `${getBaseUrl()}/subscriptions?subscription_id=${encodeURIComponent(subscriptionId)}`,
    { headers: { "x-api-key": getApiKey() }, signal: AbortSignal.timeout(timeoutMs) }
  )
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Creem subscription error (${res.status})`)
  return res.json()
}

/** Cuándo se creó la suscripción. `null` si Creem no la conoce; lanza si no se pudo saber. */
export async function fechaDeAltaEnCreem(subscriptionId: string): Promise<Date | null> {
  const sub = await leerSuscripcionDeCreem(subscriptionId, TIMEOUT_CONSULTA_MS)
  if (!sub) return null
  const alta = new Date(sub.created_at ?? NaN)
  if (isNaN(alta.getTime())) throw new Error(`Creem no informó el alta de ${subscriptionId}`)
  return alta
}

/**
 * Cancela la suscripción en Creem.
 *
 *  - "scheduled": al final del período, igual criterio que MP/Rebill. Es la baja
 *    que pide el taller, que conserva el acceso que ya pagó.
 *  - "immediate": en el momento. Es para una suscripción reemplazada por otro
 *    cobro: el acceso ya lo da el nuevo, y es la única que Creem documenta como
 *    "no further charges" (una impaga puede seguir reintentando la tarjeta).
 *
 * Un 404 cuenta como cancelada: la key real no conoce los ids que quedaron del
 * sandbox, y no hay nada que cortar. Es el único rechazo que se toma así.
 */
export async function cancelCreemSubscription(
  subscriptionId: string,
  mode: "scheduled" | "immediate" = "scheduled"
): Promise<void> {
  const res = await fetch(`${getBaseUrl()}/subscriptions/${subscriptionId}/cancel`, {
    method: "POST",
    headers: {
      "x-api-key": getApiKey(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(mode === "immediate" ? { mode } : { mode, onExecute: "cancel" }),
    signal: AbortSignal.timeout(TIMEOUT_BAJA_MS),
  })

  if (res.status === 404) {
    console.warn(`[creem] La suscripción ${subscriptionId} no existe en Creem: se toma como cancelada`)
    return
  }

  if (!res.ok) {
    // Reintento tras fallo parcial (Creem canceló pero nuestra base no llegó a
    // actualizarse): si la suscripción ya está cancelada o agendada para
    // cancelar, el rechazo no es un error real.
    if (await isCreemSubscriptionEnding(subscriptionId)) return
    const errText = await res.text()
    throw new Error(`Creem cancel error (${res.status}): ${errText.slice(0, 500)}`)
  }
}

async function isCreemSubscriptionEnding(subscriptionId: string): Promise<boolean> {
  try {
    const sub = await leerSuscripcionDeCreem(subscriptionId, TIMEOUT_BAJA_MS)
    return (
      sub?.status === "canceled" ||
      sub?.status === "scheduled_cancel" ||
      Boolean(sub?.canceled_at)
    )
  } catch {
    return false
  }
}

/**
 * Verifica la firma del webhook de Creem.
 *
 * HMAC-SHA256(rawBody, secret) en hex, comparado con el header `creem-signature`.
 * Usa comparación de tiempo constante para no filtrar info por timing.
 */
export function verifyCreemSignature(
  rawBody: string,
  signature: string | null
): boolean {
  const secret = process.env.CREEM_WEBHOOK_SECRET
  if (!secret) {
    // Fail-closed en producción (igual criterio que MP): sin secret no aceptamos.
    if (process.env.NODE_ENV === "production") {
      console.error("[creem-webhook] CRITICAL: CREEM_WEBHOOK_SECRET no configurado en producción")
      return false
    }
    console.warn("[creem-webhook] CREEM_WEBHOOK_SECRET no configurado - aceptando sin verificar (solo dev)")
    return true
  }
  if (!signature) return false

  const computed = crypto.createHmac("sha256", secret).update(rawBody).digest("hex")

  // timingSafeEqual exige buffers del mismo largo.
  const a = Buffer.from(computed, "utf8")
  const b = Buffer.from(signature, "utf8")
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}
