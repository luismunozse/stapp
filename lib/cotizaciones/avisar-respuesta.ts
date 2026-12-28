import { supabaseAdmin } from "@/lib/supabase"
import { formatMontoPublico } from "@/lib/monto-publico"

/**
 * Avisa en la campanita que el cliente respondió un presupuesto desde su enlace: a los
 * administradores y a quien lo hizo. El push sale solo (cron avisos-push).
 *
 * Nunca lanza: la respuesta del cliente ya quedó guardada.
 */
export async function avisarRespuestaPresupuesto(
  cotizacionId: string,
  respuesta: "aprobado" | "rechazado",
  motivo?: string | null,
): Promise<void> {
  try {
    const { data: cotizacion, error } = await supabaseAdmin
      .from("cotizaciones")
      .select("id, organization_id, numero_cotizacion, total, created_by, cliente_id, clientes (nombre), organizations (moneda)")
      .eq("id", cotizacionId)
      .single()
    if (error || !cotizacion) throw error ?? new Error("Cotización no encontrada")

    const { data: usuarios, error: usuariosError } = await supabaseAdmin
      .from("users")
      .select("id, rol")
      .eq("organization_id", cotizacion.organization_id)
      .is("deleted_at", null)
      .is("acceso_bloqueado_at", null)
    if (usuariosError) throw usuariosError

    const destinatarios = (usuarios ?? []).filter((u) => u.rol === "ADMIN" || u.id === cotizacion.created_by)
    if (destinatarios.length === 0) return

    const cliente = (cotizacion.clientes as { nombre?: string } | null)?.nombre || "El cliente"
    const moneda = (cotizacion.organizations as { moneda?: string } | null)?.moneda
    const monto = formatMontoPublico(Number(cotizacion.total) || 0, moneda)

    const { error: insertError } = await supabaseAdmin.from("user_notifications").insert(
      destinatarios.map((u) => ({
        organization_id: cotizacion.organization_id,
        user_id: u.id,
        title: `Presupuesto ${cotizacion.numero_cotizacion} ${respuesta}`,
        body: `${cliente} · ${monto}${motivo ? `. Motivo: ${motivo.slice(0, 200)}` : ""}`,
        type: respuesta === "aprobado" ? "PRESUPUESTO_APROBADO" : "PRESUPUESTO_RECHAZADO",
        icon: "receipt",
        action_url: `/cotizaciones/${cotizacion.id}`,
        cliente_id: cotizacion.cliente_id ?? null,
      })),
    )
    if (insertError) throw insertError
  } catch (error) {
    console.error("[presupuesto] no se pudo avisar al taller la respuesta del cliente", cotizacionId, error)
  }
}
