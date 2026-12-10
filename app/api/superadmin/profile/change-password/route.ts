import { NextResponse } from "next/server"
import { z } from "zod"
import bcrypt from "bcryptjs"
import { requireSuperadmin } from "@/lib/superadmin-auth"
import { supabaseAdmin } from "@/lib/supabase"
import { safeParseBody } from "@/lib/api-utils"
import { createSuperadminAuditLogger } from "@/lib/superadmin-audit"
import { getToken } from "next-auth/jwt"
import { invalidarOtrasSesiones } from "@/lib/auth-tokens"
import { cuentaBloqueada, registrarIntento, respuestaCuentaBloqueada } from "@/lib/auth-intentos"
import { sessionCookieName } from "@/lib/session-cookie"

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "La contraseña actual es requerida"),
    newPassword: z
      .string()
      .min(12, "La nueva contraseña debe tener al menos 12 caracteres")
      .regex(/[A-Z]/, "Debe contener al menos una mayúscula")
      .regex(/[a-z]/, "Debe contener al menos una minúscula")
      .regex(/[0-9]/, "Debe contener al menos un número")
      .regex(/[^A-Za-z0-9]/, "Debe contener al menos un carácter especial"),
    confirmPassword: z.string(),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "Las contraseñas no coinciden",
    path: ["confirmPassword"],
  })

export async function POST(request: Request) {
  try {
    const { error, email, userId } = await requireSuperadmin()
    if (error) return error

    const parsed = await safeParseBody(request, changePasswordSchema)
    if ("error" in parsed) return parsed.error

    const { currentPassword, newPassword } = parsed.data

    // Obtener usuario actual
    const { data: user, error: userError } = await supabaseAdmin
      .from("users")
      .select("id, email, password, locked_until")
      .eq("email", email)
      .single()

    if (userError || !user) {
      return NextResponse.json({ error: "Usuario no encontrado" }, { status: 404 })
    }

    // Verificar contraseña actual
    if (!user.password) {
      return NextResponse.json(
        { error: "Este usuario usa autenticación con Google" },
        { status: 400 }
      )
    }

    if (cuentaBloqueada(user)) return respuestaCuentaBloqueada()

    const isValid = await bcrypt.compare(currentPassword, user.password)
    await registrarIntento(user.email, isValid)
    if (!isValid) {
      return NextResponse.json({ error: "Contraseña actual incorrecta" }, { status: 400 })
    }

    // Verificar que no sea igual a la anterior
    const isSame = await bcrypt.compare(newPassword, user.password)
    if (isSame) {
      return NextResponse.json(
        { error: "La nueva contraseña debe ser diferente a la actual" },
        { status: 400 }
      )
    }

    // Hash y guardar
    const hashedPassword = await bcrypt.hash(newPassword, 12)
    const { error: updateError } = await supabaseAdmin
      .from("users")
      .update({ password: hashedPassword })
      .eq("id", user.id)

    if (updateError) throw updateError

    // Cortar las demás sesiones del superadmin; esta conserva su refresh token.
    const token = await getToken({
      req: request,
      secret: process.env.NEXTAUTH_SECRET,
      cookieName: sessionCookieName(),
    })
    await invalidarOtrasSesiones(user.id, token?.id === user.id ? token?.refreshToken : null)

    // Audit log
    const auditLogger = createSuperadminAuditLogger(email, request)
    auditLogger
      .log({
        userId: user.id,
        action: "UPDATE",
        entity: "users",
        entityId: user.id,
        description: "Contraseña de superadmin cambiada",
      })
      .catch(() => {})

    return NextResponse.json({ success: true, message: "Contraseña actualizada correctamente" })
  } catch (err) {
    console.error("Error changing password:", err)
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 })
  }
}
