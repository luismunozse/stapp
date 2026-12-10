import { NextResponse } from "next/server"
import { z } from "zod"
import { requireAuth } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { alcanceDeTurno } from "@/lib/turno-alcance"
import { persistentRateLimit } from "@/lib/rate-limit"
import { notifyTurno, type TurnoNotifTipo, type TurnoNotifCanal } from "@/lib/turnos/notifications"

const schema = z.object({
  tipo: z.enum([
    "confirmacion",
    "recordatorio_24h",
    "recordatorio_1h",
    "reprogramado",
    "cancelado",
    "tecnico_en_camino",
  ]),
  canales: z.array(z.enum(["whatsapp", "email"])).optional(),
})

// Cada aviso es un WhatsApp o un mail al cliente final. Topes compartidos entre
// instancias: por turno (no martillar a un cliente) y por usuario.
const MAX_POR_TURNO = 5
const MAX_POR_USUARIO = 30
const UNA_HORA = 60 * 60

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error
    // ADMIN y VENDEDOR; un TECNICO solo sobre el turno que tiene asignado
    // (lo resuelve alcanceDeTurno más abajo).
    if (role !== "ADMIN" && role !== "VENDEDOR" && role !== "TECNICO") {
      return NextResponse.json({ error: "Sin acceso" }, { status: 403 })
    }

    const { id } = await ctx.params
    const body = await request.json()
    const { tipo, canales } = schema.parse(body)

    // Validar que turno pertenece a la org
    const { data: turno } = await supabaseAdmin
      .from("turnos")
      .select("id, sucursal_id, tecnico_id")
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .maybeSingle()
    const fuera = await alcanceDeTurno(turno, {
      role,
      userId,
      sucursalId: session!.user.sucursalId ?? null,
    })
    if (fuera === "no-encontrado") {
      return NextResponse.json({ error: "Turno no encontrado" }, { status: 404 })
    }
    if (fuera) return NextResponse.json({ error: "Sin acceso" }, { status: 403 })

    const [porTurno, porUsuario] = await Promise.all([
      persistentRateLimit(`turno:${id}`, "turnos:notificar", MAX_POR_TURNO, UNA_HORA),
      persistentRateLimit(`user:${userId}`, "turnos:notificar", MAX_POR_USUARIO, UNA_HORA),
    ])
    if (!porTurno.success || !porUsuario.success) {
      const reset = Math.max(porTurno.success ? 0 : porTurno.reset, porUsuario.success ? 0 : porUsuario.reset)
      return NextResponse.json(
        { error: "Ya se enviaron varios avisos por este turno. Probá de nuevo más tarde." },
        { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil((reset - Date.now()) / 1000))) } }
      )
    }

    const result = await notifyTurno(
      id,
      tipo as TurnoNotifTipo,
      canales as TurnoNotifCanal[] | undefined,
    )
    return NextResponse.json({ ok: true, result })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.issues[0].message }, { status: 400 })
    }
    console.error("Error sending turno notification:", err)
    return NextResponse.json({ error: "Error al enviar notificación" }, { status: 500 })
  }
}
