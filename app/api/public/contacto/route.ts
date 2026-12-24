import { NextResponse } from "next/server"
import { headers } from "next/headers"
import { z } from "zod"
import { rateLimitDb } from "@/lib/rate-limit-db"
import { sendContactoEmail } from "@/lib/email"

// Endpoint público: cada pedido es un correo a la casilla de soporte. Mismo
// esquema de topes por IP que /api/chatbot/capture-lead.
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

const contactoSchema = z.object({
  nombre: z.string().trim().min(1, "Decinos tu nombre").max(120, "El nombre es demasiado largo"),
  email: z.string().trim().max(254, "El email es demasiado largo").email("Revisá el email: no parece válido"),
  telefono: z.string().trim().max(40, "El teléfono es demasiado largo").optional(),
  asunto: z.string().trim().min(1, "Contanos el asunto").max(200, "El asunto es demasiado largo"),
  mensaje: z.string().trim().min(1, "Escribí tu mensaje").max(5000, "El mensaje es demasiado largo (máximo 5.000 caracteres)"),
  // Campo trampa: está oculto, sólo lo completa un bot.
  sitio: z.string().max(500).optional(),
})

export async function POST(request: Request) {
  const ip = clientIp(await headers())
  const permitido =
    (await rateLimitDb(`contacto:ip10m:${ip}`, TOPE_IP_CORTO.max, TOPE_IP_CORTO.windowSeconds)) &&
    (await rateLimitDb(`contacto:ipdia:${ip}`, TOPE_IP_DIA.max, TOPE_IP_DIA.windowSeconds))
  if (!permitido) {
    return NextResponse.json(
      { error: "Mandaste varios mensajes seguidos. Esperá unos minutos y probá de nuevo." },
      { status: 429 },
    )
  }

  const parsed = contactoSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  }

  const { sitio, ...datos } = parsed.data
  // Al bot se le responde igual que a una persona para que no pruebe otra cosa.
  if (sitio) return NextResponse.json({ success: true })

  try {
    await sendContactoEmail(datos)
  } catch (error) {
    console.error("[contacto] no se pudo enviar:", error instanceof Error ? error.message : error)
    return NextResponse.json({ error: "No pudimos enviar tu mensaje." }, { status: 502 })
  }

  return NextResponse.json({ success: true })
}
