import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { puedeVerTelefonoClientes } from "@/lib/telefono-cliente"
import { supabaseAdmin } from "@/lib/supabase"
import { aplicarAlcanceOrdenes, resolverAlcanceOrdenesDeSesion } from "@/lib/ordenes/alcance-lectura"
import { ESTADOS_SIN_VENCIMIENTO_IN, diasParaVencer } from "@/lib/ordenes/vencimiento"
import { zonaHorariaDeOrganizacion } from "@/lib/notas-credito/listado"

export async function GET(request: Request) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error
    const verTelefono = await puedeVerTelefonoClientes(role, organizationId!)

    const { searchParams } = new URL(request.url)
    const desde = searchParams.get("desde") || ""
    const hasta = searchParams.get("hasta") || ""

    let query = supabaseAdmin
      .from("ordenes_servicio")
      .select(`
        id,
        numero_orden,
        codigo_orden,
        dispositivo,
        tipo_dispositivo,
        marca,
        estado,
        fecha_prometida,
        fecha_ingreso,
        presupuesto,
        clientes (id, nombre, telefono),
        users:tecnico_id (id, nombre)
      `)
      .eq("organization_id", organizationId!)
      .not("fecha_prometida", "is", null)
      .not("estado", "in", ESTADOS_SIN_VENCIMIENTO_IN)
      .order("fecha_prometida", { ascending: true })

    // A technician sees only what is assigned to them (any branch); the branch
    // scope below is a superset of that for them, and the only limit for the rest.
    if (role === "TECNICO") {
      query = query.eq("tecnico_id", userId!)
    }

    const alcance = await resolverAlcanceOrdenesDeSesion({
      role: role ?? null,
      userId,
      userSucursalId: session!.user.sucursalId ?? null,
    })
    query = aplicarAlcanceOrdenes(query, alcance)

    // Filter by date range if provided (for calendar month view)
    if (desde) {
      query = query.gte("fecha_prometida", `${desde}T00:00:00`)
    }
    if (hasta) {
      query = query.lte("fecha_prometida", `${hasta}T23:59:59`)
    }

    const [{ data: ordenes, error: dbError }, zonaHoraria] = await Promise.all([
      query,
      zonaHorariaDeOrganizacion(organizationId!),
    ])

    if (dbError) throw dbError

    let totalVencidas = 0
    let totalHoy = 0

    const items = (ordenes || []).map((orden) => {
      // Días calendario del taller, igual que las etiquetas de la lista de órdenes.
      // Con el día del servidor (UTC), desde las 21:00 lo de hoy figuraba vencido.
      const dias = diasParaVencer(orden.fecha_prometida, orden.estado, zonaHoraria) ?? 0

      let urgencia: "vencida" | "hoy" | "futuro" = "futuro"
      if (dias < 0) {
        urgencia = "vencida"
        totalVencidas++
      } else if (dias === 0) {
        urgencia = "hoy"
        totalHoy++
      }

      return {
        id: orden.id,
        numeroOrden: orden.numero_orden,
        codigoOrden: orden.codigo_orden,
        dispositivo: orden.dispositivo,
        tipoDispositivo: orden.tipo_dispositivo,
        marca: orden.marca,
        estado: orden.estado,
        fechaPrometida: orden.fecha_prometida,
        fechaIngreso: orden.fecha_ingreso,
        presupuesto: orden.presupuesto,
        urgencia,
        cliente: orden.clientes ? {
          id: (orden.clientes as any).id,
          nombre: (orden.clientes as any).nombre,
          telefono: verTelefono ? (orden.clientes as any).telefono : null,
        } : null,
        tecnico: orden.users ? {
          id: (orden.users as any).id,
          nombre: (orden.users as any).nombre,
        } : null,
      }
    })

    return NextResponse.json({
      ordenes: items,
      totalVencidas,
      totalHoy,
      totalUrgentes: totalVencidas + totalHoy,
    }, {
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    })
  } catch (error) {
    console.error("Error fetching compromisos:", error)
    return NextResponse.json(
      { error: "Error al obtener compromisos" },
      { status: 500 }
    )
  }
}
