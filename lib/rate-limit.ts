import { rutaRateLimit } from "@/lib/rate-limit-ruta"
/**
 * Rate limiting con sliding window en memoria.
 * Para entornos serverless (Vercel), cada instancia tiene su propio Map,
 * lo que significa que el rate limiting es "best effort" pero suficiente
 * para proteger contra abuso obvio.
 */

export interface RateLimitResult {
  success: boolean
  limit: number
  remaining: number
  reset: number // timestamp en ms
}

interface RateLimitEntry {
  count: number
  resetAt: number
}

// Store en memoria con LRU eviction
const store = new Map<string, RateLimitEntry>()
const MAX_STORE_SIZE = 10000

// Limpieza periódica para evitar memory leaks
function cleanup() {
  const now = Date.now()
  for (const [key, entry] of store) {
    if (entry.resetAt <= now) {
      store.delete(key)
    }
  }
  // LRU eviction si excede el tamaño máximo
  if (store.size > MAX_STORE_SIZE) {
    const entries = Array.from(store.entries())
    entries.sort((a, b) => a[1].resetAt - b[1].resetAt)
    const toDelete = entries.slice(0, entries.length - MAX_STORE_SIZE)
    for (const [key] of toDelete) {
      store.delete(key)
    }
  }
}

// Cleanup cada 60 segundos
let cleanupInterval: ReturnType<typeof setInterval> | null = null
if (typeof setInterval !== "undefined" && !cleanupInterval) {
  cleanupInterval = setInterval(cleanup, 60000)
  // No bloquear el proceso
  if (cleanupInterval && typeof cleanupInterval === "object" && "unref" in cleanupInterval) {
    cleanupInterval.unref()
  }
}

/**
 * Verificar rate limit para un identificador dado.
 * @param identifier - Clave única (ej: "ip:1.2.3.4" o "org:uuid")
 * @param limit - Máximo de requests permitidos en la ventana
 * @param windowMs - Tamaño de la ventana en milisegundos
 */
export async function rateLimit(
  identifier: string,
  limit: number = 60,
  windowMs: number = 60000
): Promise<RateLimitResult> {
  const now = Date.now()
  const entry = store.get(identifier)

  // Si no existe o la ventana expiró, crear nueva
  if (!entry || entry.resetAt <= now) {
    const resetAt = now + windowMs
    store.set(identifier, { count: 1, resetAt })
    return {
      success: true,
      limit,
      remaining: limit - 1,
      reset: resetAt,
    }
  }

  // Incrementar contador
  entry.count++
  store.set(identifier, entry)

  const remaining = Math.max(0, limit - entry.count)
  const success = entry.count <= limit

  return {
    success,
    limit,
    remaining,
    reset: entry.resetAt,
  }
}

// Configuración de límites por tipo de ruta
export interface RateLimitConfig {
  max: number
  windowMs: number
}

export function getApiRateLimit(pathname: string): RateLimitConfig {
  // Webhooks exentos
  if (
    pathname.startsWith("/api/mercadopago/webhook") ||
    pathname.startsWith("/api/rebill/webhook") ||
    pathname.startsWith("/api/cron") ||
    pathname.startsWith("/api/whatsapp/webhook")
  ) {
    return { max: 1000, windowMs: 60000 }
  }

  // Auth endpoints: más restrictivos
  if (
    pathname.startsWith("/api/auth/login") ||
    pathname.startsWith("/api/auth/register") ||
    pathname.startsWith("/api/auth/forgot-password")
  ) {
    return { max: 10, windowMs: 60000 }
  }

  // APIs públicas
  if (pathname.startsWith("/api/public")) {
    // /api/public/tenant: lookup liviano usado al cargar el login del subdomain.
    // Lo dejamos un poco más permisivo para no romper UX en redes con NAT.
    if (pathname.startsWith("/api/public/tenant")) {
      return { max: 60, windowMs: 60000 }
    }
    // Carga de fotos desde el celular (enlace temporal): una tanda de fotos
    // elegidas de la galería sale en ráfaga. El abuso lo acota el tope de
    // fotos por enlace, no este contador.
    if (pathname.startsWith("/api/public/fotos-celular")) {
      return { max: 60, windowMs: 60000 }
    }
    // Catálogo público: cada visita dispara varias lecturas (ítems, vista,
    // ícono, carrito abandonado). Las lecturas tienen más cupo; las escrituras
    // (pedido, subida de fotos, cupón) además tienen su propio límite en la
    // ruta. Ver rutaRateLimit: cada subruta tiene contador propio.
    if (pathname.startsWith("/api/public/catalogo/")) {
      const sub = rutaRateLimit(pathname).split("/")[5]
      const escrituras = ["cotizar", "upload", "cupon"]
      return escrituras.includes(sub ?? "") ? { max: 20, windowMs: 60000 } : { max: 60, windowMs: 60000 }
    }
    // Endpoints accedidos mediante public_token (cotizaciones, órdenes, kiosco):
    // sin auth, usados por clientes finales. 20 req/min por IP es suficiente
    // para uso normal y bloquea brute-force razonable. Además aplicamos un
    // throttle adicional POR TOKEN en el middleware (ver applyPerTokenLimit).
    return { max: 20, windowMs: 60000 }
  }

  // APIs autenticadas por defecto
  return { max: 120, windowMs: 60000 }
}

/**
 * Extrae el public_token de un path tipo /api/public/{recurso}/{token}/...
 *
 * Devuelve null si el path no matchea uno de los recursos públicos
 * conocidos. Usado para aplicar un rate limit ADICIONAL por token
 * (defensa contra brute-force / scraping de un token específico).
 *
 * Reconoce: cotizaciones, ordenes, kiosco.
 */
export function extractPublicToken(pathname: string): string | null {
  const m = pathname.match(
    /^\/api\/public\/(?:cotizaciones|ordenes|kiosco)\/([^/?]+)/
  )
  if (!m) return null
  const token = m[1]
  // Sanity: los tokens reales tienen >= 16 chars hex/base64url. Si vienen
  // cosas raras (rutas malformadas) no las trackeamos como token.
  if (token.length < 12) return null
  return token
}

/**
 * Extrae el slug de catálogo público. Permite rate-limitar agregadamente
 * todas las requests al mismo catálogo (defensa contra botnet distribuido
 * scrapeando un catálogo específico, donde el rate-por-IP no alcanza).
 *
 * El slug es público (no es secreto como un token) pero limita el daño
 * que un atacante puede hacer contra UN catálogo en particular.
 */
export function extractPublicCatalogoSlug(pathname: string): string | null {
  const m = pathname.match(/^\/api\/public\/catalogo\/([a-z0-9][a-z0-9-]{1,49})(?:\/|$)/)
  return m ? m[1] : null
}

/**
 * Verifica si una ruta está exenta de rate limiting.
 */
export function isExemptFromRateLimit(pathname: string): boolean {
  const exemptPaths = [
    "/api/mercadopago/webhook",
    "/api/rebill/webhook",
    "/api/cron",
    "/api/auth/session",
    "/api/auth/csrf",
    "/api/auth/providers",
  ]
  return exemptPaths.some((path) => pathname.startsWith(path))
}

/**
 * Rate limiting persistente usando Supabase para rutas de superadmin.
 * A diferencia del rate limit en memoria, este persiste entre deploys
 * y es compartido entre todas las instancias serverless.
 */
export async function persistentRateLimit(
  identifier: string,
  endpoint: string,
  maxRequests: number = 60,
  windowSeconds: number = 60
): Promise<RateLimitResult> {
  try {
    // Import dinámico para evitar dependencia circular
    const { supabaseAdmin } = await import("@/lib/supabase")

    const { data, error } = await supabaseAdmin.rpc("check_superadmin_rate_limit", {
      p_identifier: identifier,
      p_endpoint: endpoint,
      p_max_requests: maxRequests,
      p_window_seconds: windowSeconds,
    })

    if (error) {
      // Si falla la DB, fallback al rate limit en memoria
      console.error("Persistent rate limit error, falling back to in-memory:", error)
      return rateLimit(`${identifier}:${endpoint}`, maxRequests, windowSeconds * 1000)
    }

    const result = data as { allowed: boolean; count: number; reset: number }
    return {
      success: result.allowed,
      limit: maxRequests,
      remaining: Math.max(0, maxRequests - result.count),
      reset: result.reset * 1000,
    }
  } catch {
    // Fallback a in-memory si algo falla
    return rateLimit(`${identifier}:${endpoint}`, maxRequests, windowSeconds * 1000)
  }
}
