"use client"

import { useEffect, useRef } from "react"
import { useSession } from "next-auth/react"
import { useRouter } from "next/navigation"
import { isNativePlatform, getPlatform } from "@/lib/capacitor"
import { recordarPushToken } from "@/lib/push/baja-dispositivo"

/**
 * Primera versión de la app (versionCode) compilada con google-services.json.
 * Sin ese archivo no hay Firebase, y register() no falla con un error que se
 * pueda atrapar acá: Android cierra la app. Así salió la 4 (1.1.0) en Play.
 */
export const PRIMERA_VERSION_CON_FIREBASE = 5

/** Ante la duda, false: quedarse sin avisos es mejor que una app que se cierra. */
async function appTieneFirebase(): Promise<boolean> {
  try {
    const { App } = await import("@capacitor/app")
    const { build } = await App.getInfo()
    return Number(build) >= PRIMERA_VERSION_CON_FIREBASE
  } catch {
    return false
  }
}

/**
 * Hook que registra push notifications en plataformas nativas (Capacitor).
 * Requiere @capacitor/push-notifications instalado.
 * En web no hace nada.
 *
 * También maneja el deep-linking cuando el usuario toca una notificación:
 * lee `notification.data.path` y navega a esa ruta.
 */
export function usePushNotifications() {
  const { data: session } = useSession()
  const router = useRouter()
  const registeredRef = useRef(false)

  useEffect(() => {
    if (!session?.user?.id || !isNativePlatform() || registeredRef.current) return

    let cleanup: (() => void) | undefined

    async function setupPush() {
      if (!(await appTieneFirebase())) return
      try {
        // Dynamic import - only resolves when @capacitor/push-notifications is installed
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const mod: any = await import("@capacitor/push-notifications" as any)
        const PushNotifications = mod.PushNotifications

        const permResult = await PushNotifications.requestPermissions()
        if (permResult.receive !== "granted") return

        await PushNotifications.register()

        // Listener para recibir el token
        const tokenListener = await PushNotifications.addListener("registration", async (token: { value: string }) => {
          registeredRef.current = true
          // Para poder darlo de baja en el logout (lib/push/baja-dispositivo.ts).
          recordarPushToken(token.value)
          try {
            await fetch("/api/push-token", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                token: token.value,
                platform: getPlatform(),
              }),
            })
          } catch (err) {
            console.error("Error registering push token:", err)
          }
        })

        const errorListener = await PushNotifications.addListener("registrationError", (err: unknown) => {
          console.error("Push registration error:", err)
        })

        // Deep-linking: cuando el usuario toca la notificación, leer
        // `notification.data.path` y navegar a esa ruta dentro de la app.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const actionListener = await PushNotifications.addListener("pushNotificationActionPerformed", (action: any) => {
          try {
            const path: string | undefined = action?.notification?.data?.path
            if (path && typeof path === "string" && path.startsWith("/")) {
              // Usamos router.push para navegación SPA cuando es una ruta interna.
              router.push(path)
            } else if (path && /^https?:\/\//i.test(path)) {
              window.location.href = path
            }
          } catch (err) {
            console.error("Error handling push action:", err)
          }
        })

        cleanup = () => {
          tokenListener.remove()
          errorListener.remove()
          actionListener.remove()
        }
      } catch {
        // @capacitor/push-notifications not installed - skip silently
      }
    }

    setupPush()

    return () => {
      cleanup?.()
    }
  }, [session?.user?.id, router])
}
