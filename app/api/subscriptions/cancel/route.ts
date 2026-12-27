import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { cancelPreApproval } from "@/lib/mercadopago"
import { cancelRebillSubscription } from "@/lib/rebill"
import { cancelCreemSubscription } from "@/lib/creem"

export async function POST() {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error

    // Obtener suscripción actual
    const { data: subscription, error: subError } = await supabaseAdmin
      .from("subscriptions")
      .select("*")
      .eq("organization_id", organizationId)
      .single()

    if (subError || !subscription) {
      return NextResponse.json(
        { error: "No hay suscripción activa" },
        { status: 404 }
      )
    }

    // Cancelar en cada proveedor con id registrado, aislando fallos: un id
    // viejo de un proveedor anterior no debe impedir cancelar en el que
    // realmente está cobrando.
    const cancelaciones: Array<[string, () => Promise<unknown>]> = []
    if (subscription.mercadopago_preapproval_id) {
      cancelaciones.push([
        "MERCADOPAGO",
        () => cancelPreApproval(subscription.mercadopago_preapproval_id),
      ])
    }
    if (subscription.rebill_subscription_id) {
      cancelaciones.push([
        "REBILL",
        () => cancelRebillSubscription(subscription.rebill_subscription_id),
      ])
    }
    if (subscription.creem_subscription_id) {
      cancelaciones.push([
        "CREEM",
        () => cancelCreemSubscription(subscription.creem_subscription_id),
      ])
    }

    const proveedoresFallidos: string[] = []
    for (const [proveedor, cancelar] of cancelaciones) {
      try {
        await cancelar()
      } catch (err) {
        console.error(`Error canceling subscription in ${proveedor}:`, err)
        proveedoresFallidos.push(proveedor)
      }
    }

    if (proveedoresFallidos.length > 0) {
      return NextResponse.json(
        { error: "Error al cancelar suscripción", providers: proveedoresFallidos },
        { status: 500 }
      )
    }

    // Actualizar en base de datos. La adhesion de MercadoPago ya quedo
    // cancelada: se deja de guardar. Si quedaba, la suscripcion seguia
    // figurando con debito automatico (12 dias de gracia al vencer, sin ningun
    // cobro en camino) y el panel no ofrecia volver a adherir.
    const { error: updateError } = await supabaseAdmin
      .from("subscriptions")
      .update({
        cancel_at_period_end: true,
        canceled_at: new Date().toISOString(),
        ...(subscription.mercadopago_preapproval_id
          ? { mercadopago_preapproval_id: null, mercadopago_preapproval_at: null }
          : {}),
      })
      .eq("id", subscription.id)

    if (updateError) {
      // Los cobros ya estan cortados en el proveedor; lo que no quedo es la
      // marca local. Se informa para que el taller reintente.
      console.error("Error marcando la suscripción como cancelada:", updateError)
      return NextResponse.json(
        { error: "Error al cancelar suscripción" },
        { status: 500 }
      )
    }

    return NextResponse.json({
      success: true,
      message: "Suscripción cancelada. Tenés el plan Profesional hasta el final del período actual y después tu cuenta pasa al plan Free, con todos tus datos.",
    })
  } catch (error) {
    console.error("Error canceling subscription:", error)
    return NextResponse.json(
      { error: "Error al cancelar suscripción" },
      { status: 500 }
    )
  }
}
