import { supabaseAdmin } from "@/lib/supabase"

/**
 * ¿Hay una sesión de caja ABIERTA donde cae una venta?
 *
 * El arqueo de una sesión suma los movimientos de SU sucursal desde que se abrió
 * (app/api/caja/sesiones/[id]/cerrar), así que "caja abierta" para una venta es
 * una sesión abierta en la sucursal de la venta. Con `sucursalId` null (org sin
 * sucursal resuelta) vale cualquier sesión abierta de la organización.
 *
 * Devuelve null si la consulta falla: quien llama decide qué hacer con la duda.
 * `limit(1)` y no `maybeSingle()`: con sucursalId null puede haber varias
 * abiertas y maybeSingle daría error en vez de "sí".
 */
export async function haySesionCajaAbierta(
  organizationId: string,
  sucursalId: string | null
): Promise<boolean | null> {
  let query = supabaseAdmin
    .from("sesiones_caja")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("estado", "ABIERTA")
  if (sucursalId) query = query.eq("sucursal_id", sucursalId)
  const { data, error } = await query.limit(1)
  if (error) return null
  return Array.isArray(data) && data.length > 0
}
