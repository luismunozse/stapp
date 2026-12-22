import { NextResponse } from "next/server"
import { requireAdmin, requireAuth } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { validarClienteYSector } from "@/lib/referencias-cliente"
import { VEHICULO_SELECT, columnasVehiculo, formatVehiculo, vehiculoEditSchema } from "@/lib/vehiculos/vehiculo"
import { z } from "zod"

type Ctx = { params: Promise<{ id: string }> }

const noEncontrado = () => NextResponse.json({ error: "Vehículo no encontrado" }, { status: 404 })

export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { error, organizationId } = await requireAuth()
    if (error) return error
    const { id } = await params

    const { data, error: dbError } = await supabaseAdmin
      .from("vehiculos")
      .select(VEHICULO_SELECT)
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .maybeSingle()
    if (dbError) throw dbError
    if (!data) return noEncontrado()

    return NextResponse.json(formatVehiculo(data), { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("Error fetching vehiculo:", error)
    return NextResponse.json({ error: "Error al obtener el vehículo" }, { status: 500 })
  }
}

export async function PUT(request: Request, { params }: Ctx) {
  try {
    const { error, organizationId } = await requireAuth()
    if (error) return error
    const { id } = await params

    const data = vehiculoEditSchema.parse(await request.json())
    if (data.clienteId) {
      const errorCliente = await validarClienteYSector(organizationId!, data.clienteId)
      if (errorCliente) return NextResponse.json({ error: errorCliente }, { status: 400 })
    }

    const { data: vehiculo, error: dbError } = await supabaseAdmin
      .from("vehiculos")
      .update({ ...columnasVehiculo(data), updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .select(VEHICULO_SELECT)
      .maybeSingle()

    if (dbError?.code === "23505") {
      return NextResponse.json({ error: `Ya tenés un vehículo con la patente ${data.patente}` }, { status: 409 })
    }
    if (dbError) throw dbError
    if (!vehiculo) return noEncontrado()

    return NextResponse.json(formatVehiculo(vehiculo))
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 })
    }
    console.error("Error updating vehiculo:", error)
    return NextResponse.json({ error: "Error al guardar el vehículo" }, { status: 500 })
  }
}

// Las órdenes quedan: solo pierden el vínculo (ON DELETE SET NULL).
export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error
    const { id } = await params

    const { data, error: dbError } = await supabaseAdmin
      .from("vehiculos")
      .delete()
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .select("id")
      .maybeSingle()
    if (dbError) throw dbError
    if (!data) return noEncontrado()

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error("Error deleting vehiculo:", error)
    return NextResponse.json({ error: "Error al eliminar el vehículo" }, { status: 500 })
  }
}
