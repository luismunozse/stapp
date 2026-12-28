/**
 * Chequeo del correo a clientes finales (canal `sendCustomer`).
 *
 * Por qué existe: entre septiembre y diciembre de 2026 Resend rechazó todos los
 * avisos por correo con "API key is invalid" y nadie se enteró, porque el fallo
 * solo queda en `notification_logs`. No hay fallback a otro proveedor a propósito
 * (ver lib/email/index.ts), así que alguien tiene que recibir la alerta.
 *
 * La prueba son nuestros propios intentos: si en el último día no salió ninguno,
 * el canal está roto, sea por la clave, el dominio o la cuota.
 */

import { supabaseAdmin } from "@/lib/supabase"
import { sendEmail } from "@/lib/email"

/** Servicio monitoreado en platform_health_state. */
const SERVICE = "email_clientes"

const VENTANA_MS = 24 * 60 * 60 * 1000

/** Con menos intentos que esto no se saca ninguna conclusión. */
const MIN_FALLOS = 3

/** Mientras siga caído, no repetir la alerta antes de esto. */
const THROTTLE_ALERTA_MS = 24 * 60 * 60 * 1000

export interface EmailHealthResult {
  estado: "up" | "down" | "sin_datos"
  fallidos: number
  alertaSuperadmin: boolean
}

async function alertar(asunto: string, html: string): Promise<boolean> {
  const destino = process.env.SUPERADMIN_EMAIL
  if (!destino) {
    console.error("email-health: SUPERADMIN_EMAIL no configurado, no se pudo alertar")
    return false
  }
  try {
    // sendEmail usa el canal de plataforma, que es otro proveedor: la alerta sale
    // aunque el canal de clientes esté caído.
    await sendEmail({ to: destino, subject: asunto, html, fromName: "STApp Monitoreo" })
    return true
  } catch (err) {
    console.error("email-health: falló el envío de la alerta", err)
    return false
  }
}

export async function runEmailHealthCheck(ahora: Date = new Date()): Promise<EmailHealthResult> {
  const desde = new Date(ahora.getTime() - VENTANA_MS).toISOString()

  const contar = async (estado: "ENVIADO" | "FALLIDO"): Promise<number> => {
    const { count, error } = await supabaseAdmin
      .from("notification_logs")
      .select("id", { count: "exact", head: true })
      .eq("canal", "EMAIL")
      .eq("estado", estado)
      .gte("created_at", desde)
    if (error) throw new Error(`email-health: no se pudieron contar los envíos: ${error.message}`)
    return count ?? 0
  }

  const [enviados, fallidos] = await Promise.all([contar("ENVIADO"), contar("FALLIDO")])

  if (enviados === 0 && fallidos < MIN_FALLOS) {
    return { estado: "sin_datos", fallidos, alertaSuperadmin: false }
  }

  const estado = enviados === 0 ? "down" : "up"

  const { data: previo, error: errorPrevio } = await supabaseAdmin
    .from("platform_health_state")
    .select("state, changed_at, last_alert_at")
    .eq("service", SERVICE)
    .maybeSingle()
  if (errorPrevio) throw new Error(`email-health: no se pudo leer el estado previo: ${errorPrevio.message}`)

  let ultimoError: string | null = null
  let alertado = false

  if (estado === "down") {
    const { data: ultimo } = await supabaseAdmin
      .from("notification_logs")
      .select("error_message")
      .eq("canal", "EMAIL")
      .eq("estado", "FALLIDO")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()
    ultimoError = ultimo?.error_message ?? "desconocido"

    const ultimaAlerta = previo?.last_alert_at ? new Date(previo.last_alert_at).getTime() : 0
    if (ahora.getTime() - ultimaAlerta >= THROTTLE_ALERTA_MS) {
      const detalle = String(ultimoError).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      alertado = await alertar(
        "[ALERTA] No salen los correos a los clientes de los talleres",
        `<p>En las últimas 24 horas fallaron <strong>${fallidos}</strong> correos a clientes y no salió ninguno.</p>
         <p><strong>Último error:</strong> ${detalle}</p>
         <p>Revisá RESEND_API_KEY y RESEND_FROM en Vercel. Si quitás RESEND_API_KEY y volvés a desplegar, estos correos salen por EnvialoSimple.</p>`
      )
    }
  } else if (previo?.state === "down") {
    alertado = await alertar(
      "[OK] Volvieron a salir los correos a los clientes",
      `<p>En las últimas 24 horas salieron <strong>${enviados}</strong> correos a clientes.</p>`
    )
  }

  const { error: errorGuardar } = await supabaseAdmin.from("platform_health_state").upsert(
    {
      service: SERVICE,
      state: estado,
      last_error: ultimoError,
      checked_at: ahora.toISOString(),
      changed_at: previo?.state === estado ? previo.changed_at : ahora.toISOString(),
      last_alert_at: alertado ? ahora.toISOString() : (previo?.last_alert_at ?? null),
    },
    { onConflict: "service" }
  )
  if (errorGuardar) console.error("email-health: no se pudo guardar el estado", errorGuardar.message)

  return { estado, fallidos, alertaSuperadmin: alertado }
}
