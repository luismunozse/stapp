import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { requireCronAuth } from "@/lib/cron-auth"
import { HORA_MANTENIMIENTOS_LOCAL, PRESUPUESTO_CRON_MS } from "@/lib/cron-config"
import { DEFAULT_TIMEZONE, getZonedParts, todayInTimeZone } from "@/lib/timezone"
import { MANTENIMIENTO_GENERAR_SELECT, generarOrdenDeMantenimiento } from "@/lib/mantenimientos/generar.server"

// El glob general de vercel.json (app/api/**) deja 30 s; los cron van a 60 s.
export const maxDuration = 60

/**
 * Crea las órdenes de los mantenimientos que vencieron (migración 470).
 *
 * Vercel lo dispara cada hora (UTC) y cada taller se procesa desde las
 * HORA_MANTENIMIENTOS_LOCAL de SU zona horaria. `?force=1` (corrida manual del
 * superadmin) saltea la hora, nunca la fecha. Correrlo de más no duplica
 * órdenes, y lo que no entra en PRESUPUESTO_CRON_MS sale en la hora siguiente.
 */

function horaYFecha(zonaHoraria: string | null, ahora: Date): { hora: number; hoy: string } {
  const en = (zona: string) => ({ hora: getZonedParts(ahora, zona).hour, hoy: todayInTimeZone(zona, ahora) })
  try {
    return en(zonaHoraria || DEFAULT_TIMEZONE)
  } catch {
    console.error(`cron mantenimientos: zona_horaria invalida "${zonaHoraria}", usando ${DEFAULT_TIMEZONE}`)
    return en(DEFAULT_TIMEZONE)
  }
}

export async function GET(request: Request) {
  const authError = requireCronAuth(request)
  if (authError) return authError

  try {
    const force = new URL(request.url).searchParams.get("force") === "1"
    const ahora = new Date()
    const limite = Date.now() + PRESUPUESTO_CRON_MS
    // Ningún taller va más de un día adelante de UTC; el día exacto se mira abajo.
    const hasta = new Date(ahora.getTime() + 86_400_000).toISOString().slice(0, 10)

    const { data, error } = await supabaseAdmin
      .from("mantenimientos")
      .select(MANTENIMIENTO_GENERAR_SELECT)
      .eq("activo", true)
      .eq("organizations.activo", true)
      .is("organizations.deleted_at", null)
      .lte("proxima_fecha", hasta)
      // Los que esperan cupo, al final: no le sacan el turno a los demás.
      .order("aviso_sin_cupo_fecha", { ascending: true, nullsFirst: true })
      .order("proxima_fecha", { ascending: true })
    if (error) throw error

    let creadas = 0
    let sinCupo = 0
    let errores = 0
    let cortadoPorTiempo = false

    for (const m of (data ?? []) as any[]) {
      const { hora, hoy } = horaYFecha(m.organizations?.zona_horaria ?? null, ahora)
      if (m.proxima_fecha > hoy) continue
      if (!force && hora < HORA_MANTENIMIENTOS_LOCAL) continue

      if (Date.now() >= limite) {
        cortadoPorTiempo = true
        break
      }
      try {
        const r = await generarOrdenDeMantenimiento(m, hoy)
        if (r === "creada") creadas++
        if (r === "sin_cupo") sinCupo++
      } catch (err) {
        console.error(`cron mantenimientos: mantenimiento ${m.id}:`, err)
        errores++
      }
    }

    return NextResponse.json({
      success: true,
      creadas,
      sinCupo,
      errores,
      cortadoPorTiempo,
      forzado: force,
      timestamp: ahora.toISOString(),
    })
  } catch (error) {
    console.error("Error en cron de mantenimientos:", error)
    return NextResponse.json({ error: "Error generando las órdenes de mantenimiento" }, { status: 500 })
  }
}
