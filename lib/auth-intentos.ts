import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"

/**
 * Bloqueo por intentos fallidos para las pantallas que piden una credencial
 * CON la sesión ya abierta (contraseña actual, código 2FA). Usa el mismo
 * contador que el login (`handle_failed_login` / `reset_failed_login`, que
 * llenan `users.locked_until`): sin eso, una sesión robada podía probar
 * contraseñas o los 10^6 códigos TOTP sin límite.
 */

export function cuentaBloqueada(user: { locked_until?: string | null }): boolean {
  return !!user.locked_until && new Date(user.locked_until) > new Date()
}

export function respuestaCuentaBloqueada() {
  return NextResponse.json(
    { error: "Demasiados intentos. Probá de nuevo más tarde.", code: "ACCOUNT_LOCKED" },
    { status: 429 }
  )
}

/**
 * Suma un intento fallido (o limpia el contador si salió bien). Se espera la
 * respuesta para que el intento quede contado antes de contestar, pero un
 * error de la base no cambia el resultado de la verificación.
 */
export async function registrarIntento(email: string, ok: boolean): Promise<void> {
  const rpc = ok ? "reset_failed_login" : "handle_failed_login"
  try {
    const { error } = await supabaseAdmin.rpc(rpc, { p_email: email })
    if (error) console.error(`[auth-intentos] ${rpc} falló:`, error.message)
  } catch (err) {
    console.error(`[auth-intentos] ${rpc} falló:`, err instanceof Error ? err.message : "error")
  }
}
