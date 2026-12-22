"use client"

import { useSession, signOut, signIn } from "next-auth/react"
import { useEffect, useCallback, useRef, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { isPublicPath } from "@/lib/public-paths"
import { STAppSpinner } from "@/components/shared/stapp-spinner"

// Intervalo de verificación de sesión (cada 5 minutos)
const SESSION_CHECK_INTERVAL = 5 * 60 * 1000

// Mínimo entre refrescos de sesión. Foco y visibilitychange se disparan juntos
// (y varias veces al volver de un diálogo del sistema); refrescar en cada uno
// deja el status en "loading" una y otra vez.
const SESSION_CHECK_THROTTLE = 60 * 1000

// Rutas sin sesión: la lista compartida con el proxy más las páginas del sitio
// que no están ahí. Antes había una copia propia que se había quedado atrás
// (le faltaban /google-auth, /app-entry, /reset-password/<token>...): en esas
// pantallas se intentaba "restaurar la sesión" al volver el foco, lo que
// desmontaba la página. En /google-auth, cerrar el popup de Google devuelve el
// foco: la pantalla volvía a mostrar el botón mientras el login seguía por
// detrás y entraba al panel unos segundos después.
const OTRAS_RUTAS_PUBLICAS = new Set(["/", "/pricing", "/superadmin-login"])

export function esRutaSinSesion(pathname: string | null): boolean {
  if (!pathname) return false
  return OTRAS_RUTAS_PUBLICAS.has(pathname) || pathname.startsWith("/api/") || isPublicPath(pathname)
}

// Claves de localStorage para PWA
const PWA_REFRESH_TOKEN_KEY = "pwa_refresh_token"
const PWA_REFRESH_TOKEN_EXPIRES_KEY = "pwa_refresh_token_expires"

// Marca de recarga por restauración, por pestaña (sessionStorage).
// isRestoringRef solo protege dentro de una carga; sin esta marca, si la sesión
// sigue sin reconocerse después de recargar, el ciclo restaurar → recargar se
// repite sin fin y la página parece refrescarse sola. Eso además cancela
// cualquier trabajo en curso (por ejemplo, elegir un archivo para importar).
const PWA_RESTORE_RELOAD_KEY = "pwa_restore_reloaded"

// IndexedDB como backup para iOS PWA (localStorage puede limpiarse)
const IDB_NAME = "stapp_auth"
const IDB_STORE = "tokens"

async function idbGet(key: string): Promise<string | null> {
  try {
    return await new Promise((resolve) => {
      const req = indexedDB.open(IDB_NAME, 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore(IDB_STORE)
      }
      req.onsuccess = () => {
        const tx = req.result.transaction(IDB_STORE, "readonly")
        const store = tx.objectStore(IDB_STORE)
        const get = store.get(key)
        get.onsuccess = () => resolve(get.result ?? null)
        get.onerror = () => resolve(null)
        tx.oncomplete = () => req.result.close()
      }
      req.onerror = () => resolve(null)
    })
  } catch {
    return null
  }
}

async function idbSet(key: string, value: string): Promise<void> {
  try {
    await new Promise<void>((resolve) => {
      const req = indexedDB.open(IDB_NAME, 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore(IDB_STORE)
      }
      req.onsuccess = () => {
        const tx = req.result.transaction(IDB_STORE, "readwrite")
        tx.objectStore(IDB_STORE).put(value, key)
        tx.oncomplete = () => {
          req.result.close()
          resolve()
        }
        tx.onerror = () => {
          req.result.close()
          resolve()
        }
      }
      req.onerror = () => resolve()
    })
  } catch {
    // silenciar
  }
}

async function idbDelete(key: string): Promise<void> {
  try {
    await new Promise<void>((resolve) => {
      const req = indexedDB.open(IDB_NAME, 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore(IDB_STORE)
      }
      req.onsuccess = () => {
        const tx = req.result.transaction(IDB_STORE, "readwrite")
        tx.objectStore(IDB_STORE).delete(key)
        tx.oncomplete = () => {
          req.result.close()
          resolve()
        }
        tx.onerror = () => {
          req.result.close()
          resolve()
        }
      }
      req.onerror = () => resolve()
    })
  } catch {
    // silenciar
  }
}

/**
 * Guardar refresh token en localStorage + IndexedDB (dual write)
 */
export async function savePWATokens(refreshToken: string, expiresAt: string) {
  if (typeof window === "undefined") return
  localStorage.setItem(PWA_REFRESH_TOKEN_KEY, refreshToken)
  localStorage.setItem(PWA_REFRESH_TOKEN_EXPIRES_KEY, expiresAt)
  await idbSet(PWA_REFRESH_TOKEN_KEY, refreshToken)
  await idbSet(PWA_REFRESH_TOKEN_EXPIRES_KEY, expiresAt)
}

/**
 * Leer refresh token (localStorage primero, IndexedDB como fallback)
 */
async function readPWATokens(): Promise<{ refreshToken: string | null; expiresAt: string | null }> {
  if (typeof window === "undefined") return { refreshToken: null, expiresAt: null }

  let refreshToken = localStorage.getItem(PWA_REFRESH_TOKEN_KEY)
  let expiresAt = localStorage.getItem(PWA_REFRESH_TOKEN_EXPIRES_KEY)

  // Fallback a IndexedDB (iOS PWA puede borrar localStorage)
  if (!refreshToken) {
    refreshToken = await idbGet(PWA_REFRESH_TOKEN_KEY)
    expiresAt = await idbGet(PWA_REFRESH_TOKEN_EXPIRES_KEY)

    // Re-sync a localStorage si encontramos en IDB
    if (refreshToken) {
      localStorage.setItem(PWA_REFRESH_TOKEN_KEY, refreshToken)
      if (expiresAt) localStorage.setItem(PWA_REFRESH_TOKEN_EXPIRES_KEY, expiresAt)
    }
  }

  return { refreshToken, expiresAt }
}

/**
 * Limpiar tokens de ambos storages
 */
export async function clearPWATokens() {
  if (typeof window === "undefined") return
  localStorage.removeItem(PWA_REFRESH_TOKEN_KEY)
  localStorage.removeItem(PWA_REFRESH_TOKEN_EXPIRES_KEY)
  await idbDelete(PWA_REFRESH_TOKEN_KEY)
  await idbDelete(PWA_REFRESH_TOKEN_EXPIRES_KEY)
}

export function SessionRefresher({ children }: { children: React.ReactNode }) {
  const { data: session, status, update } = useSession()
  const pathname = usePathname()
  const router = useRouter()
  const lastActivityRef = useRef(Date.now())
  const lastCheckRef = useRef(0)
  const [isRestoring, setIsRestoring] = useState(false)
  const isRestoringRef = useRef(false)

  // Verificar si es ruta pública
  const esPublica = esRutaSinSesion(pathname)

  // Actualizar timestamp de última actividad
  const updateActivity = useCallback(() => {
    lastActivityRef.current = Date.now()
  }, [])

  // Intentar restaurar sesión usando refresh token (para PWA)
  const tryRestoreSession = useCallback(async () => {
    if (typeof window === "undefined") return false
    if (isRestoringRef.current) return false
    isRestoringRef.current = true
    setIsRestoring(true)

    try {
      const { refreshToken, expiresAt } = await readPWATokens()

      if (!refreshToken) {
        return false
      }

      // Verificar si el token no ha expirado
      if (expiresAt) {
        const expires = new Date(expiresAt)
        if (expires < new Date()) {
          console.log("[SessionRefresher] PWA refresh token expired, clearing")
          await clearPWATokens()
          return false
        }
      }

      console.log("[SessionRefresher] Attempting to restore session from PWA token")

      // Usar signIn con el refresh token
      const result = await signIn("credentials", {
        pwaRefreshToken: refreshToken,
        redirect: false,
      })

      if (result?.ok && !result?.error) {
        console.log("[SessionRefresher] Session restored successfully")

        // Obtener el nuevo refresh token (se rotó en authorize) y guardarlo
        try {
          const tokenRes = await fetch("/api/auth/get-refresh-token")
          if (tokenRes.ok) {
            const { refreshToken: newToken, expiresAt: newExpires } = await tokenRes.json()
            await savePWATokens(newToken, newExpires)
          }
        } catch (e) {
          console.error("[SessionRefresher] Error updating stored refresh token:", e)
        }

        // Recargar la página para aplicar la sesión completamente, pero una
        // sola vez por pestaña: si al volver la sesión sigue sin reconocerse,
        // recargar de nuevo solo reiniciaría el ciclo.
        let yaRecargo = false
        try {
          yaRecargo = sessionStorage.getItem(PWA_RESTORE_RELOAD_KEY) === "1"
          sessionStorage.setItem(PWA_RESTORE_RELOAD_KEY, "1")
        } catch {
          // sessionStorage bloqueado: sin marca no podemos garantizar el corte,
          // así que no recargamos para no arriesgar un bucle.
          yaRecargo = true
        }
        if (!yaRecargo) {
          window.location.reload()
        } else {
          console.warn("[SessionRefresher] Restauración repetida sin sesión válida: no se recarga de nuevo")
        }
        return true
      } else {
        console.log("[SessionRefresher] Failed to restore session, clearing tokens")
        await clearPWATokens()
        return false
      }
    } catch (error) {
      console.error("[SessionRefresher] Error restoring session:", error)
      await clearPWATokens()
      return false
    } finally {
      isRestoringRef.current = false
      setIsRestoring(false)
    }
  }, [])

  // Manejar error de sesión expirada
  const handleSessionError = useCallback(async () => {
    console.log("[SessionRefresher] Session expired, clearing PWA tokens")
    await clearPWATokens()
    await signOut({ redirect: false })
    router.push("/login?expired=true")
  }, [router])

  // Verificar y refrescar sesión.
  // Throttle: update() deja el status en "loading" mientras revalida, y foco +
  // visibilitychange llegan juntos (varias veces por interacción). Sin este
  // freno, cada vuelta a la ventana disparaba una ráfaga de refrescos.
  const checkSession = useCallback(async () => {
    if (status !== "authenticated" || esPublica) return

    const ahora = Date.now()
    if (ahora - lastCheckRef.current < SESSION_CHECK_THROTTLE) return
    lastCheckRef.current = ahora

    try {
      // Forzar actualización del token
      await update()
    } catch (error) {
      console.error("[SessionRefresher] Error updating session:", error)
    }
  }, [status, esPublica, update])

  // Detectar errores en la sesión
  useEffect(() => {
    if (session?.error === "RefreshTokenExpired") {
      handleSessionError()
    }
  }, [session?.error, handleSessionError])

  // Sesión reconocida: la restauración cumplió su objetivo, se limpia la marca
  // para que una restauración futura y legítima pueda volver a recargar.
  useEffect(() => {
    if (status !== "authenticated") return
    try {
      sessionStorage.removeItem(PWA_RESTORE_RELOAD_KEY)
    } catch {
      // sin sessionStorage no hay marca que limpiar
    }
  }, [status])

  // Intentar restaurar sesión si no hay sesión activa (para PWA)
  useEffect(() => {
    if (
      status === "unauthenticated" &&
      !esPublica &&
      !isRestoringRef.current
    ) {
      tryRestoreSession()
    }
  }, [status, esPublica, tryRestoreSession])

  // Polling periódico para mantener sesión activa
  useEffect(() => {
    if (status !== "authenticated" || esPublica) return

    const interval = setInterval(() => {
      // Solo refrescar si hubo actividad reciente (últimos 30 minutos)
      const timeSinceActivity = Date.now() - lastActivityRef.current
      if (timeSinceActivity < 30 * 60 * 1000) {
        checkSession()
      }
    }, SESSION_CHECK_INTERVAL)

    return () => clearInterval(interval)
  }, [status, esPublica, checkSession])

  // Detectar actividad del usuario
  useEffect(() => {
    if (typeof window === "undefined") return

    const events = ["mousedown", "keydown", "touchstart", "scroll"]
    events.forEach((event) => {
      window.addEventListener(event, updateActivity, { passive: true })
    })

    return () => {
      events.forEach((event) => {
        window.removeEventListener(event, updateActivity)
      })
    }
  }, [updateActivity])

  // Refrescar sesión cuando la app vuelve al foco (importante para PWA)
  useEffect(() => {
    if (typeof window === "undefined") return

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        if (status === "authenticated") {
          checkSession()
        } else if (status === "unauthenticated" && !esPublica && !isRestoringRef.current) {
          tryRestoreSession()
        }
      }
    }

    const handleFocus = () => {
      if (status === "authenticated") {
        checkSession()
      } else if (status === "unauthenticated" && !esPublica && !isRestoringRef.current) {
        tryRestoreSession()
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange)
    window.addEventListener("focus", handleFocus)

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      window.removeEventListener("focus", handleFocus)
    }
  }, [status, esPublica, checkSession, tryRestoreSession])

  // Mostrar indicador de carga mientras restaura
  if (isRestoring) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-background">
        <div className="text-center">
          <STAppSpinner className="mx-auto mb-4" />
          <p className="text-muted-foreground">Restaurando sesión...</p>
        </div>
      </div>
    )
  }

  return <>{children}</>
}
