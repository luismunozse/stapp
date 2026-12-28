import { supabaseAdmin } from "@/lib/supabase"
import { cancelPreApproval, getPreApproval } from "@/lib/mercadopago"
import { cancelCreemSubscription } from "@/lib/creem"

export type CancelResult =
  | { ok: true; canceled: string[]; skipped: boolean }
  | { ok: false; failed: string[]; canceled: string[] }

type ProveedorDeCobro = "MERCADOPAGO" | "CREEM"

/**
 * Un reintento después de un fallo parcial vuelve a llamar al proveedor que ya
 * canceló. Ese rechazo no es un error real. Heurística sobre el mensaje: el
 * texto exacto de MercadoPago se confirma en la prueba manual con un
 * taller de prueba; si no matchea, el resultado es un 502 reintentable.
 */
/**
 * El SDK de MercadoPago rechaza con el cuerpo JSON parseado (objeto plano, no
 * Error), así que el texto se arma desde message/error/cause (y sus message
 * anidados) con JSON.stringify como último recurso.
 */
function errorText(err: unknown): string {
  if (typeof err === "string") return err
  if (err instanceof Error) {
    return [err.message, err.cause ? errorText(err.cause) : ""].join(" ")
  }
  if (err && typeof err === "object") {
    const o = err as Record<string, unknown>
    const parts = [o.message, o.error, o.cause]
      .filter((v) => v !== undefined && v !== null)
      .map((v) => (typeof v === "object" ? errorText(v) : String(v)))
    if (parts.length > 0) return parts.join(" ")
    try {
      return JSON.stringify(err)
    } catch {
      return ""
    }
  }
  return String(err)
}

export function isAlreadyCanceledError(err: unknown): boolean {
  const msg = errorText(err)
  return /(already|ya)\s+(is\s+|est[aá]\s+)?cancel/i.test(msg) || /cannot (modify|update).*cancel/i.test(msg)
}

/**
 * El texto del rechazo no es una base confiable (cada proveedor lo redacta a su
 * manera). Si el error no se reconoce, se pregunta al proveedor el estado real:
 * si ya está cancelada, el reintento tras un fallo parcial es un éxito. Si la
 * consulta también falla, se conserva el fallo original (nunca se asume éxito).
 * Mismo criterio que `isCreemSubscriptionEnding` en lib/creem.ts.
 */
const CANCELED_STATUSES = new Set(["cancelled", "canceled"])

async function providerStatusIsCanceled(
  proveedor: ProveedorDeCobro,
  getStatus: () => Promise<{ status?: unknown } | null | undefined>
): Promise<boolean> {
  try {
    const current = await getStatus()
    const status = typeof current?.status === "string" ? current.status.toLowerCase() : ""
    return CANCELED_STATUSES.has(status)
  } catch (err) {
    console.error(`[suscripciones] no se pudo consultar el estado en ${proveedor}:`, err)
    return false
  }
}

/** Pide la baja y dice si quedó hecha ("ya cancelada" cuenta como hecha). Nunca lanza. */
async function intentarBaja(
  proveedor: ProveedorDeCobro,
  cancelar: () => Promise<unknown>,
  estado?: () => Promise<{ status?: unknown } | null | undefined>
): Promise<boolean> {
  try {
    await cancelar()
    return true
  } catch (err) {
    if (isAlreadyCanceledError(err) || (estado && (await providerStatusIsCanceled(proveedor, estado)))) {
      return true
    }
    console.error(`[suscripciones] error cancelando en ${proveedor}:`, err)
    return false
  }
}

export const darDeBajaEnMercadoPago = (preapprovalId: string) =>
  intentarBaja("MERCADOPAGO", () => cancelPreApproval(preapprovalId), () => getPreApproval(preapprovalId))

export const darDeBajaEnCreem = (subscriptionId: string) =>
  intentarBaja("CREEM", () => cancelCreemSubscription(subscriptionId))

/** Baja en el momento: la suscripción ya fue reemplazada por otro cobro. */
export const cortarEnCreem = (subscriptionId: string) =>
  intentarBaja("CREEM", () => cancelCreemSubscription(subscriptionId, "immediate"))

/**
 * Cancela en cada proveedor que tenga id. Aísla fallos (un id viejo de un
 * proveedor no frena al que cobra) y es idempotente por el lado del proveedor.
 * NO usa `subscriptions.canceled_at` para saltearse proveedores: si quedó
 * anotado y el débito sigue vivo, saltearlo seguiría cobrando a una org eliminada.
 *
 * Solo MercadoPago y Creem. Rebill nunca cobró y sus columnas (migración 081)
 * no existen en producción: pedirlas acá hacía fallar la lectura entera, y con
 * ella renovar, cancelar, archivar y eliminar la cuenta.
 */
async function cancelarEnProveedores(organizationId: string): Promise<CancelResult> {
  const { data: sub, error } = await supabaseAdmin
    .from("subscriptions")
    .select("mercadopago_preapproval_id, creem_subscription_id")
    .eq("organization_id", organizationId)
    .maybeSingle()

  if (error) {
    console.error(`[suscripciones] ${organizationId}: no se pudo leer la suscripción para cancelar el débito:`, error)
    return { ok: false, failed: ["DB"], canceled: [] }
  }
  if (!sub) return { ok: true, canceled: [], skipped: true }

  const bajas: { proveedor: ProveedorDeCobro; id: string | null; baja: (id: string) => Promise<boolean> }[] = [
    { proveedor: "MERCADOPAGO", id: sub.mercadopago_preapproval_id, baja: darDeBajaEnMercadoPago },
    { proveedor: "CREEM", id: sub.creem_subscription_id, baja: darDeBajaEnCreem },
  ]

  const canceled: string[] = []
  const failed: string[] = []
  for (const { proveedor, id, baja } of bajas) {
    if (!id) continue
    if (await baja(id)) canceled.push(proveedor)
    else failed.push(proveedor)
  }

  return failed.length > 0 ? { ok: false, failed, canceled } : { ok: true, canceled, skipped: false }
}

/** Baja en todos los proveedores: la organización se elimina. */
export async function cancelOrganizationSubscriptions(organizationId: string): Promise<CancelResult> {
  return cancelarEnProveedores(organizationId)
}

/**
 * Corta el débito automático antes de una acción del panel superadmin
 * (cancelar, renovar a mano, activar en masa): sin esto el proveedor sigue
 * debitando y su webhook revive o extiende la suscripción.
 */
export async function cancelarCobroRecurrente(organizationId: string): Promise<CancelResult> {
  return cancelarEnProveedores(organizationId)
}

const NOMBRE_PROVEEDOR: Record<string, string> = {
  MERCADOPAGO: "MercadoPago",
  CREEM: "Creem",
}

/** Motivo para mostrarle al superadmin cuando `cancelarCobroRecurrente` falla. */
export function motivoDeBajaFallida(failed: string[]): string {
  const nombres = failed.map((p) => NOMBRE_PROVEEDOR[p]).filter(Boolean)
  return nombres.length > 0
    ? `No se pudo cancelar el débito automático en ${nombres.join(" y ")}.`
    : "No se pudo leer la suscripción para cancelar el débito automático."
}
