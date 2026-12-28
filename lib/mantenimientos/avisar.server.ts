import { supabaseAdmin } from "@/lib/supabase"

/**
 * Campanita a los administradores del taller y al técnico asignado (el push sale
 * solo, cron avisos-push). Al cliente no se le escribe: una orden que se crea
 * sola no puede mandarle "recibimos tu equipo".
 *
 * Nunca lanza: la orden ya quedó guardada.
 */
export async function avisarAlTaller(aviso: {
  organizationId: string
  clienteId: string
  ordenId?: string
  tecnicoId?: string | null
  title: string
  body: string
  actionUrl: string
}): Promise<void> {
  try {
    const { data, error } = await supabaseAdmin
      .from("users")
      .select("id, rol")
      .eq("organization_id", aviso.organizationId)
      .in("rol", ["ADMIN", "TECNICO"])
      .is("deleted_at", null)
      .is("acceso_bloqueado_at", null)
    if (error) throw error

    const destinatarios = ((data ?? []) as { id: string; rol: string }[]).filter(
      (u) => u.rol === "ADMIN" || u.id === aviso.tecnicoId
    )
    if (destinatarios.length === 0) return

    const { error: insertError } = await supabaseAdmin.from("user_notifications").insert(
      destinatarios.map((u) => ({
        organization_id: aviso.organizationId,
        user_id: u.id,
        title: aviso.title,
        body: aviso.body,
        type: "MANTENIMIENTO",
        icon: "calendar-clock",
        action_url: aviso.actionUrl,
        orden_id: aviso.ordenId ?? null,
        cliente_id: aviso.clienteId,
      }))
    )
    if (insertError) throw insertError
  } catch (error) {
    console.error("[mantenimientos] no se pudo avisar al taller:", aviso.organizationId, error)
  }
}
