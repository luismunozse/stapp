import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { sendPasswordResetEmail } from "@/lib/email"
import { randomBytes } from "crypto"
import { z } from "zod"
import { persistentRateLimit } from "@/lib/rate-limit"

const forgotPasswordSchema = z.object({
  // Normalizado como en el login y el registro: los emails se guardan en
  // minúsculas y `.eq` distingue mayúsculas.
  email: z.string().trim().toLowerCase().email("Email inválido"),
})

const RESPUESTA_GENERICA = { message: "Si el email existe, recibirás un correo con instrucciones" }

// Tope por casilla, compartido entre instancias: el límite por IP del proxy no
// frena a quien reparte los pedidos entre IPs para inundar un buzón ajeno (y
// cada pedido pisa el token anterior).
const MAX_POR_EMAIL = 3
const VENTANA_SEGUNDOS = 60 * 60

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { email } = forgotPasswordSchema.parse(body)

    // Misma respuesta que un pedido atendido: no revela ni el tope ni si existe.
    const rl = await persistentRateLimit(`email:${email}`, "auth:forgot-password", MAX_POR_EMAIL, VENTANA_SEGUNDOS)
    if (!rl.success) return NextResponse.json(RESPUESTA_GENERICA)

    // Buscar usuario con su organización
    const { data: user } = await supabaseAdmin
      .from("users")
      .select(`
        id,
        email,
        nombre,
        organizations!inner (slug)
      `)
      .eq("email", email)
      .single()

    // Siempre responder con éxito para no revelar si el email existe
    if (!user) {
      return NextResponse.json(RESPUESTA_GENERICA)
    }

    // Generar token único
    const resetToken = randomBytes(32).toString("hex")
    const resetTokenExpiry = new Date(Date.now() + 3600000) // 1 hora

    // Guardar token en BD
    const { error: tokenError } = await supabaseAdmin
      .from("users")
      .update({
        reset_token: resetToken,
        reset_token_expiry: resetTokenExpiry.toISOString(),
      })
      .eq("id", user.id)
    // Sin el token guardado, el correo llevaría un enlace que no abre.
    if (tokenError) throw tokenError

    // Obtener slug de la organización
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const org = (user as any).organizations as { slug: string }

    // Enviar email
    await sendPasswordResetEmail({
      email: user.email,
      token: resetToken,
      nombre: user.nombre,
      slug: org.slug,
    })

    return NextResponse.json(RESPUESTA_GENERICA)
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }

    console.error("Error in forgot-password:", error)
    return NextResponse.json(
      { error: "Error al procesar la solicitud" },
      { status: 500 }
    )
  }
}
