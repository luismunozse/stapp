import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { notifyTurno } from "@/lib/turnos/notifications"
import { requireCronAuth } from "@/lib/cron-auth"

// El glob general de vercel.json (app/api/**) deja 30 s; los cron van a 60 s.
export const maxDuration = 60

// Cron: recorre turnos con inicio en las próximas ~24h que aún no
// recibieron recordatorio_24h, y dispara la notificación.
// Llamar 1 vez por hora (o cada 30min).
//
// Auth: Bearer ${CRON_SECRET}
//
// Ventana: turnos con inicio entre +23h y +25h desde ahora.
// Esto da tolerancia para que un cron horario nunca pierda turnos.
// Se evita doble envío chequeando turno_notificaciones del mismo tipo + turno,
// pero SOLO las recientes (ver DEDUPE_MS): un recordatorio viejo es de una
// fecha anterior del turno.

// Un recordatorio para el `inicio` ACTUAL solo pudo salir mientras el turno
// estuvo en la ventana +23h..+25h, o sea en las últimas 2 horas. Uno más viejo
// se mandó para otra fecha: el turno se reprogramó después. Antes se
// deduplicaba contra cualquier recordatorio y el turno reprogramado no recibía
// ninguno para su fecha nueva. (No se usa turnos.updated_at: lo mueve cualquier
// edición —una nota, confirmar el turno— y eso repetiría el recordatorio.)
const DEDUPE_MS = 2.5 * 60 * 60 * 1000

export async function GET(request: Request) {
  const authError = requireCronAuth(request)
  if (authError) return authError

  const now = new Date()
  const desde = new Date(now.getTime() + 23 * 60 * 60 * 1000)
  const hasta = new Date(now.getTime() + 25 * 60 * 60 * 1000)
  const dedupeDesde = new Date(now.getTime() - DEDUPE_MS)

  const { data: turnos, error } = await supabaseAdmin
    .from("turnos")
    .select("id, organization_id, inicio, estado, organizations!inner(activo, deleted_at)")
    .eq("organizations.activo", true)
    .is("organizations.deleted_at", null)
    .gte("inicio", desde.toISOString())
    .lte("inicio", hasta.toISOString())
    .in("estado", ["agendado", "confirmado"])

  if (error) {
    console.error("cron turnos-recordatorios error:", error)
    return NextResponse.json({ error: "DB error" }, { status: 500 })
  }

  if (!turnos || turnos.length === 0) {
    return NextResponse.json({ ok: true, enviados: 0, evaluados: 0 })
  }

  let enviados = 0
  let saltados = 0
  let errores = 0

  for (const t of turnos) {
    // Skip si ya salió el recordatorio_24h de ESTA fecha del turno
    const { data: prev } = await supabaseAdmin
      .from("turno_notificaciones")
      .select("id")
      .eq("turno_id", t.id)
      .eq("tipo", "recordatorio_24h")
      .eq("estado", "ENVIADO")
      .gte("created_at", dedupeDesde.toISOString())
      .limit(1)
      .maybeSingle()
    if (prev) { saltados++; continue }

    try {
      await notifyTurno(t.id, "recordatorio_24h")
      enviados++
    } catch (err) {
      console.error("notify recordatorio_24h error:", err)
      errores++
    }
  }

  return NextResponse.json({
    ok: true,
    evaluados: turnos.length,
    enviados,
    saltados,
    errores,
    ventana: { desde: desde.toISOString(), hasta: hasta.toISOString() },
  })
}
