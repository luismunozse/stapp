import { supabaseAdmin } from "@/lib/supabase"

/**
 * A nombre de quién queda la reserva de repuestos cuando aprueba el cliente, que no tiene usuario:
 * quien hizo el presupuesto y, si ya no está en el taller o no se sabe, un administrador.
 *
 * Tiene que ser un usuario real: `movimientos_inventario.usuario_id` apunta a `users`, y con un
 * nombre inventado la base rechaza la aprobación entera.
 *
 * Nunca lanza: sin productos del inventario no hay movimiento que anotar y se puede aprobar igual.
 */
export async function autorDeReserva(organizationId: string, createdBy: string | null | undefined): Promise<string> {
  const { data, error } = await supabaseAdmin
    .from("users")
    .select("id, rol")
    .eq("organization_id", organizationId)
    .is("deleted_at", null)
    .order("created_at", { ascending: true })
  const usuarios = Array.isArray(data) ? data : []
  const autor = usuarios.find((u) => u.id === createdBy) ?? usuarios.find((u) => u.rol === "ADMIN")
  if (autor) return autor.id
  console.error("[presupuesto] sin usuario para anotar la reserva", organizationId, error)
  return "system-public"
}
