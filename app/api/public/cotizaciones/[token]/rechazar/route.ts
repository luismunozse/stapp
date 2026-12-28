import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { transicionarOrden } from "@/lib/orden-transicion"
import { restaurarOriginalDeRevision } from "@/lib/cotizacion-revision"
import { montoCalculadoDeOrden } from "@/lib/cotizacion-presupuesto"
import { avisarRespuestaPresupuesto } from "@/lib/cotizaciones/avisar-respuesta"
import { despuesDeResponder } from "@/lib/despues-de-responder"

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params

    if (!token || token.length !== 32) {
      return NextResponse.json(
        { error: "Token inválido" },
        { status: 400 }
      )
    }

    let motivo: string | null = null
    try {
      const body = await request.json()
      // Ruta sin sesión: mismo tope que el rechazo desde el seguimiento.
      if (typeof body?.motivo === "string") motivo = body.motivo.trim().slice(0, 500) || null
    } catch {
      // Body is optional
    }

    // Find cotizacion. `not("public_token", "is", null)` es defensa adicional
    // contra registros legacy con token null (el length check arriba ya rechaza
    // tokens vacíos, pero esto blinda contra cualquier sorpresa de Supabase).
    const { data: cotizacion, error: fetchError } = await supabaseAdmin
      .from("cotizaciones")
      .select("id, estado, orden_id, organization_id, revision_de")
      .eq("public_token", token)
      .not("public_token", "is", null)
      .is("deleted_at", null)
      .single()

    if (fetchError || !cotizacion) {
      return NextResponse.json(
        { error: "Cotización no encontrada" },
        { status: 404 }
      )
    }

    if (cotizacion.estado !== "ENVIADA") {
      return NextResponse.json(
        { error: "Solo cotizaciones enviadas pueden ser rechazadas" },
        { status: 400 }
      )
    }

    // Update cotizacion
    const { error: updateError } = await supabaseAdmin
      .from("cotizaciones")
      .update({
        estado: "RECHAZADA",
        motivo_rechazo: motivo,
        fecha_rechazo: new Date().toISOString(),
      })
      .eq("id", cotizacion.id)

    if (updateError) throw updateError

    // El UPDATE de arriba dispara cotizaciones_liberar_reserva_catalogo, que
    // devuelve la reserva que tomó esta solicitud. Ver migración 315, parte 7.

    // Rechazar una revisión no puede borrar el presupuesto de la original.
    // Este es el camino principal por el que una revisión muere: el cliente
    // abre el link, ve el nuevo total y dice que no. Si la original queda
    // apuntada como reemplazada, las dos quedan fuera del presupuesto y el
    // próximo recálculo deja la orden en 0 — mientras la firma de la original
    // sigue siendo el acuerdo vigente y su stock sigue reservado.
    const originalRestaurada = await restaurarOriginalDeRevision(
      cotizacion,
      cotizacion.organization_id
    )

    if (originalRestaurada && cotizacion.orden_id) {
      // La orden NO perdió su presupuesto: volvió al de la versión firmada
      // antes. Por eso acá se recalcula en vez de revertir el estado de la
      // orden como en el rechazo de una cotización común.
      const { monto: total } = await montoCalculadoDeOrden(cotizacion.orden_id)
      const { error: montoError } = await supabaseAdmin
        .from("ordenes_servicio")
        .update({ presupuesto: total, costo_final: total })
        .eq("id", cotizacion.orden_id)
      // El rechazo ya quedó: un 500 haría reintentar al cliente y recibiría "ya fue rechazada".
      if (montoError) {
        console.error("[rechazar] la orden quedó sin el monto de la cotización restaurada", cotizacion.orden_id, montoError)
      }
    }

    // If linked to an order in PRESUPUESTADO, revert
    if (!originalRestaurada && cotizacion.orden_id) {
      const { data: orden } = await supabaseAdmin
        .from("ordenes_servicio")
        .select("id, estado")
        .eq("id", cotizacion.orden_id)
        .single()

      if (orden && orden.estado === "PRESUPUESTADO") {
        const resultado = await transicionarOrden(supabaseAdmin, {
          ordenId: cotizacion.orden_id,
          organizationId: cotizacion.organization_id,
          esperado: "PRESUPUESTADO",
          nuevo: "EN_DIAGNOSTICO",
        })

        // Registrar evento solo si la reversión se aplicó (no en race).
        if (resultado.ok) await supabaseAdmin.from("orden_eventos").insert({
          orden_id: cotizacion.orden_id,
          organization_id: cotizacion.organization_id,
          tipo: "PRESUPUESTO_RECHAZADO",
          estado_anterior: "PRESUPUESTADO",
          estado_nuevo: "EN_DIAGNOSTICO",
          descripcion: motivo
            ? `Presupuesto rechazado por el cliente: ${motivo}`
            : "Presupuesto rechazado por el cliente desde el portal público",
          metadata: { rechazadoDesdePortal: true, cotizacionId: cotizacion.id, motivo: motivo || null },
        })
      }
    }

    despuesDeResponder(avisarRespuestaPresupuesto(cotizacion.id, "rechazado", motivo))

    return NextResponse.json({ message: "Cotización rechazada" })
  } catch (error) {
    console.error("Error rejecting cotizacion:", error)
    return NextResponse.json(
      { error: "Error al rechazar cotización" },
      { status: 500 }
    )
  }
}
