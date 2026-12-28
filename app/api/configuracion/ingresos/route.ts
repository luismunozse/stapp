import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { isMissingColumnError } from "@/lib/db-errors"

/**
 * GET/PUT /api/configuracion/ingresos — si la org cuenta como ingreso solo
 * los servicios (migración 457). Solo ADMIN. El resumen de ingresos lee la
 * columna por su cuenta (lib/reportes/ingresos-solo-servicios.ts).
 *
 * Va aparte de PUT /api/configuracion por lo mismo que daños y garantías: si la
 * 457 no corrió, solo falla este guardado (con mensaje claro) y no el resto.
 */
export async function GET() {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error

    const { data, error: dbError } = await supabaseAdmin
      .from("organizations")
      .select("ingresos_solo_servicios")
      .eq("id", organizationId!)
      .single()

    // Columna inexistente (457 sin correr): se lee como apagado.
    if (isMissingColumnError(dbError)) return NextResponse.json({ soloServicios: false })
    if (dbError || !data) throw dbError ?? new Error("Organización no encontrada")

    return NextResponse.json({ soloServicios: data.ingresos_solo_servicios === true })
  } catch (err) {
    console.error("Error leyendo la configuración de ingresos:", err)
    return NextResponse.json({ error: "Error al obtener la configuración de ingresos" }, { status: 500 })
  }
}

export async function PUT(request: Request) {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: "Datos inválidos" }, { status: 400 })
    }

    const soloServicios = (body as { soloServicios?: unknown } | null)?.soloServicios
    if (typeof soloServicios !== "boolean") {
      return NextResponse.json({ error: "soloServicios debe ser verdadero o falso" }, { status: 400 })
    }

    const { error: dbError } = await supabaseAdmin
      .from("organizations")
      .update({ ingresos_solo_servicios: soloServicios })
      .eq("id", organizationId!)

    if (dbError) {
      console.error("Error guardando la configuración de ingresos:", dbError)
      return NextResponse.json({ error: "No se pudo guardar la configuración de ingresos" }, { status: 500 })
    }

    return NextResponse.json({ soloServicios })
  } catch (err) {
    console.error("Error guardando la configuración de ingresos:", err)
    return NextResponse.json({ error: "No se pudo guardar la configuración de ingresos" }, { status: 500 })
  }
}
