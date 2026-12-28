import { supabaseAdmin } from "@/lib/supabase"
import { sendDelegacionArcaAprobadaEmail } from "@/lib/email"

interface Administrador {
  id: string
  nombre: string | null
  email: string | null
}

async function avisarEnCampanita(organizationId: string, cuit: string, admins: Administrador[]): Promise<boolean> {
  const { error } = await supabaseAdmin.from("user_notifications").insert(
    admins.map((u) => ({
      organization_id: organizationId,
      user_id: u.id,
      title: "Facturación electrónica habilitada",
      body: `Verificamos el CUIT ${cuit}. Entrá a Configuración y tocá "Probar conexión" para empezar a facturar.`,
      type: "FACTURACION_ARCA",
      icon: "receipt",
      action_url: "/configuracion?tab=facturacion#ajuste-arca",
    }))
  )
  if (error) console.error("[facturacion] no se pudo dejar el aviso de delegación aprobada:", error.message)
  return !error
}

async function avisarPorCorreo(organizationId: string, cuit: string, admins: Administrador[]): Promise<boolean> {
  const { data: org, error } = await supabaseAdmin
    .from("organizations")
    .select("nombre, nombre_mostrar, slug")
    .eq("id", organizationId)
    .maybeSingle()
  if (error || !org) {
    console.error("[facturacion] no se pudo leer el taller para avisarle por correo:", error?.message ?? organizationId)
    return false
  }

  const envios = await Promise.allSettled(
    admins.flatMap((u) =>
      u.email
        ? [
            sendDelegacionArcaAprobadaEmail({
              email: u.email,
              nombre: u.nombre,
              organizationName: org.nombre_mostrar || org.nombre,
              slug: org.slug,
              cuit,
            }),
          ]
        : []
    )
  )
  for (const envio of envios) {
    if (envio.status === "rejected") {
      console.error("[facturacion] falló un correo de delegación aprobada:", envio.reason)
    }
  }
  return envios.some((envio) => envio.status === "fulfilled")
}

/**
 * Le avisa al taller que STApp verificó su CUIT y ya puede probar la conexión: campanita
 * (el push sale solo, cron avisos-push) y correo a cada administrador activo.
 *
 * Nunca lanza, porque la aprobación ya quedó guardada. Devuelve `false` si el aviso no
 * salió por ningún lado, para que el superadmin sepa que tiene que avisar a mano.
 */
export async function avisarDelegacionAprobada({
  organizationId,
  cuit,
}: {
  organizationId: string
  cuit: string
}): Promise<boolean> {
  try {
    const { data, error } = await supabaseAdmin
      .from("users")
      .select("id, nombre, email")
      .eq("organization_id", organizationId)
      .eq("rol", "ADMIN")
      .is("deleted_at", null)
      .is("acceso_bloqueado_at", null)
    if (error) throw error

    const admins = (data ?? []) as Administrador[]
    if (admins.length === 0) return false

    const resultados = await Promise.all([
      avisarEnCampanita(organizationId, cuit, admins),
      avisarPorCorreo(organizationId, cuit, admins),
    ])
    return resultados.some(Boolean)
  } catch (error) {
    console.error("[facturacion] no se pudo avisar la delegación aprobada:", organizationId, error)
    return false
  }
}
