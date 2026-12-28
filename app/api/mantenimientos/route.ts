import { NextResponse } from "next/server"
import { z } from "zod"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { sucursalParaEscritura } from "@/lib/sucursal"
import { validarClienteYSector } from "@/lib/referencias-cliente"
import { MANTENIMIENTO_SELECT, formatMantenimiento, mantenimientoSchema } from "@/lib/mantenimientos/mantenimiento"
import { columnasFecha, columnasMantenimiento, hoyEnElTaller } from "@/lib/mantenimientos/validar.server"

export async function GET(request: Request) {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error

    const clienteId = new URL(request.url).searchParams.get("clienteId")
    if (!clienteId) return NextResponse.json({ error: "Falta el cliente" }, { status: 400 })

    const { data, error: dbError } = await supabaseAdmin
      .from("mantenimientos")
      .select(MANTENIMIENTO_SELECT)
      .eq("organization_id", organizationId!)
      .eq("cliente_id", clienteId)
      .order("activo", { ascending: false })
      .order("proxima_fecha", { ascending: true })
    if (dbError) throw dbError

    return NextResponse.json(
      { data: (data ?? []).map(formatMantenimiento) },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    console.error("Error fetching mantenimientos:", error)
    return NextResponse.json({ error: "Error al obtener los mantenimientos" }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const { error, session, organizationId, userId, role } = await requireAdmin()
    if (error) return error

    const data = mantenimientoSchema.parse(await request.json())
    if (data.proximaFecha < (await hoyEnElTaller(organizationId!))) {
      return NextResponse.json({ error: "La fecha tiene que ser de hoy en adelante" }, { status: 400 })
    }

    const errorCliente = await validarClienteYSector(organizationId!, data.clienteId)
    if (errorCliente) return NextResponse.json({ error: errorCliente }, { status: 400 })

    const sucursalId = await sucursalParaEscritura({
      role,
      organizationId: organizationId!,
      userSucursalId: session!.user.sucursalId ?? null,
    })
    const r = await columnasMantenimiento(organizationId!, sucursalId, data)
    if ("error" in r) return NextResponse.json({ error: r.error }, { status: 400 })

    const { data: fila, error: dbError } = await supabaseAdmin
      .from("mantenimientos")
      .insert({
        ...r.columnas,
        ...columnasFecha(data.proximaFecha),
        organization_id: organizationId!,
        cliente_id: data.clienteId,
        sucursal_id: sucursalId,
        created_by: userId!,
      })
      .select(MANTENIMIENTO_SELECT)
      .single()
    if (dbError) throw dbError

    return NextResponse.json(formatMantenimiento(fila), { status: 201 })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 })
    }
    console.error("Error creating mantenimiento:", error)
    return NextResponse.json({ error: "Error al guardar el mantenimiento" }, { status: 500 })
  }
}
