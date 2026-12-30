import { supabaseAdmin } from "@/lib/supabase"
import { DIAS_GRACIA_PAGO_UNICO } from "@/lib/subscriptions/sweep-rules"

/**
 * Una suscripción cancelada termina en el plan Free, no bloqueada: es lo que
 * prometen los precios y la ayuda ("tu cuenta pasa al plan Free y mantenés
 * todos tus datos").
 *
 * El status CANCELED queda solo para la cancelación inmediata del superadmin,
 * que sí corta el acceso.
 */

/** Id del plan Free activo. Lanza si no está: sin él no se puede dar de baja. */
export async function idDelPlanFree(): Promise<string> {
  const { data, error } = await supabaseAdmin
    .from("plans")
    .select("id")
    .eq("slug", "free")
    .eq("activo", true)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error("No hay un plan Free activo")
  return data.id
}

/**
 * Cómo queda la fila al pasar a Free. Sin proveedor ni período, como cualquier
 * taller que nunca pagó. `canceled_at` no se toca: es la única marca de que
 * fue una baja (métricas y campañas del superadmin).
 */
export function camposDeBajaAFree(planFreeId: string, ahoraIso: string) {
  return {
    plan_id: planFreeId,
    status: "ACTIVE" as const,
    payment_provider: null,
    billing_period: null,
    current_period_end: null,
    cancel_at_period_end: false,
    mercadopago_preapproval_id: null,
    mercadopago_preapproval_at: null,
    updated_at: ahoraIso,
  }
}

/**
 * Pasa a Free por un aviso de baja del proveedor, cuando ya no queda período
 * pago por delante.
 *
 * `vigente` es el filtro que ata la fila al aviso (la adhesión o el proveedor).
 * Si entre la lectura y la escritura entró un pago, o el superadmin la canceló,
 * no se toca y lanza: el proveedor reintenta y el aviso se resuelve con los
 * datos nuevos.
 */
export async function pasarAFreePorAviso(
  sub: { id: string; canceled_at: string | null },
  vigente: { columna: "mercadopago_preapproval_id" | "payment_provider"; valor: string }
): Promise<void> {
  const ahoraIso = new Date().toISOString()
  const { data, error } = await supabaseAdmin
    .from("subscriptions")
    .update({
      ...camposDeBajaAFree(await idDelPlanFree(), ahoraIso),
      canceled_at: sub.canceled_at ?? ahoraIso,
    })
    .eq("id", sub.id)
    .eq(vigente.columna, vigente.valor)
    .neq("status", "CANCELED")
    // Un pago que entró recién la deja ACTIVE con fecha futura: es lo único que se protege.
    .or(`status.neq.ACTIVE,current_period_end.is.null,current_period_end.lte.${ahoraIso}`)
    .select("id")
  if (error) throw error
  if (Array.isArray(data) && data.length === 0) {
    throw new Error(`La suscripción ${sub.id} cambió mientras se procesaba la baja`)
  }
}

/**
 * Pasa a Free un pago único que venció y no se renovó en su margen. Lo usan el
 * barrido diario y el control de acceso: el que llega primero lo cambia y lo
 * anota.
 *
 * Devuelve false si no tocó nada: entre la lectura y la escritura pagó, activó
 * el débito automático o ya lo había pasado el otro proceso.
 */
export async function pasarAFreePagoUnico(
  sub: { id: string; organizationId: string; planId: string; currentPeriodEnd: string | null },
  opciones: { ahora: Date; origen: "cron" | "acceso"; planFreeId?: string }
): Promise<boolean> {
  const ahoraIso = opciones.ahora.toISOString()
  const vencidaAntesDe = new Date(opciones.ahora.getTime() - DIAS_GRACIA_PAGO_UNICO * 86_400_000).toISOString()
  const planFreeId = opciones.planFreeId ?? (await idDelPlanFree())

  const { data, error } = await supabaseAdmin
    .from("subscriptions")
    .update({ ...camposDeBajaAFree(planFreeId, ahoraIso), canceled_at: ahoraIso })
    .eq("id", sub.id)
    .eq("status", "ACTIVE")
    .eq("payment_provider", "MERCADOPAGO")
    .is("mercadopago_preapproval_id", null)
    .lte("current_period_end", vencidaAntesDe)
    .select("id")
  if (error) throw error
  if (!data?.length) return false

  const { error: historyError } = await supabaseAdmin.from("subscription_history").insert({
    subscription_id: sub.id,
    organization_id: sub.organizationId,
    action: "DOWNGRADED",
    previous_status: "ACTIVE",
    new_status: "ACTIVE",
    details: {
      reason: "pago_unico_vencido",
      origen: opciones.origen,
      previous_plan_id: sub.planId,
      new_plan_id: planFreeId,
      expired_at: sub.currentPeriodEnd,
      grace_days: DIAS_GRACIA_PAGO_UNICO,
    },
    performed_by: opciones.origen === "cron" ? "system:cron" : "system:acceso",
  })
  if (historyError) console.error(`[suscripciones] ${sub.id} pasó a Free pero no quedó en el historial:`, historyError)
  return true
}
