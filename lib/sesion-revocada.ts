import { cookies } from "next/headers"
import { sesionRevocada } from "@/lib/auth-tokens"
import { sessionCookieExpiredOptions, sessionCookieName } from "@/lib/session-cookie"

/**
 * Lo que `auth()` (lib/auth.ts) le hace a la sesión antes de entregarla: una
 * sesión cuyo refresh token fue revocado o venció (`error`, ver
 * revalidarTokenSesion) cuenta como que NO hay sesión. Antes el `error` solo
 * viajaba al cliente para que cerrara la sesión solo, y el servidor seguía
 * aceptando la cookie hasta 30 días: resetear la contraseña o cambiarle el rol
 * a alguien no cortaba nada del lado de la API.
 *
 * Además borra la cookie en la misma respuesta cuando se puede (route handlers
 * y server actions). Durante el render de una página Next no deja escribir
 * cookies: ahí alcanza con el null (la página redirige a /login) y la cookie
 * la terminan de cortar el proxy o el cliente.
 *
 * Vive fuera de lib/auth.ts para poder testearse (ese módulo no carga en vitest).
 */
export async function sinSesionRevocada<S extends { error?: unknown }>(session: S | null): Promise<S | null> {
  if (!sesionRevocada(session)) return session
  try {
    const cookieStore = await cookies()
    cookieStore.set(sessionCookieName(), "", sessionCookieExpiredOptions())
  } catch {
    // Render de un Server Component: no se pueden escribir cookies.
  }
  return null
}
