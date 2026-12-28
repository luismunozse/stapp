import { NextResponse } from "next/server"
import { z } from "zod"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { proximaDesde } from "@/lib/mantenimientos/fechas"
import { MANTENIMIENTO_SELECT, formatMantenimiento, mantenimientoEditSchema } from "@/lib/mantenimientos/mantenimiento"
import { columnasFecha, columnasMantenimiento, hoyEnElTaller } from "@/lib/mantenimientos/validar.server"

type Ctx = { params: Promise<{ id: string }> }

const noEncontrado = () => NextResponse.json({ error: "Mantenimiento no encontrado" }, { status: 404 })

async function leer(id: string, organizationId: string) {
  const { data, error } = await supabaseAdmin
    .from("mantenimientos")
    .select("id, sucursal_id, dia_del_mes, cada_meses, proxima_fecha")
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle()
  if (error) throw error
  return data
}

/** Hay una sola orden por mantenimiento y día: volver a uno ya usado no crearía ninguna. */
async function ordenDeEseDia(id: string, organizationId: string, fecha: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from("ordenes_servicio")
    .select("codigo_orden, numero_orden")
    .eq("organization_id", organizationId)
    .eq("mantenimiento_id", id)
    .eq("mantenimiento_fecha", fecha)
    .maybeSingle()
  if (error) throw error
  return data ? (data.codigo_orden ?? `#${data.numero_orden}`) : null
}

async function guardar(id: string, organizationId: string, cambios: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin
    .from("mantenimientos")
    .update({ ...cambios, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("organization_id", organizationId)
    .select(MANTENIMIENTO_SELECT)
    .maybeSingle()
  if (error) throw error
  return data ? NextResponse.json(formatMantenimiento(data)) : noEncontrado()
}

function responderError(error: unknown, accion: string) {
  if (error instanceof z.ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 })
  }
  console.error(`Error al ${accion} el mantenimiento:`, error)
  return NextResponse.json({ error: `Error al ${accion} el mantenimiento` }, { status: 500 })
}

export async function PUT(request: Request, { params }: Ctx) {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error
    const { id } = await params

    const data = mantenimientoEditSchema.parse(await request.json())
    const actual = await leer(id, organizationId!)
    if (!actual) return noEncontrado()

    // Sin cambiar la fecha se conserva el día elegido: si es el 31 y ahora toca
    // el 28 de febrero, tomarlo de la fecha lo dejaría en 28 para siempre.
    const nuevaFecha = data.proximaFecha && data.proximaFecha !== actual.proxima_fecha ? data.proximaFecha : null
    if (nuevaFecha) {
      if (nuevaFecha < (await hoyEnElTaller(organizationId!))) {
        return NextResponse.json({ error: "La fecha tiene que ser de hoy en adelante" }, { status: 400 })
      }
      const yaCreada = await ordenDeEseDia(id, organizationId!, nuevaFecha)
      if (yaCreada) {
        return NextResponse.json(
          { error: `Ese día ya se creó la orden ${yaCreada}. Elegí otra fecha, o borrá esa orden para que se cree de nuevo.` },
          { status: 409 }
        )
      }
    }

    const r = await columnasMantenimiento(organizationId!, actual.sucursal_id, data)
    if ("error" in r) return NextResponse.json({ error: r.error }, { status: 400 })

    return await guardar(id, organizationId!, {
      ...r.columnas,
      ...(nuevaFecha ? columnasFecha(nuevaFecha) : {}),
    })
  } catch (error) {
    return responderError(error, "guardar")
  }
}

/** Pausar y reanudar. */
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error
    const { id } = await params

    const { activo } = z.object({ activo: z.boolean() }).parse(await request.json())
    const actual = await leer(id, organizationId!)
    if (!actual) return noEncontrado()

    // Al reanudar no se generan los meses que estuvo en pausa.
    return await guardar(id, organizationId!, activo
      ? {
          activo,
          proxima_fecha: proximaDesde(
            await hoyEnElTaller(organizationId!), actual.proxima_fecha, actual.dia_del_mes, actual.cada_meses
          ),
        }
      : { activo })
  } catch (error) {
    return responderError(error, "cambiar")
  }
}

/** Las órdenes que ya generó quedan (ON DELETE SET NULL). */
export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error
    const { id } = await params

    const { data, error: dbError } = await supabaseAdmin
      .from("mantenimientos")
      .delete()
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .select("id")
      .maybeSingle()
    if (dbError) throw dbError
    return data ? NextResponse.json({ ok: true }) : noEncontrado()
  } catch (error) {
    return responderError(error, "eliminar")
  }
}
