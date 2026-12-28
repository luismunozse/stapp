/** Saber si un taller tiene WhatsApp conectado, o si cada mensaje queda para mandarlo a mano. */
import { supabaseAdmin } from "@/lib/supabase"

interface ConfigCentral {
  provider?: string | null
  is_configured?: boolean | null
  is_verified?: boolean | null
  evolution_connection_state?: string | null
}

/** ¿El número central puede enviar solo? Si no, cada mensaje queda pendiente de mandarlo a mano. */
export function centralConectado(config: ConfigCentral | null | undefined): boolean {
  if (!config?.is_configured) return false
  return config.provider === "evolution" ? config.evolution_connection_state === "open" : !!config.is_verified
}

/** ¿La organización tiene algún WhatsApp, central o de sucursal, que envíe solo? null = no se pudo leer. */
export async function whatsappConectado(organizationId: string): Promise<boolean | null> {
  const [central, sucursales] = await Promise.all([
    supabaseAdmin
      .from("whatsapp_config")
      .select("provider, is_configured, is_verified, evolution_connection_state")
      .eq("organization_id", organizationId)
      .maybeSingle(),
    supabaseAdmin
      .from("sucursal_whatsapp_config")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("activo", true)
      .eq("evolution_connection_state", "open")
      .limit(1),
  ])
  if (centralConectado(central.data)) return true
  if (central.error || sucursales.error) return null
  return (sucursales.data ?? []).length > 0
}
