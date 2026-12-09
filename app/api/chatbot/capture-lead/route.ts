import { NextResponse } from "next/server"
import { headers } from "next/headers"
import { z } from "zod"
import { supabaseAdmin } from "@/lib/supabase"
import { upsertLeadFromConversation } from "@/lib/chatbot/upsert-lead"
import { rateLimitDb } from "@/lib/rate-limit-db"

// Endpoint público: cada pedido puede crear una conversación, un lead y un mail
// al equipo. Mismo esquema de topes por IP que /api/chatbot.
const TOPE_IP_CORTO = { max: 5, windowSeconds: 10 * 60 }
const TOPE_IP_DIA = { max: 20, windowSeconds: 24 * 60 * 60 }

function clientIp(h: Headers): string {
  return (
    h.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    h.get("x-real-ip")?.trim() ||
    "unknown"
  )
}

const leadCaptureSchema = z.object({
  sessionId: z.string().min(1, "Session ID es requerido").max(200),
  conversacionId: z.string().max(200).optional(),
  nombre: z.string().max(120).optional(),
  email: z.string().email("Email inválido").max(254).optional(),
  telefono: z.string().max(40).optional(),
  empresa: z.string().max(200).optional(),
  interes: z.string().max(500).optional(),
  planInteres: z.string().max(100).optional(),
  fuente: z.enum(["form"]).optional(),
})

async function resolveConversacionId(
  sessionId: string,
  conversacionId: string | undefined
): Promise<string | null> {
  if (conversacionId) {
    const { data } = await supabaseAdmin
      .from("chatbot_conversaciones")
      .select("id, session_id")
      .eq("id", conversacionId)
      .eq("session_id", sessionId)
      .maybeSingle()
    if (data) return data.id as string
  }

  const headersList = await headers()
  const ip = headersList.get("x-forwarded-for") || headersList.get("x-real-ip") || "unknown"
  const userAgent = headersList.get("user-agent") || "unknown"
  const referrer = headersList.get("referer") || headersList.get("referrer") || null

  const { data, error } = await supabaseAdmin
    .from("chatbot_conversaciones")
    .insert({ session_id: sessionId, ip_address: ip, user_agent: userAgent, referrer })
    .select("id, session_id")
    .single()
  if (error || !data) return null
  return data.id as string
}

export async function POST(request: Request) {
  try {
    const ip = clientIp(await headers())
    const permitido =
      (await rateLimitDb(`capture-lead:ip10m:${ip}`, TOPE_IP_CORTO.max, TOPE_IP_CORTO.windowSeconds)) &&
      (await rateLimitDb(`capture-lead:ipdia:${ip}`, TOPE_IP_DIA.max, TOPE_IP_DIA.windowSeconds))
    if (!permitido) {
      return NextResponse.json({ error: "Demasiados intentos. Esperá un momento." }, { status: 429 })
    }

    const body = await request.json()
    const data = leadCaptureSchema.parse(body)

    if (!data.nombre && !data.email && !data.telefono && !data.empresa) {
      return NextResponse.json(
        { error: "Se requiere al menos uno: nombre, email, teléfono o empresa" },
        { status: 400 }
      )
    }

    const conversacionId = await resolveConversacionId(data.sessionId, data.conversacionId)
    if (!conversacionId) {
      return NextResponse.json(
        { error: "No se pudo iniciar la conversación. Intentá de nuevo." },
        { status: 500 }
      )
    }

    let nombre = data.nombre
    if (!nombre && data.email) {
      const localPart = data.email.split("@")[0]
      const formatted = localPart.replace(/[._-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
      if (formatted.length >= 2) nombre = formatted
    }

    const esForm = data.fuente === "form"
    const result = await upsertLeadFromConversation(conversacionId, data.sessionId, {
      nombre,
      email: data.email,
      telefono: data.telefono,
      empresa: data.empresa,
      interes: data.interes ?? (esForm ? "Pidió ser contactado (chatbot)" : "Consulta desde chatbot"),
      planInteres: data.planInteres,
      score: esForm ? 85 : null,
    })

    if (!result) {
      return NextResponse.json(
        { error: "No se pudo capturar el lead. Verificá los datos." },
        { status: 422 }
      )
    }

    return NextResponse.json({
      success: true,
      leadId: result.leadId,
      message: result.created ? "Lead capturado exitosamente" : "Lead actualizado correctamente",
    })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0].message }, { status: 400 })
    }
    console.error("Error capturando lead:", error)
    return NextResponse.json(
      { error: "Error al capturar lead. Por favor intentá de nuevo." },
      { status: 500 }
    )
  }
}
