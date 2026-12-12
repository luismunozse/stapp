/**
 * Sandbox de Creem vs. producción.
 *
 * Creem firma los webhooks de sandbox igual que los reales, y un checkout creado
 * con una key `creem_test_*` se paga con tarjeta de prueba. Si eso llega a
 * producción, una organización real queda con el plan activo sin haber pagado
 * (pasó: una suscripción de sandbox renovó un plan real durante meses).
 *
 * Los deploys de preview y el desarrollo local siguen aceptando sandbox: es
 * donde se prueba la integración.
 */

/** true solo en el deploy de producción (no en previews ni en local). */
export function isProductionDeployment(): boolean {
  const vercelEnv = process.env.VERCEL_ENV
  if (vercelEnv) return vercelEnv === "production"
  return process.env.NODE_ENV === "production"
}

/** La key configurada es de sandbox. */
export function isCreemTestKey(): boolean {
  return (process.env.CREEM_API_KEY || "").startsWith("creem_test_")
}

/** El evento del webhook viene del sandbox de Creem (`object.mode === "test"`). */
export function isCreemTestEvent(body: unknown): boolean {
  const mode = (body as { object?: { mode?: unknown } } | null)?.object?.mode
  return mode === "test" || mode === "sandbox"
}

/**
 * El evento declara que es de modo real.
 *
 * En producción se procesa SOLO lo que dice ser real (lista blanca). Filtrar
 * por `mode === "test"` dejaba pasar cualquier evento sin `mode`, o con un
 * valor que Creem agregue mañana: lo desconocido activaba planes. Creem
 * documenta `test | prod | sandbox`; "live" se acepta por si lo renombran.
 */
export function isCreemLiveEvent(body: unknown): boolean {
  const mode = (body as { object?: { mode?: unknown } } | null)?.object?.mode
  return mode === "prod" || mode === "live"
}

/**
 * Se puede ofrecer el checkout de Creem: hay key y secreto del webhook, y en
 * producción la key es real. Sin esto el modal no muestra la opción en USD:
 * ofrecerla y que el checkout falle (o que el pago no llegue nunca a activar
 * el plan por falta de secreto) es peor que no ofrecerla.
 */
export function isCreemCheckoutEnabled(): boolean {
  if (!process.env.CREEM_API_KEY || !process.env.CREEM_WEBHOOK_SECRET) return false
  if (isProductionDeployment() && isCreemTestKey()) return false
  return true
}
