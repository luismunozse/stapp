/**
 * Da de baja los avisos push de ESTE dispositivo al cerrar sesión.
 *
 * El token (app nativa) y la suscripción (web) son del dispositivo, pero en el
 * servidor quedan atados al usuario que los registró. Si el logout no los da
 * de baja, quien use el dispositivo después sigue recibiendo los avisos del
 * anterior.
 *
 * Hay que llamarla ANTES de signOut: las dos rutas piden sesión.
 */

const PUSH_TOKEN_STORAGE_KEY = "stapp-push-token"
/** El logout no espera más que esto por la baja (sin red no hay a quién avisarle). */
const BAJA_TIMEOUT_MS = 4000

/** Guarda el token nativo que entregó el sistema, para poder darlo de baja en el logout. */
export function recordarPushToken(token: string): void {
  try {
    localStorage.setItem(PUSH_TOKEN_STORAGE_KEY, token)
  } catch {
    // storage bloqueado: el alta del próximo usuario igual lo reasigna en el servidor
  }
}

async function bajaNativa(signal: AbortSignal): Promise<void> {
  let token: string | null = null
  try {
    token = localStorage.getItem(PUSH_TOKEN_STORAGE_KEY)
  } catch {
    return
  }
  if (!token) return
  await fetch("/api/push-token", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
    signal,
  })
  try {
    localStorage.removeItem(PUSH_TOKEN_STORAGE_KEY)
  } catch {
    // storage bloqueado
  }
}

async function bajaWeb(signal: AbortSignal): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return
  // getRegistration y no `ready`: `ready` no resuelve nunca si no hay service worker.
  const registration = await navigator.serviceWorker.getRegistration()
  const subscription = await registration?.pushManager?.getSubscription()
  if (!subscription) return
  try {
    await fetch("/api/push/web-subscribe", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
      signal,
    })
  } finally {
    // Aunque el servidor no se entere (sin red), el navegador deja de recibir:
    // la suscripción muere acá y el próximo envío la marca inactiva.
    await subscription.unsubscribe().catch(() => {})
  }
}

/**
 * Nunca lanza y nunca demora el logout más que BAJA_TIMEOUT_MS: cerrar sesión
 * tiene que funcionar igual sin red.
 */
export async function darDeBajaPushDelDispositivo(): Promise<void> {
  if (typeof window === "undefined") return
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const limite = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      controller.abort()
      resolve()
    }, BAJA_TIMEOUT_MS)
  })
  const baja = Promise.allSettled([bajaNativa(controller.signal), bajaWeb(controller.signal)]).then(() => {})
  try {
    await Promise.race([baja, limite])
  } catch {
    // best effort
  } finally {
    if (timer) clearTimeout(timer)
  }
}
