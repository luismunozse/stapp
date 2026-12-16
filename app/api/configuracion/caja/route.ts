import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"

/**
 * GET/PUT /api/configuracion/caja — si la org exige una caja abierta para vender
 * en el POS (migración 450). Solo ADMIN. Los demás roles lo leen de
 * /api/configuracion/operativa (posExigeCajaAbierta).
 *
 * Va aparte de PUT /api/configuracion por lo mismo que daños y garantías: si la
 * 450 no corrió, solo falla este guardado (con mensaje claro) y no el resto.
 */
export async function GET() {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error

    const { data, error: dbError } = await supabaseAdmin
      .from("organizations")
      .select("pos_exige_caja_abierta")
      .eq("id", organizationId!)
      .single()

    // Columna inexistente (450 sin correr): se lee como apagado.
    if (dbError || !data) return NextResponse.json({ exigeCajaAbierta: false })

    return NextResponse.json({ exigeCajaAbierta: data.pos_exige_caja_abierta === true })
  } catch (err) {
    console.error("Error leyendo la configuración de caja:", err)
    return NextResponse.json({ error: "Error al obtener la configuración de caja" }, { status: 500 })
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

    const exigeCajaAbierta = (body as { exigeCajaAbierta?: unknown } | null)?.exigeCajaAbierta
    if (typeof exigeCajaAbierta !== "boolean") {
      return NextResponse.json({ error: "exigeCajaAbierta debe ser verdadero o falso" }, { status: 400 })
    }

    const { error: dbError } = await supabaseAdmin
      .from("organizations")
      .update({ pos_exige_caja_abierta: exigeCajaAbierta })
      .eq("id", organizationId!)

    if (dbError) {
      console.error("Error guardando la configuración de caja:", dbError)
      return NextResponse.json({ error: "No se pudo guardar la configuración de caja" }, { status: 500 })
    }

    return NextResponse.json({ exigeCajaAbierta })
  } catch (err) {
    console.error("Error guardando la configuración de caja:", err)
    return NextResponse.json({ error: "No se pudo guardar la configuración de caja" }, { status: 500 })
  }
}
