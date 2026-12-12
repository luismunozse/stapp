import { NextResponse } from "next/server"
import { z } from "zod"
import { requireInventarioAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"

const schema = z.object({
  // Las escrituras a reemplazar, tal como están en la base.
  variantes: z.array(z.string().min(1)).min(1, "Elegí al menos una categoría").max(50),
  destino: z
    .string()
    .trim()
    .min(1, "El nombre de la categoría no puede quedar vacío")
    .max(100, "El nombre de la categoría es demasiado largo"),
})

// POST /api/inventario/categorias/unificar
// Pasa todos los ítems de las `variantes` a la categoría `destino`, archivados
// incluidos (así un ítem que se desarchiva no trae la escritura vieja).
export async function POST(request: Request) {
  try {
    const { error, organizationId } = await requireInventarioAccess()
    if (error) return error

    const { variantes, destino } = schema.parse(await request.json())
    // Las que ya se llaman como el destino no cambian.
    const aCambiar = [...new Set(variantes)].filter((v) => v !== destino)
    if (aCambiar.length === 0) {
      return NextResponse.json({ actualizados: 0 })
    }

    const { data, error: dbError } = await supabaseAdmin
      .from("inventario")
      .update({ categoria: destino, updated_at: new Date().toISOString() })
      .eq("organization_id", organizationId!)
      .in("categoria", aCambiar)
      .select("id")
    if (dbError) throw dbError

    return NextResponse.json({ actualizados: data?.length ?? 0 })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0].message }, { status: 400 })
    }
    console.error("Error unificando categorías de inventario:", error)
    return NextResponse.json({ error: "Error al unificar las categorías" }, { status: 500 })
  }
}
