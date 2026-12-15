import { NextResponse } from "next/server"
import { requireAuth, requireAdmin } from "@/lib/auth-utils"
import { conTelefonoSegunPermiso, puedeVerTelefonoClientes } from "@/lib/telefono-cliente"
import { supabaseAdmin } from "@/lib/supabase"
import { notificarGarantiaCreada } from "@/lib/garantias/notificar"
import { formatReclamos } from "@/lib/garantias/formato"
import { addDaysInTimeZone, DEFAULT_TIMEZONE } from "@/lib/timezone"
import { z } from "zod"
import { ALCANCES_CUBIERTOS, EXCLUSIONES_GARANTIA, exclusionesConocidas } from "@/lib/garantias/cobertura"
import { rejectIfPractica } from "@/lib/onboarding/practica"
import { aplicarAlcanceOrdenes, resolverAlcanceOrdenesDeSesion } from "@/lib/ordenes/alcance-lectura"

const garantiaSchema = z.object({
  ordenId: z.string().min(1, "Orden requerida"),
  diasValidez: z.number().int().positive().default(30),
  notas: z.string().optional(),
  // Cobertura (444): sin alcance = sin especificar; sin exclusiones = ninguna.
  alcance: z.enum(ALCANCES_CUBIERTOS).nullable().optional(),
  exclusiones: z.array(z.enum(EXCLUSIONES_GARANTIA)).optional(),
})

export async function GET(request: Request) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error

    const { searchParams } = new URL(request.url)
    const estado = searchParams.get("estado")
    const porVencer = searchParams.get("porVencer") === "true"
    // La card de la orden pide solo su garantía. Sin este filtro traía las de
    // toda la org (con sus reclamos) y además escribía VENCIDA en lote.
    const ordenId = searchParams.get("ordenId")

    // A warranty is visible when the order it belongs to is.
    const alcance = await resolverAlcanceOrdenesDeSesion({
      role,
      userId,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    let query = supabaseAdmin
      .from("garantias")
      .select(`
        *,
        ordenes_servicio!inner (
          id,
          numero_orden,
          dispositivo,
          organization_id,
          clientes (*)
        ),
        reclamos_garantia (*)
      `)
      .eq("ordenes_servicio.organization_id", organizationId!)
      .order("fecha_vencimiento", { ascending: true })
    query = aplicarAlcanceOrdenes(query, alcance, { referencedTable: "ordenes_servicio" })

    if (ordenId) {
      query = query.eq("orden_id", ordenId)
    }

    if (estado) {
      query = query.eq("estado", estado)
    }

    if (porVencer) {
      const hoy = new Date().toISOString()
      const enSieteDias = new Date()
      enSieteDias.setDate(enSieteDias.getDate() + 7)

      query = query
        .eq("estado", "ACTIVA")
        .gte("fecha_vencimiento", hoy)
        .lte("fecha_vencimiento", enSieteDias.toISOString())
    }

    const { data: garantias, error: dbError } = await query

    if (dbError) {
      throw dbError
    }

    // Actualizar garantías vencidas
    const hoy = new Date()
    for (const garantia of garantias || []) {
      if (garantia.estado === "ACTIVA" && new Date(garantia.fecha_vencimiento) < hoy) {
        await supabaseAdmin
          .from("garantias")
          .update({ estado: "VENCIDA" })
          .eq("id", garantia.id)
        garantia.estado = "VENCIDA"
      }
    }

    // Formatear respuesta
    const garantiasFormatted = garantias?.map(g => ({
      id: g.id,
      ordenId: g.orden_id,
      diasValidez: g.dias_validez,
      fechaInicio: g.fecha_inicio,
      fechaVencimiento: g.fecha_vencimiento,
      estado: g.estado,
      notas: g.notas,
      alcance: g.alcance ?? null,
      exclusiones: exclusionesConocidas(g.exclusiones),
      createdAt: g.created_at,
      orden: {
        id: g.ordenes_servicio.id,
        numeroOrden: g.ordenes_servicio.numero_orden,
        dispositivo: g.ordenes_servicio.dispositivo,
        cliente: g.ordenes_servicio.clientes,
      },
      reclamos: formatReclamos(g.reclamos_garantia),
    }))

    return NextResponse.json(
      conTelefonoSegunPermiso(garantiasFormatted, await puedeVerTelefonoClientes(role, organizationId!))
    )
  } catch (error) {
    console.error("Error fetching garantias:", error)
    return NextResponse.json(
      { error: "Error al obtener garantías" },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
  try {
    const { error, organizationId, role } = await requireAuth()
    if (error) return error

    if (role !== "ADMIN") {
      return NextResponse.json(
        { error: "Solo administradores pueden crear garantías" },
        { status: 403 }
      )
    }

    const body = await request.json()
    const data = garantiaSchema.parse(body)
    const practica = await rejectIfPractica(data.ordenId, organizationId!)
    if (practica) return practica

    // Verificar que la orden existe, está entregada y pertenece a la org
    const { data: orden, error: ordenError } = await supabaseAdmin
      .from("ordenes_servicio")
      .select(`
        id,
        estado,
        numero_orden,
        dispositivo,
        organization_id,
        sucursal_id,
        public_token,
        clientes (*),
        organizations (id, nombre, nombre_mostrar, slug, moneda, zona_horaria),
        garantias (id)
      `)
      .eq("id", data.ordenId)
      .eq("organization_id", organizationId!)
      .single()

    if (ordenError || !orden) {
      return NextResponse.json(
        { error: "Orden no encontrada" },
        { status: 404 }
      )
    }

    if (orden.estado !== "ENTREGADO") {
      return NextResponse.json(
        { error: "Solo se puede crear garantía para órdenes entregadas" },
        { status: 400 }
      )
    }

    if (orden.garantias && orden.garantias.length > 0) {
      return NextResponse.json(
        { error: "Esta orden ya tiene una garantía registrada" },
        { status: 400 }
      )
    }

    // Calcular fechas: el vencimiento es un día calendario en la zona
    // horaria del taller (today + diasValidez), para que se renderice
    // exactamente ese día al formatear con la tz de la organización.
    const zonaHoraria = (orden.organizations as any)?.zona_horaria || DEFAULT_TIMEZONE

    const { data: garantia, error: createError } = await supabaseAdmin
      .from("garantias")
      .insert({
        orden_id: data.ordenId,
        dias_validez: data.diasValidez,
        fecha_inicio: new Date().toISOString(),
        fecha_vencimiento: addDaysInTimeZone(data.diasValidez, zonaHoraria),
        notas: data.notas || null,
        alcance: data.alcance ?? null,
        exclusiones: exclusionesConocidas(data.exclusiones),
      })
      .select()
      .single()

    if (createError) {
      throw createError
    }

    // Enviar notificación al cliente
    const cliente = orden.clientes as any
    const org = orden.organizations as any

    notificarGarantiaCreada({
      organizationId: organizationId!,
      sucursalId: (orden as any).sucursal_id ?? null,
      org,
      cliente,
      orden: orden as any,
      garantia,
    })

    return NextResponse.json({
      id: garantia.id,
      ordenId: garantia.orden_id,
      diasValidez: garantia.dias_validez,
      fechaInicio: garantia.fecha_inicio,
      fechaVencimiento: garantia.fecha_vencimiento,
      estado: garantia.estado,
      notas: garantia.notas,
      alcance: garantia.alcance ?? null,
      exclusiones: exclusionesConocidas(garantia.exclusiones),
      orden: {
        id: orden.id,
        numeroOrden: orden.numero_orden,
        dispositivo: orden.dispositivo,
        cliente: conTelefonoSegunPermiso(cliente, await puedeVerTelefonoClientes(role, organizationId!)),
      },
    }, { status: 201 })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error creating garantia:", error)
    return NextResponse.json(
      { error: "Error al crear garantía" },
      { status: 500 }
    )
  }
}
