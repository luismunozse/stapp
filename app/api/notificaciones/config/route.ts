import { NextResponse } from "next/server"
import { requireAdmin, requireAuth } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { PLANTILLAS_CATALOG } from "@/lib/whatsapp/plantillas-catalog"
import { whatsappConectado } from "@/lib/whatsapp/conectado"
import { z } from "zod"
import { ESTADOS_AVISABLES, normalizarOmitidos } from "@/lib/notifications/avisos-estado"

// Las keys deben existir en el catálogo de plantillas (validación server-side, no
// solo en el front): evita persistir keys arbitrarias en plantillas_whatsapp JSONB.
const VALID_PLANTILLA_KEYS = new Set(PLANTILLAS_CATALOG.map((p) => p.key))
const plantillasSchema = z
  .record(z.string(), z.string().max(4000))
  .refine((obj) => Object.keys(obj).every((k) => VALID_PLANTILLA_KEYS.has(k)), {
    message: "Clave de plantilla no válida",
  })
  .optional()

const configSchema = z.object({
  notificacionesEmail: z.boolean().optional(),
  notificacionesWhatsapp: z.boolean().optional(),
  diasRecordatorio: z.number().int().min(1).max(30).optional(),
  notifStockBajo: z.boolean().optional(),
  plantillasWhatsapp: plantillasSchema,
  // Estados en los que NO se le avisa al cliente (mig. 447).
  avisosEstadoOmitidos: z
    .array(z.enum(ESTADOS_AVISABLES as unknown as [string, ...string[]]))
    .max(ESTADOS_AVISABLES.length)
    .optional(),
})

// GET lo puede leer cualquier miembro de la org: devuelve las plantillas de
// WhatsApp del taller, que leen las pantallas donde el técnico y el vendedor
// arman mensajes (órdenes, POS, clientes, notas de crédito, carritos). Con
// requireAdmin respondían 403 y caían al texto de fábrica. Ningún campo es un
// secreto (preferencias y texto de mensajes). PUT sigue siendo solo ADMIN.
export async function GET() {
  try {
    const { error, organizationId } = await requireAuth()
    if (error) return error

    const { data: org, error: dbError } = await supabaseAdmin
      .from("organizations")
      .select("nombre, nombre_mostrar, notificaciones_email, notificaciones_whatsapp, dias_recordatorio, notif_stock_bajo, plantillas_whatsapp, avisos_estado_omitidos")
      .eq("id", organizationId!)
      .single()

    // Sin la fila, las plantillas saldrían vacías y el siguiente "Guardar" borraría las del taller.
    if (dbError || !org) throw dbError ?? new Error("Organización no encontrada")

    // Prendido no alcanza: sin un WhatsApp conectado los avisos quedan sin enviar. Es un dato extra,
    // así que si falla la lectura no tumba la pantalla.
    const conectado = await whatsappConectado(organizationId!).catch(() => null)

    return NextResponse.json({
      organizationName: org?.nombre_mostrar || org?.nombre || "",
      notificacionesEmail: org?.notificaciones_email,
      notificacionesWhatsapp: org?.notificaciones_whatsapp,
      whatsappConectado: conectado,
      diasRecordatorio: org?.dias_recordatorio,
      notifStockBajo: org?.notif_stock_bajo ?? true,
      plantillasWhatsapp: org?.plantillas_whatsapp ?? {},
      avisosEstadoOmitidos: normalizarOmitidos(org?.avisos_estado_omitidos),
    })
  } catch (error) {
    console.error("Error fetching notification config:", error)
    return NextResponse.json(
      { error: "Error al obtener configuración" },
      { status: 500 }
    )
  }
}

export async function PUT(request: Request) {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error

    const body = await request.json()
    const data = configSchema.parse(body)

    const updateData: Record<string, any> = {}
    if (data.notificacionesEmail !== undefined) updateData.notificaciones_email = data.notificacionesEmail
    if (data.notificacionesWhatsapp !== undefined) updateData.notificaciones_whatsapp = data.notificacionesWhatsapp
    if (data.diasRecordatorio !== undefined) updateData.dias_recordatorio = data.diasRecordatorio
    if (data.notifStockBajo !== undefined) updateData.notif_stock_bajo = data.notifStockBajo
    if (data.avisosEstadoOmitidos !== undefined) updateData.avisos_estado_omitidos = normalizarOmitidos(data.avisosEstadoOmitidos)

    if (data.plantillasWhatsapp !== undefined) {
      const { data: current } = await supabaseAdmin
        .from("organizations")
        .select("plantillas_whatsapp")
        .eq("id", organizationId!)
        .single()
      const merged = { ...(current?.plantillas_whatsapp ?? {}), ...data.plantillasWhatsapp }
      for (const k of Object.keys(merged)) {
        if (merged[k] === "" || merged[k] == null) delete merged[k]
      }
      updateData.plantillas_whatsapp = merged
    }

    const { data: org } = await supabaseAdmin
      .from("organizations")
      .update(updateData)
      .eq("id", organizationId!)
      .select("notificaciones_email, notificaciones_whatsapp, dias_recordatorio, notif_stock_bajo, plantillas_whatsapp, avisos_estado_omitidos")
      .single()

    return NextResponse.json({
      notificacionesEmail: org?.notificaciones_email,
      notificacionesWhatsapp: org?.notificaciones_whatsapp,
      diasRecordatorio: org?.dias_recordatorio,
      notifStockBajo: org?.notif_stock_bajo ?? true,
      plantillasWhatsapp: org?.plantillas_whatsapp ?? {},
      avisosEstadoOmitidos: normalizarOmitidos(org?.avisos_estado_omitidos),
    })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error updating notification config:", error)
    return NextResponse.json(
      { error: "Error al actualizar configuración" },
      { status: 500 }
    )
  }
}
