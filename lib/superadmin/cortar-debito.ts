import { supabaseAdmin } from "@/lib/supabase"
import { cancelarCobroRecurrente, motivoDeBajaFallida } from "@/lib/account-deletion/cancel-subscriptions"

export type DebitoCortado = { ok: true; canceled: string[] } | { ok: false; motivo: string }

/**
 * Corta el débito automático antes de archivar un taller desde superadmin. Sin esto el
 * taller queda sin acceso y MercadoPago o Creem le siguen cobrando.
 *
 * Con `ok: false` no hay que archivar: el débito sigue vivo. Repetirlo es seguro.
 *
 * La suscripción queda como al cancelarla "al final del período": si el taller se restaura
 * antes, conserva lo que pagó.
 */
export async function cortarDebitoAntesDeArchivar(organizationId: string, email: string): Promise<DebitoCortado> {
  const baja = await cancelarCobroRecurrente(organizationId)
  if (!baja.ok) return { ok: false, motivo: motivoDeBajaFallida(baja.failed) }
  if (baja.canceled.length === 0) return { ok: true, canceled: [] }

  // El proveedor ya no cobra: si falla esta anotación se registra y se archiva igual.
  // Una baja anterior conserva su fecha.
  const ahora = new Date().toISOString()
  const { data, error } = await supabaseAdmin
    .from("subscriptions")
    .update({ cancel_at_period_end: true, canceled_at: ahora })
    .eq("organization_id", organizationId)
    .neq("status", "CANCELED")
    .neq("cancel_at_period_end", true)
    .select("id, status, current_period_end")
  if (error) {
    console.error(`[superadmin] ${organizationId}: débito cortado, pero no se anotó en la suscripción:`, error)
    return { ok: true, canceled: baja.canceled }
  }

  for (const sub of data ?? []) {
    const { error: errorHistorial } = await supabaseAdmin.from("subscription_history").insert({
      subscription_id: sub.id,
      organization_id: organizationId,
      action: "CANCELED",
      previous_status: sub.status,
      new_status: sub.status,
      details: {
        motivo: "organizacion_archivada",
        cancel_at_period_end: true,
        current_period_end: sub.current_period_end,
        proveedores: baja.canceled,
      },
      performed_by: email,
    })
    if (errorHistorial) console.error(`[superadmin] ${organizationId}: historial de la baja:`, errorHistorial)
  }
  return { ok: true, canceled: baja.canceled }
}
