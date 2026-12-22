/**
 * Negocio recordado por la app nativa. /app-entry (dominio raíz) lo lee al
 * abrir la app y redirige directo a su panel, o a su login si no hay sesión;
 * también guarda los últimos 5 como "recientes". Vive en el localStorage del dominio raíz.
 *
 * El literal "stapp-tenant-slug" también aparece en login, navbar y
 * cerrar-sesion-tras-baja (lo borran al cambiar de negocio o cerrar sesión).
 */
export const TENANT_STORAGE_KEY = "stapp-tenant-slug"
export const RECENT_TENANTS_KEY = "stapp-recent-tenants"
const MAX_RECIENTES = 5

export function rememberTenant(slug: string): void {
  try {
    localStorage.setItem(TENANT_STORAGE_KEY, slug)
    const recent = JSON.parse(localStorage.getItem(RECENT_TENANTS_KEY) || "[]") as string[]
    const updated = [slug, ...recent.filter((s) => s !== slug)].slice(0, MAX_RECIENTES)
    localStorage.setItem(RECENT_TENANTS_KEY, JSON.stringify(updated))
  } catch {
    // Storage bloqueado o JSON corrupto: la app vuelve a pedir el negocio, nada más
  }
}

/** Cuánto espera /app-entry la respuesta de la sesión antes de ir al login. */
export const ESPERA_SESION_MS = 4000

/**
 * Pantalla del negocio a la que entra la app: el panel solo si el servidor
 * confirma que la sesión sigue vigente; ante cualquier duda (sin sesión,
 * revocada, error, sin conexión, demora), el login.
 *
 * La cookie es del dominio raíz, así que se puede preguntar desde acá. Que
 * sea de OTRO negocio no se mira: el proxy del subdominio la manda al login.
 * /login nunca redirige al panel, y por eso esto no puede rebotar.
 */
export async function pantallaDeEntrada(): Promise<"/dashboard" | "/login"> {
  let limite: ReturnType<typeof setTimeout> | undefined
  try {
    const vencida = new Promise<null>((resolve) => {
      limite = setTimeout(() => resolve(null), ESPERA_SESION_MS)
    })
    const consulta = fetch("/api/auth/session", { cache: "no-store" }).then((res) =>
      res.ok ? (res.json() as Promise<{ user?: { organizationId?: string }; error?: string } | null>) : null
    )
    const sesion = await Promise.race([consulta, vencida])
    return sesion?.user?.organizationId && !sesion.error ? "/dashboard" : "/login"
  } catch {
    return "/login"
  } finally {
    clearTimeout(limite)
  }
}
