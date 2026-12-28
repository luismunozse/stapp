import { NextResponse } from "next/server"
import { supabaseAdmin, STORAGE_BUCKETS } from "@/lib/supabase"
import { queueNotification } from "@/lib/notifications/queue"
import { despuesDeResponder } from "@/lib/despues-de-responder"
import { z } from "zod"
import { getOrderByPublicToken } from "@/lib/public-token"
import { transicionarOrden } from "@/lib/orden-transicion"

const approveSchema = z.object({
  // Opcional: sin firma la página manda null.
  firma: z.string().max(2 * 1024 * 1024, "La firma excede el tamaño máximo").nullish(),
})

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params
    const body = await request.json()
    const { firma } = approveSchema.parse(body)

    // Obtener orden
    const { orden, error } = await getOrderByPublicToken(token, `
        id, estado, presupuesto, organization_id, cliente_id, sucursal_id,
        numero_orden, dispositivo, tecnico_id, public_token,
        clientes (id, nombre, email, telefono),
        organizations (nombre, nombre_mostrar, slug, moneda, zona_horaria)
      `)
    if (error) return error

    // Solo se puede aprobar si está en estado PRESUPUESTADO
    if (orden.estado !== "PRESUPUESTADO") {
      return NextResponse.json(
        { error: "La orden no está en estado de presupuesto pendiente de aprobación" },
        { status: 400 }
      )
    }

    // Guardar firma si se proporcionó
    let firmaUrl: string | null = null
    let firmaPath: string | null = null

    if (firma) {
      const base64Data = firma.replace(/^data:image\/\w+;base64,/, "")
      const buffer = Buffer.from(base64Data, "base64")
      const path = `${orden.organization_id}/presupuesto/${orden.id}/${crypto.randomUUID()}.png`

      const { error: uploadError } = await supabaseAdmin.storage
        .from(STORAGE_BUCKETS.FIRMAS)
        .upload(path, buffer, { contentType: "image/png" })

      if (!uploadError) {
        const { data: urlData } = supabaseAdmin.storage
          .from(STORAGE_BUCKETS.FIRMAS)
          .getPublicUrl(path)
        firmaUrl = urlData.publicUrl
        firmaPath = path
      }
    }

    // Transición atómica PRESUPUESTADO -> APROBADO (guarda de concurrencia:
    // dos aprobaciones simultáneas no duplican el evento ni la notificación).
    const resultado = await transicionarOrden(supabaseAdmin, {
      ordenId: orden.id,
      organizationId: orden.organization_id,
      esperado: "PRESUPUESTADO",
      nuevo: "APROBADO",
      camposExtra: {
        costo_final: orden.presupuesto,
        presupuesto_aprobado_portal: true,
        presupuesto_firma_url: firmaUrl,
        presupuesto_firma_path: firmaPath,
        presupuesto_fecha_aprobacion: new Date().toISOString(),
      },
    })

    // Idempotente: si otra pestaña o request ya aprobó, no dupliquemos.
    if (!resultado.ok) {
      return NextResponse.json({
        message: "El presupuesto ya fue aprobado",
        estado: "APROBADO",
      })
    }

    // Registrar evento
    await supabaseAdmin.from("orden_eventos").insert({
      orden_id: orden.id,
      organization_id: orden.organization_id,
      tipo: "PRESUPUESTO_APROBADO",
      estado_anterior: "PRESUPUESTADO",
      estado_nuevo: "APROBADO",
      descripcion: "Presupuesto aprobado por el cliente desde el portal público",
      metadata: { aprobadoDesdePortal: true },
    })

    // Enviar notificación al taller (fire-and-forget)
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
          estado: "APROBADO",
          estadoAnterior: "PRESUPUESTADO",
          presupuesto: orden.presupuesto,
          publicToken: orden.public_token,
          tecnicoId: orden.tecnico_id ?? null,
        },
      },
    }).catch(err => console.error("Error sending notification:", err)))

    return NextResponse.json({
      message: "Presupuesto aprobado exitosamente",
      estado: "APROBADO",
    })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error approving budget:", error)
    return NextResponse.json({ error: "Error interno" }, { status: 500 })
  }
}
