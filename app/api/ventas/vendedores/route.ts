import { NextResponse } from "next/server"
import { requirePosAccess, soloVeSusVentas } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"

// GET /api/ventas/vendedores
// Quiénes pueden figurar como vendedor de una venta (vendedores, admins,
// técnicos que operan el POS), para el filtro de la lista. Solo ADMIN: los
// demás roles ven únicamente sus propias ventas.
export async function GET() {
  try {
    const { error, organizationId, role } = await requirePosAccess()
    if (error) return error
    if (soloVeSusVentas(role)) return NextResponse.json({ vendedores: [] })

    const { data, error: dbError } = await supabaseAdmin
      .from("users")
      .select("id, nombre, rol")
      .eq("organization_id", organizationId!)
      .is("deleted_at", null)
      .in("rol", ["ADMIN", "VENDEDOR", "TECNICO"])
      .order("nombre", { ascending: true })
    if (dbError) throw dbError

    return NextResponse.json({
      vendedores: (data || []).map((u: any) => ({ id: u.id, nombre: u.nombre || "Sin nombre" })),
    })
  } catch (error) {
    console.error("Error listando vendedores de ventas:", error)
    return NextResponse.json({ error: "Error al listar vendedores" }, { status: 500 })
  }
}
