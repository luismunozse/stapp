import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { supabaseAdmin } from "@/lib/supabase"

const EXTENSION_DAYS = 7
const MAX_REACTIVATIONS = 1

export async function POST() {
  try {
    const session = await auth()
    if (!session) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 })
    }

    const organizationId = session.user.organizationId

    // Verificar suscripción actual
    const { data: sub } = await supabaseAdmin
      .from("subscriptions")
      .select("id, status, trial_end, payment_provider, plans ( tipo )")
      .eq("organization_id", organizationId)
      .single()

    if (!sub) {
      return NextResponse.json({ error: "No se encontró suscripción" }, { status: 404 })
    }

    // Solo permitir reactivar si el trial está vencido
    const now = new Date()
    const trialEnd = sub.trial_end ? new Date(sub.trial_end) : null
    const trialVencido = !!trialEnd && trialEnd < now
    const sigueEnTrial = sub.status === "TRIALING" && trialVencido

    // El mismo trial vencido, pero el usuario ya entró al panel: hasValidAccess
    // lo pasó al plan Free (ACTIVE, sin proveedor de pago) y dejó trial_end
    // como estaba. Antes este caso respondía "tu cuenta ya está activa" y el
    // "7 días más" del mail no hacía nada, justo para el que había vuelto a
    // mirar el sistema.
    const planTipo = (sub.plans as unknown as { tipo?: string } | null)?.tipo
    const bajadoAFree =
      sub.status === "ACTIVE" && planTipo === "FREE" && !sub.payment_provider && trialVencido

    const isExpired = sigueEnTrial || bajadoAFree

    if (!isExpired) {
      // Trial todavía activo, simplemente redirigir
      return NextResponse.json({
        success: true,
        alreadyActive: true,
        message: "Tu cuenta ya está activa",
      })
    }

    // Verificar que no haya excedido el máximo de reactivaciones
    const { count } = await supabaseAdmin
      .from("trial_extensions")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .like("motivo", "%reactivación desde email%")

    if ((count || 0) >= MAX_REACTIVATIONS) {
      return NextResponse.json({
        success: false,
        maxReached: true,
        message: "Ya usaste tus extensiones de prueba. Suscribite al plan Profesional para seguir usando STApp.",
      })
    }

    // Extender trial
    const newTrialEnd = new Date(now)
    newTrialEnd.setDate(newTrialEnd.getDate() + EXTENSION_DAYS)

    // Si ya estaba en Free hay que devolverle el plan de la prueba: TRIALING
    // sobre el plan Free no reactiva nada.
    let planDePrueba: string | null = null
    if (bajadoAFree) {
      const { data: plan } = await supabaseAdmin
        .from("plans")
        .select("id")
        .eq("slug", "profesional")
        .eq("activo", true)
        .maybeSingle()
      if (!plan) {
        console.error("[reactivar-trial] No hay plan Profesional activo para reactivar la prueba")
        return NextResponse.json({ error: "Error al reactivar la cuenta" }, { status: 500 })
      }
      planDePrueba = plan.id
    }

    // Primero se registra la extensión: es lo que cuenta para el tope. Si se
    // escribiera después y fallara, el enlace serviría para extender de nuevo.
    const { data: extension, error: extensionError } = await supabaseAdmin
      .from("trial_extensions")
      .insert({
        organization_id: organizationId,
        dias_extendidos: EXTENSION_DAYS,
        nueva_fecha_fin: newTrialEnd.toISOString(),
        motivo: "reactivación desde email - el usuario hizo clic en el enlace",
        extendido_por: session.user.email || "usuario",
      })
      .select("id")
      .single()

    if (extensionError) {
      console.error("[reactivar-trial] Error registrando la extensión:", extensionError)
      return NextResponse.json({ error: "Error al reactivar la cuenta" }, { status: 500 })
    }

    // La guarda repite el estado leído: si entre la lectura y esta escritura
    // entró un pago, no se pisa una suscripción paga con un trial.
    const update = supabaseAdmin
      .from("subscriptions")
      .update({
        status: "TRIALING",
        trial_end: newTrialEnd.toISOString(),
        ...(planDePrueba ? { plan_id: planDePrueba } : {}),
      })
      .eq("id", sub.id)
      .eq("status", sub.status)
    const { data: actualizadas, error: updateError } = await (
      bajadoAFree ? update.is("payment_provider", null) : update
    ).select("id")

    const filas = Array.isArray(actualizadas) ? actualizadas : actualizadas ? [actualizadas] : []
    if (updateError || filas.length === 0) {
      // No se extendió: la extensión registrada no puede quedar gastando el
      // único intento.
      if (extension?.id) {
        await supabaseAdmin.from("trial_extensions").delete().eq("id", extension.id)
      }
      if (updateError) {
        console.error("[reactivar-trial] Error extendiendo el trial:", updateError)
        return NextResponse.json({ error: "Error al reactivar la cuenta" }, { status: 500 })
      }
      return NextResponse.json({
        success: true,
        alreadyActive: true,
        message: "Tu cuenta ya está activa",
      })
    }

    return NextResponse.json({
      success: true,
      message: `Tu cuenta fue reactivada por ${EXTENSION_DAYS} días`,
      daysExtended: EXTENSION_DAYS,
      newTrialEnd: newTrialEnd.toISOString(),
    })
  } catch (error) {
    console.error("Error reactivating trial:", error)
    return NextResponse.json(
      { error: "Error al reactivar la cuenta" },
      { status: 500 }
    )
  }
}
