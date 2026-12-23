import { NextRequest, NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { verifyUserTotpCode, generateBackupCodes, hashBackupCodes } from "@/lib/totp"
import { cuentaBloqueada, registrarIntento, respuestaCuentaBloqueada } from "@/lib/auth-intentos"
import { z } from "zod"

const regenerateSchema = z.object({
  code: z.string().length(6, "El código debe tener 6 dígitos"),
})

// POST /api/auth/2fa/backup-codes - Regenera backup codes (requiere TOTP)
export async function POST(request: NextRequest) {
  const { error, userId } = await requireAuth()
  if (error) return error

  const body = await request.json()
  const parsed = regenerateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 }
    )
  }

  // Obtener datos del usuario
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

  // Generar nuevos backup codes
  const newBackupCodes = generateBackupCodes()
  const hashedCodes = await hashBackupCodes(newBackupCodes)

  const { error: updateError } = await supabaseAdmin
    .from("users")
    .update({ totp_backup_codes: hashedCodes })
    .eq("id", userId)

  if (updateError) {
    console.error("[2fa] no se pudo guardar:", updateError)
    return NextResponse.json({ error: "No se pudieron guardar los códigos nuevos: siguen valiendo los anteriores. Probá de nuevo con el próximo código." }, { status: 500 })
  }

  return NextResponse.json({
    backupCodes: newBackupCodes,
    message: "Nuevos backup codes generados. Los anteriores ya no funcionan.",
  })
}
