import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { terminoDeBusquedaSeguro } from "@/lib/sucursal-ordenes"
import { validarClienteYSector } from "@/lib/referencias-cliente"
import {
  VEHICULO_SELECT,
  columnasVehiculo,
  formatVehiculo,
  normalizarPatente,
  vehiculoSchema,
} from "@/lib/vehiculos/vehiculo"
import { z } from "zod"

const entero = (valor: string | null, porDefecto: number, max: number) => {
  const n = Number.parseInt(valor ?? "", 10)
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : porDefecto
}

export async function GET(request: Request) {
  try {
    const { error, organizationId } = await requireAuth()
    if (error) return error

    const { searchParams } = new URL(request.url)
    const page = entero(searchParams.get("page"), 1, 100_000)
    const limit = entero(searchParams.get("limit"), 20, 100)
    const clienteId = searchParams.get("clienteId")
    const search = searchParams.get("search")?.trim() ?? ""

    let query = supabaseAdmin
      .from("vehiculos")
      .select(VEHICULO_SELECT, { count: "exact" })
      .eq("organization_id", organizationId!)

    if (clienteId) query = query.eq("cliente_id", clienteId)
    if (searchParams.get("sinCliente") === "true") query = query.is("cliente_id", null)

    const termino = search ? terminoDeBusquedaSeguro(search) : ""
    if (search && !termino.trim()) {
      return NextResponse.json({ data: [], total: 0, page, limit })
    }
    if (termino) {
      const { data: clientes, error: clientesError } = await supabaseAdmin
        .from("clientes")
        .select("id")
        .eq("organization_id", organizationId!)
        .ilike("nombre", `%${termino}%`)
        .limit(50)
      if (clientesError) throw clientesError

      const filtros = [`marca.ilike.%${termino}%`, `modelo.ilike.%${termino}%`, `chasis.ilike.%${termino}%`]
      // La patente está guardada sin espacios ni guiones: se busca igual, aunque esté incompleta.
      const patente = search.replace(/[^A-Za-z0-9]/g, "")
      if (patente) filtros.push(`patente.ilike.%${patente}%`)
      if (clientes?.length) filtros.push(`cliente_id.in.(${clientes.map((c) => c.id).join(",")})`)
      query = query.or(filtros.join(","))
    }

    const { data, error: dbError, count } = await query
      .order("updated_at", { ascending: false })
      .order("id", { ascending: true })
      .range((page - 1) * limit, page * limit - 1)
    if (dbError) throw dbError

    return NextResponse.json(
      { data: (data ?? []).map(formatVehiculo), total: count ?? 0, page, limit },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    console.error("Error fetching vehiculos:", error)
    return NextResponse.json({ error: "Error al obtener los vehículos" }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const { error, organizationId } = await requireAuth()
    if (error) return error

    const body = await request.json()
    const data = vehiculoSchema.parse(body)

    if (data.clienteId) {
      const errorCliente = await validarClienteYSector(organizationId!, data.clienteId)
      if (errorCliente) return NextResponse.json({ error: errorCliente }, { status: 400 })
    }

    const { data: vehiculo, error: dbError } = await supabaseAdmin
      .from("vehiculos")
      .insert({ ...columnasVehiculo(data), organization_id: organizationId! })
      .select(VEHICULO_SELECT)
      .single()

    if (dbError?.code === "23505") {
      return NextResponse.json(
        { error: `Ya tenés un vehículo con la patente ${normalizarPatente(data.patente)}` },
        { status: 409 }
      )
    }
    if (dbError) throw dbError

    return NextResponse.json(formatVehiculo(vehiculo), { status: 201 })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 })
    }
    console.error("Error creating vehiculo:", error)
    return NextResponse.json({ error: "Error al guardar el vehículo" }, { status: 500 })
  }
}
