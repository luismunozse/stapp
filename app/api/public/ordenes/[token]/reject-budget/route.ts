import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { queueNotification } from "@/lib/notifications/queue"
import { despuesDeResponder } from "@/lib/despues-de-responder"
import { z } from "zod"
import { getOrderByPublicToken } from "@/lib/public-token"
import { transicionarOrden } from "@/lib/orden-transicion"
import { restaurarOriginalDeRevision } from "@/lib/cotizacion-revision"
import { montoCalculadoDeOrden } from "@/lib/cotizacion-presupuesto"

const rejectSchema = z.object({
  motivo: z.string().max(500).optional(),
})

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params
    const body = await request.json()
    const { motivo } = rejectSchema.parse(body)

    const { orden, error } = await getOrderByPublicToken(token, `
        id, estado, presupuesto, organization_id, cliente_id, sucursal_id,
        numero_orden, dispositivo,
        clientes (id, nombre, email, telefono),
        organizations (nombre, nombre_mostrar, slug, moneda, zona_horaria)
      `)
    if (error) return error

    if (orden.estado !== "PRESUPUESTADO") {
      return NextResponse.json(
        { error: "La orden no está en estado de presupuesto pendiente" },
        { status: 400 }
      )
    }

    // Reversión atómica PRESUPUESTADO -> EN_DIAGNOSTICO (guarda de concurrencia).
    const resultado = await transicionarOrden(supabaseAdmin, {
      ordenId: orden.id,
      organizationId: orden.organization_id,
      esperado: "PRESUPUESTADO",
      nuevo: "EN_DIAGNOSTICO",
      camposExtra: {
        presupuesto: null,
        costo_final: null,
        presupuesto_aprobado_portal: false,
        presupuesto_firma_url: null,
        presupuesto_firma_path: null,
        presupuesto_fecha_aprobacion: null,
      },
    })

    // Idempotente: si el estado ya cambió (otro request), no dupliquemos.
    if (!resultado.ok) {
      return NextResponse.json({ message: "Presupuesto rechazado", estado: "EN_DIAGNOSTICO" })
    }

    // Relevar ANTES del bulk update quiénes son revisión: el UPDATE de abajo
    // pisa el estado de TODAS las ENVIADA de la orden en una sola consulta y
    // no toca `reemplazada_por`. Si una de esas filas es una revisión, la
    // original que reemplazó queda apuntada para siempre — excluida del
    // presupuesto mientras su firma sigue siendo el acuerdo vigente y su
    // stock sigue reservado.
    const { data: enviadasAntesDelRechazo } = await supabaseAdmin
      .from("cotizaciones")
      .select("id, revision_de")
      .eq("orden_id", orden.id)
      .eq("estado", "ENVIADA")

    // Si hay cotizaciones ENVIADA vinculadas, marcarlas como RECHAZADA
    const { error: rechazoError } = await supabaseAdmin
      .from("cotizaciones")
      .update({
        estado: "RECHAZADA",
        motivo_rechazo: motivo || null,
        fecha_rechazo: new Date().toISOString(),
      })
      .eq("orden_id", orden.id)
      .eq("estado", "ENVIADA")

    // La orden ya cambió de estado y un reintento del cliente no volvería a pasar por acá: no
    // se corta. Pero si la revisión sigue vigente no se restaura la original, porque el
    // presupuesto de la orden sumaría las dos.
    if (rechazoError) {
      console.error("[reject-budget] las cotizaciones de la orden siguen ENVIADA", orden.id, rechazoError)
    }

    // Restaurar la original de cada revisión que acaba de morir en el bloque.
    let huboRestauracion = false
    for (const cot of (!rechazoError && enviadasAntesDelRechazo) || []) {
      const restaurada = await restaurarOriginalDeRevision(cot, orden.organization_id)
      if (restaurada) huboRestauracion = true
    }

    if (huboRestauracion) {
      // La cifra restaurada no aparece sola: hay que recalcular para que
      // aterrice en la orden.
      const { monto: total } = await montoCalculadoDeOrden(orden.id)
      const { error: montoError } = await supabaseAdmin
        .from("ordenes_servicio")
        .update({ presupuesto: total, costo_final: total })
        .eq("id", orden.id)
      if (montoError) {
        console.error("[reject-budget] la orden quedó sin el monto de la cotización restaurada", orden.id, montoError)
      }
    }

    // Registrar evento
    await supabaseAdmin.from("orden_eventos").insert({
      orden_id: orden.id,
      organization_id: orden.organization_id,
      tipo: "PRESUPUESTO_RECHAZADO",
      estado_anterior: "PRESUPUESTADO",
      estado_nuevo: "EN_DIAGNOSTICO",
      descripcion: motivo
        ? `Presupuesto rechazado por el cliente: ${motivo}`
        : "Presupuesto rechazado por el cliente desde el portal público",
      metadata: { rechazadoDesdePortal: true, motivo: motivo || null },
    })

    // Notificar al taller
    const org = orden.organizations as unknown as Record<string, unknown>
    const cliente = orden.clientes as unknown as Record<string, unknown>

    despuesDeResponder(queueNotification({
      organizationId: orden.organization_id,
      sucursalId: (orden as any).sucursal_id ?? null,
      ordenId: orden.id,
      clienteId: orden.cliente_id,
      tipo: "CAMBIO_ESTADO",
      context: {
        organizationName: (org?.nombre_mostrar as string) || (org?.nombre as string) || "",
        organizationSlug: org?.slug as string | undefined,
        moneda: (org?.moneda as string) || "ARS",
        zonaHoraria: (org?.zona_horaria as string) || "America/Argentina/Buenos_Aires",
        cliente: {
          id: cliente?.id as string,
          nombre: cliente?.nombre as string,
          email: cliente?.email as string | null,
          telefono: cliente?.telefono as string,
        },
        orden: {
          id: orden.id,
          numeroOrden: orden.numero_orden,
          dispositivo: orden.dispositivo,
          estado: "EN_DIAGNOSTICO",
          estadoAnterior: "PRESUPUESTADO",
          presupuesto: orden.presupuesto,
          publicToken: orden.public_token,
        },
      },
    }).catch(err => console.error("Error sending notification:", err)))

    return NextResponse.json({
      message: "Presupuesto rechazado",
      estado: "EN_DIAGNOSTICO",
    })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error rejecting budget:", error)
    return NextResponse.json({ error: "Error interno" }, { status: 500 })
  }
}
