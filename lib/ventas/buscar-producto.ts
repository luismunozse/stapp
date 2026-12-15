import { supabaseAdmin } from "@/lib/supabase"

/** Tope de ventas que puede sumar la búsqueda por producto al filtro (va en un `id.in.(…)`). */
export const MAX_VENTAS_POR_PRODUCTO = 300

/**
 * Ventas de la organización que tienen un producto cuyo nombre (en la venta)
 * o código de inventario contiene `termino` (ya escapado para ilike).
 * Devuelve ids de venta sin repetir, a lo sumo MAX_VENTAS_POR_PRODUCTO.
 */
export async function ventasConProducto(organizationId: string, termino: string): Promise<string[]> {
  if (!termino) return []

  const porDescripcion = supabaseAdmin
    .from("items_venta")
    .select("venta_id, ventas!inner(organization_id)")
    .eq("ventas.organization_id", organizationId)
    .ilike("descripcion", `%${termino}%`)
    .limit(1000)

  const porCodigo = (async () => {
    const { data: inv } = await supabaseAdmin
      .from("inventario")
      .select("id")
      .eq("organization_id", organizationId)
      .ilike("codigo", `%${termino}%`)
      .limit(50)
    const ids = (inv || []).map((i: { id: string }) => i.id)
    if (ids.length === 0) return { data: [] as { venta_id: string }[] }
    return supabaseAdmin
      .from("items_venta")
      .select("venta_id, ventas!inner(organization_id)")
      .eq("ventas.organization_id", organizationId)
      .in("inventario_id", ids)
      .limit(1000)
  })()

  const [a, b] = await Promise.all([porDescripcion, porCodigo])
  const ids = new Set<string>()
  for (const fila of [...(a.data || []), ...(b.data || [])] as { venta_id: string }[]) {
    if (fila.venta_id) ids.add(fila.venta_id)
    if (ids.size >= MAX_VENTAS_POR_PRODUCTO) break
  }
  return [...ids]
}
