import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { traerTodas } from "@/lib/supabase-paginar"
import { agruparCategorias, type VarianteCategoria } from "@/lib/inventario/calidad-datos"

// GET /api/inventario/categorias
// Las categorías que usa el inventario activo de la org, agrupadas por clave
// ("Pantalla" y "Pantallas" son un solo grupo con dos escrituras). Alimenta el
// filtro de la lista y el diálogo de unificar.
export async function GET() {
  try {
    const { error, organizationId } = await requireAuth()
    if (error) return error

    const { data: filas, error: dbError } = await traerTodas<{ categoria: string | null }>(() =>
      supabaseAdmin
        .from("inventario")
        .select("categoria")
        .eq("organization_id", organizationId!)
        .is("deleted_at", null)
        .order("id")
    )
    if (dbError) throw dbError

    const conteo = new Map<string, number>()
    for (const { categoria } of filas) {
      if (categoria) conteo.set(categoria, (conteo.get(categoria) ?? 0) + 1)
    }
    const variantes: VarianteCategoria[] = [...conteo].map(([nombre, cantidad]) => ({ nombre, cantidad }))

    return NextResponse.json(
      { grupos: agruparCategorias(variantes) },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    console.error("Error fetching categorias de inventario:", error)
    return NextResponse.json({ error: "Error al obtener las categorías" }, { status: 500 })
  }
}
