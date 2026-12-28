import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"

/** El equipo se puede pasar a buscar: es lo primero que se busca en la pantalla. */
const LISTAS_PARA_RETIRAR = ["REPARADO", "SIN_FALLA_DETECTADA"]
const MAXIMO_POR_GRUPO = 50

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params

    // Obtener token de kiosco
    const { data: kiosk } = await supabaseAdmin
      .from("kiosk_tokens")
      .select(`
        id, name, config, organization_id,
        organizations (
          nombre, nombre_mostrar, logo_url,
          brand_color_primary, brand_color_secondary
        )
      `)
      .eq("token", token)
      .eq("activo", true)
      .single()

    if (!kiosk) {
      return NextResponse.json({ error: "Kiosco no encontrado" }, { status: 404 })
    }

    const config = kiosk.config as Record<string, unknown>
    const filterEstados = (config?.filter_estados as string[]) || []

    // Obtener órdenes activas (no entregadas, no canceladas)
    const activas = () => {
      const query = supabaseAdmin
        .from("ordenes_servicio")
        .select(`
          id, numero_orden, codigo_orden, dispositivo,
          tipo_dispositivo, marca, estado, fecha_ingreso,
          clientes (nombre)
        `)
        .eq("organization_id", kiosk.organization_id)
        .not("estado", "in", '("ENTREGADO","ENTREGADO_SIN_REPARACION","ENTREGADO_SIN_COBRO","CANCELADO","SIN_REPARACION")')
      return filterEstados.length > 0 ? query.in("estado", filterEstados) : query
    }

    // Dos consultas: con una sola y tope, en un taller con muchas órdenes las
    // listas podían quedar afuera. Entre las listas va primero la recién
    // terminada, para que no la tapen las que nadie pasó a buscar.
    const [listas, resto] = await Promise.all([
      activas()
        .in("estado", LISTAS_PARA_RETIRAR)
        .order("fecha_completado", { ascending: false, nullsFirst: false })
        .limit(MAXIMO_POR_GRUPO),
      activas()
        .not("estado", "in", `(${LISTAS_PARA_RETIRAR.map((e) => `"${e}"`).join(",")})`)
        .order("fecha_ingreso", { ascending: true })
        .limit(MAXIMO_POR_GRUPO),
    ])
    if (listas.error || resto.error) throw listas.error || resto.error
    const ordenes = [...(listas.data || []), ...(resto.data || [])]

    const org = kiosk.organizations as unknown as Record<string, unknown>

    return NextResponse.json({
      kiosk: {
        name: kiosk.name,
        config: kiosk.config,
      },
      organizacion: {
        nombre: org?.nombre_mostrar || org?.nombre || "",
        logoUrl: org?.logo_url || null,
        colorPrimary: org?.brand_color_primary || "#3b82f6",
        colorSecondary: org?.brand_color_secondary || "#1d4ed8",
      },
      ordenes: ordenes.map((o: Record<string, unknown>) => ({
        id: o.id,
        numeroOrden: o.numero_orden,
        codigoOrden: o.codigo_orden,
        dispositivo: o.dispositivo,
        tipoDispositivo: o.tipo_dispositivo,
        marca: o.marca,
        estado: o.estado,
        fechaIngreso: o.fecha_ingreso,
        clienteNombre: (o.clientes as Record<string, unknown>)?.nombre || "—",
      })),
    })
  } catch (error) {
    console.error("Error fetching kiosk data:", error)
    return NextResponse.json({ error: "Error interno" }, { status: 500 })
  }
}
