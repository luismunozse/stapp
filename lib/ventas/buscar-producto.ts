import { supabaseAdmin } from "@/lib/supabase"

/** Tope de ventas que puede sumar la búsqueda por producto al filtro (va en un `id.in.(…)`). */
export const MAX_VENTAS_POR_PRODUCTO = 300

/**
 * Ventas de la organización que tienen un producto cuyo nombre (en la venta)
 * o código de inventario contiene `termino` (ya escapado para ilike).
 * Devuelve ids de venta sin repetir, a lo sumo MAX_VENTAS_POR_PRODUCTO.
 */
/**
 * Ids de ventas para la búsqueda de la lista: cliente, observaciones, producto
 * o código, sin distinguir tildes ni mayúsculas (buscar_ventas_ids, mig. 442).
 * Si la función no está (migración sin aplicar) cae en ventasConProducto, que
 * busca solo por producto con ilike. `busqueda` va sin escapar: la función
 * trata los comodines como texto.
 */
export async function ventasQueCoinciden(
  organizationId: string,
  busqueda: string,
  terminoIlike: string
): Promise<string[]> {
  if (!busqueda.trim()) return []
  let data: unknown = null
  let error: unknown = true
  try {
    const r = await supabaseAdmin.rpc("buscar_ventas_ids", {
      p_organization_id: organizationId,
      p_termino: busqueda.trim(),
      p_limite: MAX_VENTAS_POR_PRODUCTO,
    })
    data = r?.data
    error = r ? r.error : true
  } catch (e) {
    error = e
  }
  if (!error && Array.isArray(data)) {
    // RETURNS SETOF TEXT llega como lista de strings.
    return (data as unknown[]).map((x) => (typeof x === "string" ? x : (x as any)?.buscar_ventas_ids)).filter(Boolean)
  }
  return ventasConProducto(organizationId, terminoIlike)
}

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
