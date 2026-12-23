import { NextRequest, NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { verifyUserTotpCode } from "@/lib/totp"
import { cuentaBloqueada, registrarIntento, respuestaCuentaBloqueada } from "@/lib/auth-intentos"
import { z } from "zod"

const disableSchema = z.object({
  code: z.string().min(6, "Código requerido"),
})

// POST /api/auth/2fa/disable - Desactiva 2FA (requiere codigo TOTP)
export async function POST(request: NextRequest) {
  const { error, userId } = await requireAuth()
  if (error) return error

  const body = await request.json()
  const parsed = disableSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 }
    )
  }

  // Obtener datos de 2FA del usuario
  const { data: user, error: userError } = await supabaseAdmin
    .from("users")
    .select("email, totp_secret, totp_enabled, locked_until")
    .eq("id", userId)
    .single()

  if (userError || !user) {
    return NextResponse.json({ error: "Usuario no encontrado" }, { status: 404 })
  }

  if (!user.totp_enabled || !user.totp_secret) {
    return NextResponse.json({ error: "2FA no está activado" }, { status: 400 })
  }

  // Mismo bloqueo que el login: con la sesión abierta no se pueden probar los
  // 10^6 códigos sin límite.
  if (cuentaBloqueada(user)) return respuestaCuentaBloqueada()

  // verifyUserTotpCode marca el código como usado: no se puede repetir uno
  // visto en el login dentro de su ventana de validez.
  const { valid: isValid } = await verifyUserTotpCode(userId!, parsed.data.code)
  await registrarIntento(user.email, isValid)

  if (!isValid) {
    return NextResponse.json(
      { error: "Código incorrecto" },
      { status: 400 }
    )
  }

  // Desactivar 2FA y limpiar datos
  const { error: updateError } = await supabaseAdmin
    .from("users")
    .update({
      totp_secret: null,
      totp_enabled: false,
      totp_backup_codes: null,
      totp_verified_at: null,
    })
    .eq("id", userId)

  if (updateError) {
    console.error("[2fa] no se pudo guardar:", updateError)
    return NextResponse.json({ error: "No se pudo desactivar la verificación en dos pasos. Probá de nuevo con el próximo código." }, { status: 500 })
  }

  return NextResponse.json({ success: true, message: "2FA desactivado" })
}
