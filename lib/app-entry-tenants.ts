import { tenantLookupOutcome, type TenantLookupOutcome } from "@/lib/tenant-lookup"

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

/**
 * Entrada de la app para elegir otro negocio. El parámetro hace falta porque lo recordado vive en
 * el dominio raíz: borrarlo desde el subdominio del negocio no tiene efecto.
 */
export const ENTRADA_CAMBIAR_NEGOCIO = "/app-entry?cambiar=1"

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

/** Olvida un negocio que no existe: el guardado y el de la lista de recientes. */
export function forgetTenant(slug: string): void {
  try {
    if (localStorage.getItem(TENANT_STORAGE_KEY) === slug) localStorage.removeItem(TENANT_STORAGE_KEY)
    const recent = JSON.parse(localStorage.getItem(RECENT_TENANTS_KEY) || "[]") as string[]
    localStorage.setItem(RECENT_TENANTS_KEY, JSON.stringify(recent.filter((s) => s !== slug)))
  } catch {
    // Storage bloqueado o JSON corrupto: no hay nada que olvidar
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

/**
 * ¿Existe el negocio? Un corte, una demora o un error del servidor son "unknown", no "not_found":
 * un taller que existe no tiene que quedar afuera por eso.
 */
export async function buscarNegocio(slug: string): Promise<TenantLookupOutcome> {
  let limite: ReturnType<typeof setTimeout> | undefined
  try {
    const vencida = new Promise<"unknown">((resolve) => {
      limite = setTimeout(() => resolve("unknown"), ESPERA_SESION_MS)
    })
    const consulta = fetch(`/api/public/tenant?slug=${encodeURIComponent(slug)}`, { cache: "no-store" }).then(
      async (res) => tenantLookupOutcome(res.ok, await res.json().catch(() => null))
    )
    return await Promise.race([consulta, vencida])
  } catch {
    return "unknown"
  } finally {
    clearTimeout(limite)
  }
}
