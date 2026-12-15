import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { conTelefonoSegunPermiso, puedeVerTelefonoClientes } from "@/lib/telefono-cliente"
import { supabaseAdmin } from "@/lib/supabase"
import { addDaysInTimeZone, DEFAULT_TIMEZONE } from "@/lib/timezone"
import { z } from "zod"
import { ALCANCES_CUBIERTOS, EXCLUSIONES_GARANTIA, exclusionesConocidas } from "@/lib/garantias/cobertura"
import { formatReclamos } from "@/lib/garantias/formato"
import { aplicarAlcanceOrdenes, resolverAlcanceOrdenesPorId } from "@/lib/ordenes/alcance-lectura"

const updateGarantiaSchema = z.object({
  estado: z.enum(["ACTIVA", "VENCIDA", "RECLAMADA"]).optional(),
  notas: z.string().optional(),
  diasValidez: z.number().int().positive().optional(),
  alcance: z.enum(ALCANCES_CUBIERTOS).nullable().optional(),
  exclusiones: z.array(z.enum(EXCLUSIONES_GARANTIA)).optional(),
})

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error

    const { id } = await params

    // Out of scope = same 404 as a missing warranty (the inner join drops the row).
    const alcance = await resolverAlcanceOrdenesPorId({
      role,
      userId,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    const query = supabaseAdmin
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
      .eq("id", id)
      .eq("ordenes_servicio.organization_id", organizationId!)

    const { data: garantia, error: dbError } = await aplicarAlcanceOrdenes(query, alcance, {
      referencedTable: "ordenes_servicio",
    }).single()

    if (dbError || !garantia) {
      return NextResponse.json(
        { error: "Garantía no encontrada" },
        { status: 404 }
      )
    }

    // Actualizar si está vencida
    const hoy = new Date()
    if (garantia.estado === "ACTIVA" && new Date(garantia.fecha_vencimiento) < hoy) {
      await supabaseAdmin
        .from("garantias")
        .update({ estado: "VENCIDA" })
        .eq("id", id)
      garantia.estado = "VENCIDA"
    }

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
      createdAt: garantia.created_at,
      orden: {
        id: garantia.ordenes_servicio.id,
        numeroOrden: garantia.ordenes_servicio.numero_orden,
        dispositivo: garantia.ordenes_servicio.dispositivo,
        cliente: conTelefonoSegunPermiso(
          garantia.ordenes_servicio.clientes,
          await puedeVerTelefonoClientes(role, organizationId!)
        ),
      },
      reclamos: formatReclamos(garantia.reclamos_garantia),
    })
  } catch (error) {
    console.error("Error fetching garantia:", error)
    return NextResponse.json(
      { error: "Error al obtener garantía" },
      { status: 500 }
    )
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { error, organizationId, role } = await requireAuth()
    if (error) return error

    if (role !== "ADMIN") {
      return NextResponse.json(
        { error: "Solo administradores pueden modificar garantías" },
        { status: 403 }
      )
    }

    const { id } = await params
    const body = await request.json()
    const data = updateGarantiaSchema.parse(body)

    // Verificar que la garantía existe y pertenece a la org
    const { data: existing, error: fetchError } = await supabaseAdmin
      .from("garantias")
      .select("id, fecha_inicio, estado, ordenes_servicio!inner(organization_id, organizations(zona_horaria))")
      .eq("id", id)
      .single()

    if (fetchError || !existing) {
      return NextResponse.json(
        { error: "Garantía no encontrada" },
        { status: 404 }
      )
    }

    const ordenOrgId = (existing.ordenes_servicio as any)?.organization_id
    if (ordenOrgId !== organizationId) {
      return NextResponse.json(
        { error: "No autorizado" },
        { status: 403 }
      )
    }

    const updateData: Record<string, any> = {}
    if (data.estado !== undefined) updateData.estado = data.estado
    if (data.notas !== undefined) updateData.notas = data.notas
    if (data.alcance !== undefined) updateData.alcance = data.alcance
    if (data.exclusiones !== undefined) updateData.exclusiones = exclusionesConocidas(data.exclusiones)

    // Editar días de validez: recalcular fecha_vencimiento desde fecha_inicio
    // respetando la zona horaria de la org (mismo helper que la creación).
    if (data.diasValidez !== undefined) {
      const zonaHoraria =
        (existing.ordenes_servicio as any)?.organizations?.zona_horaria || DEFAULT_TIMEZONE
      const fechaInicio = (existing as any).fecha_inicio
        ? new Date((existing as any).fecha_inicio)
        : new Date()
      updateData.dias_validez = data.diasValidez
      const nuevaFechaVencimiento = addDaysInTimeZone(
        data.diasValidez,
        zonaHoraria,
        fechaInicio
      )
      updateData.fecha_vencimiento = nuevaFechaVencimiento

      // Re-sincronizar estado según el nuevo vencimiento, salvo que el caller
      // mande un estado explícito o la garantía esté RECLAMADA (no se toca).
      const estadoActual = (existing as any).estado
      if (data.estado === undefined && estadoActual !== "RECLAMADA") {
        const vencida = new Date(nuevaFechaVencimiento) < new Date()
        if (vencida && estadoActual === "ACTIVA") {
          updateData.estado = "VENCIDA"
        } else if (!vencida && estadoActual === "VENCIDA") {
          // Extender una garantía vencida la reactiva.
          updateData.estado = "ACTIVA"
        }
      }
    }

    const { data: garantia, error: updateError } = await supabaseAdmin
      .from("garantias")
      .update(updateData)
      .eq("id", id)
      .select(`
        *,
        ordenes_servicio (
          id,
          numero_orden,
          dispositivo,
          clientes (*)
        ),
        reclamos_garantia (*)
      `)
      .single()

    if (updateError) {
      throw updateError
    }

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
        id: garantia.ordenes_servicio.id,
        numeroOrden: garantia.ordenes_servicio.numero_orden,
        dispositivo: garantia.ordenes_servicio.dispositivo,
        cliente: conTelefonoSegunPermiso(
          garantia.ordenes_servicio.clientes,
          await puedeVerTelefonoClientes(role, organizationId!)
        ),
      },
      reclamos: formatReclamos(garantia.reclamos_garantia),
    })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error updating garantia:", error)
    return NextResponse.json(
      { error: "Error al actualizar garantía" },
      { status: 500 }
    )
  }
}
