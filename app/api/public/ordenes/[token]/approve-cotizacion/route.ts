import { NextResponse } from "next/server"
import { supabaseAdmin, STORAGE_BUCKETS } from "@/lib/supabase"
import { aplicarAprobacionCotizacionAOrden } from "@/lib/cotizacion-aprobar-orden"
import { esInforme } from "@/lib/cotizacion-informe"
import { z } from "zod"
import { getOrderByPublicToken } from "@/lib/public-token"

const approveSchema = z.object({
  cotizacionId: z.string().min(1, "ID de cotizacion requerido"),
  // Ruta sin sesión y la firma se guarda en la fila: con tope. Un trazo en
  // PNG pesa decenas de KB; 1 MB de base64 sobra.
  firmaAprobacion: z.string().min(1, "Firma requerida").max(1_400_000, "La firma es demasiado grande"),
  firmaMime: z.string().min(1, "Tipo de firma requerido").max(100),
})

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params
    const body = await request.json()
    const data = approveSchema.parse(body)

    // Get order
    const { orden, error } = await getOrderByPublicToken(token, `
        id, estado, presupuesto, organization_id, sucursal_id, cliente_id,
        numero_orden, dispositivo,
        clientes (id, nombre, email, telefono),
        organizations (nombre, nombre_mostrar, slug, moneda, zona_horaria)
      `)
    if (error) return error

    // Only allow approval if order is in PRESUPUESTADO state
    if (orden.estado !== "PRESUPUESTADO") {
      return NextResponse.json(
        { error: "La orden no esta en estado de presupuesto pendiente de aprobacion" },
        { status: 400 }
      )
    }

    // Verify cotizacion belongs to this order and is ENVIADA
    const { data: cotizacion, error: cotError } = await supabaseAdmin
      .from("cotizaciones")
      .select("id, estado, total, public_token, veredicto")
      .eq("id", data.cotizacionId)
      .eq("orden_id", orden.id)
      .single()

    if (cotError || !cotizacion) {
      return NextResponse.json(
        { error: "Cotizacion no encontrada para esta orden" },
        { status: 404 }
      )
    }

    if (cotizacion.estado !== "ENVIADA") {
      return NextResponse.json(
        { error: "Solo se pueden aprobar cotizaciones en estado enviada" },
        { status: 400 }
      )
    }

    const { count: itemsCount, error: itemsCountError } = await supabaseAdmin
      .from("items_cotizacion")
      .select("id", { count: "exact", head: true })
      .eq("cotizacion_id", cotizacion.id)

    if (itemsCountError) {
      // Sin el conteo real, `itemsCount || 0` disfrazaria un error de DB de
      // "cero items" y el guard de abajo rechazaria una cotizacion normal.
      console.error("Error counting items_cotizacion:", itemsCountError)
      return NextResponse.json({ error: "Error interno" }, { status: 500 })
    }

    // Un informe tecnico se emite, no se aprueba. Hay tres caminos de
    // aprobacion distintos y esconder el boton en la UI no cierra ninguno.
    if (esInforme({ cantidadItems: itemsCount || 0, veredicto: cotizacion.veredicto })) {
      return NextResponse.json(
        { error: "Un informe técnico no se aprueba: es un dictamen, no un presupuesto." },
        { status: 400 }
      )
    }

    // Upload signature to storage
    let firmaUrl: string | null = null
    let firmaPath: string | null = null

    const base64Data = data.firmaAprobacion.replace(/^data:image\/\w+;base64,/, "")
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

    // Update cotizacion to ACEPTADA
    const { error: cotUpdateError } = await supabaseAdmin
      .from("cotizaciones")
      .update({
        estado: "ACEPTADA",
        firma_aprobacion: data.firmaAprobacion,
        firma_mime: data.firmaMime,
        fecha_aprobacion: new Date().toISOString(),
      })
      .eq("id", cotizacion.id)

    if (cotUpdateError) throw cotUpdateError

    // Update order to APROBADO, record the event and queue the notification
    await aplicarAprobacionCotizacionAOrden({
      orden: orden as any,
      cotizacionId: cotizacion.id,
      cotizacionTotal: cotizacion.total,
      descripcionEvento: "Cotizacion aprobada por el cliente desde el portal de seguimiento",
      metadataEvento: { aprobadoDesdePortal: true, cotizacionId: cotizacion.id },
      camposAdicionalesOrden: { presupuesto_firma_url: firmaUrl, presupuesto_firma_path: firmaPath },
    })

    return NextResponse.json({
      message: "Cotizacion aprobada exitosamente",
      estado: "APROBADO",
    })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error approving cotizacion:", error)
    return NextResponse.json({ error: "Error interno" }, { status: 500 })
  }
}
