import { supabaseAdmin } from "@/lib/supabase"
import { cortarEnCreem, darDeBajaEnMercadoPago } from "@/lib/account-deletion/cancel-subscriptions"

/**
 * Deja a la organización con un solo cobro activo.
 *
 * `payment_provider` es el medio que el taller eligió último. Si además quedó
 * guardada la adhesión de MercadoPago (pagando por Creem) o la suscripción de
 * Creem (pagando por MercadoPago), esa todavía puede cobrar: se da de baja y se
 * deja de guardar.
 *
 * `creemDeMas` es otra suscripción de Creem que hay que cortar: contratar de
 * nuevo crea una aparte y la fila guarda una sola, así que la pasa el webhook.
 *
 * Lo llaman los webhooks DESPUÉS de registrar el pago nuevo y nunca lanza: un
 * fallo acá no puede hacer que se pierda ni que se rechace el evento. Si la baja
 * no salió el id queda guardado, así el próximo aviso lo vuelve a intentar.
 *
 * Devuelve false cuando hay que revisarlo a mano.
 */
export async function dejarUnSoloCobro(
  organizationId: string,
  creemDeMas?: string | null
): Promise<boolean> {
  try {
    const cortada = !creemDeMas || (await cortarEnCreem(creemDeMas)) || avisar(organizationId, "Creem", creemDeMas)

    const { data: sub, error } = await supabaseAdmin
      .from("subscriptions")
      .select("payment_provider, mercadopago_preapproval_id, creem_subscription_id")
      .eq("organization_id", organizationId)
      .maybeSingle()
    if (error) throw error

    if (sub?.payment_provider === "CREEM" && sub.mercadopago_preapproval_id) {
      const id: string = sub.mercadopago_preapproval_id
      if (!(await darDeBajaEnMercadoPago(id))) return avisar(organizationId, "MercadoPago", id)
      const { error: limpiarError } = await supabaseAdmin
        .from("subscriptions")
        .update({ mercadopago_preapproval_id: null, mercadopago_preapproval_at: null })
        .eq("organization_id", organizationId)
        .eq("mercadopago_preapproval_id", id)
      // Ya no debita; que siga guardada solo hace que se vuelva a intentar.
      if (limpiarError) console.error(`[suscripciones] no se pudo borrar la adhesión ${id}:`, limpiarError)
    }

    if (sub?.payment_provider === "MERCADOPAGO" && sub.creem_subscription_id) {
      const id: string = sub.creem_subscription_id
      if (!(await cortarEnCreem(id))) return avisar(organizationId, "Creem", id)
      const { error: limpiarError } = await supabaseAdmin
        .from("subscriptions")
        .update({ creem_subscription_id: null })
        .eq("organization_id", organizationId)
        .eq("creem_subscription_id", id)
      if (limpiarError) console.error(`[suscripciones] no se pudo borrar la suscripción ${id}:`, limpiarError)
    }

    return cortada
  } catch (err) {
    console.error(`[suscripciones] REVISAR A MANO: no se pudo comprobar si la org ${organizationId} tiene dos cobros activos:`, err)
    return false
  }
}

function avisar(organizationId: string, proveedor: string, id: string): false {
  console.error(
    `[suscripciones] REVISAR A MANO: ${id} de la org ${organizationId} sigue activa en ${proveedor} ` +
      `y el taller ya tiene otro cobro activo: puede cobrarle dos veces.`
  )
  return false
}

/** Motivo que queda en webhook_events cuando `dejarUnSoloCobro` no pudo. */
export const MOTIVO_DOS_COBROS = "otro_cobro_activo_sin_cancelar"
