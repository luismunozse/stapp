"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Download, Share, X, Plus } from "lucide-react"
import { isNativePlatform } from "@/lib/capacitor"
import { useCapaPrioritaria } from "@/hooks/use-capa-prioritaria"

type InstallState = "hidden" | "android" | "ios"

export function PWAInstaller() {
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null)
  const [installState, setInstallState] = useState<InstallState>("hidden")
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    // No mostrar si estamos en Capacitor (ya es app nativa)
    if (isNativePlatform()) return

    // Solo activar PWA en subdominios de tenant (slug.stapp.com.ar)
    // No en el dominio principal (stapp.com.ar) ni en admin
    const hostname = window.location.hostname
    const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"
    const rootParts = rootDomain.split(".").length
    const hostParts = hostname.split(".").length
    const isLocalDev = hostname === "localhost" || hostname === "127.0.0.1"
    const isLocalSubdomain = hostname.endsWith(".local") && hostname.split(".").length >= 2 && hostname.split(".")[0] !== "stapp" && hostname.split(".")[0] !== "www"
    const isProductionSubdomain = hostParts > rootParts && hostname.split(".")[0] !== "www" && hostname.split(".")[0] !== "admin"
    const isTenantSubdomain = isLocalSubdomain || isProductionSubdomain

    if (isLocalDev || !isTenantSubdomain) return

    // Check if already installed or dismissed
    if (window.matchMedia("(display-mode: standalone)").matches) {
      return // Already installed as PWA
    }

    const wasDismissed = localStorage.getItem("pwa-install-dismissed")
    if (wasDismissed) {
      const dismissedTime = parseInt(wasDismissed)
      // Show again after 7 days
      if (Date.now() - dismissedTime < 7 * 24 * 60 * 60 * 1000) {
        return
      }
    }

    // El registro del Service Worker y el flujo de actualización viven en
    // PWAUpdater (dueño único del ciclo de vida del SW). Acá solo manejamos
    // el banner de instalación.

    // Detect iOS
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as any).MSStream
    const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent)

    if (isIOS && isSafari) {
      // Show iOS install instructions after a small delay
      setTimeout(() => setInstallState("ios"), 2000)
      return
    }

    // Detectar evento de instalación (Android/Chrome)
    const handler = (e: Event) => {
      e.preventDefault()
      setDeferredPrompt(e)
      setInstallState("android")
    }

    window.addEventListener("beforeinstallprompt", handler)

    return () => {
      window.removeEventListener("beforeinstallprompt", handler)
    }
  }, [])

  const handleInstall = async () => {
    if (!deferredPrompt) return

    deferredPrompt.prompt()
    const { outcome } = await deferredPrompt.userChoice

    if (outcome === "accepted") {
      setInstallState("hidden")
    }

    setDeferredPrompt(null)
  }

  const handleDismiss = () => {
    setInstallState("hidden")
    setDismissed(true)
    localStorage.setItem("pwa-install-dismissed", Date.now().toString())
  }

  // Una sola capa de primer ingreso por sesión (auditoría UX §5.1): si ya se
  // mostró el tour, las novedades u otro aviso, la sugerencia espera.
  const quiere = installState !== "hidden" && !dismissed
  const permitido = useCapaPrioritaria("pwa-instalar", quiere)

  if (!quiere || !permitido) return null

  // iOS Install Banner
  if (installState === "ios") {
    return (
      <div className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] lg:bottom-4 left-4 right-4 lg:left-auto lg:right-4 lg:max-w-sm bg-card border shadow-lg rounded-lg z-50 overflow-hidden">
        <div className="p-4">
          <div className="flex items-start justify-between mb-3">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-primary flex items-center justify-center">
                <span className="text-primary-foreground font-bold text-lg">ST</span>
              </div>
              <div>
                <div className="font-bold">Instalar STApp</div>
                <div className="text-sm text-muted-foreground">
                  Agregá la app a tu pantalla de inicio
                </div>
              </div>
            </div>
            <IconButton
              label="Cerrar"
              variant="ghost"
              className="h-8 w-8 -mr-2 -mt-2"
              onClick={handleDismiss}
            >
              <X className="h-4 w-4" />
            </IconButton>
          </div>

          <div className="space-y-3 text-sm">
            <div className="flex items-center gap-3 p-2 rounded-lg bg-muted">
              <div className="flex items-center justify-center w-8 h-8 rounded-full bg-primary text-primary-foreground text-xs font-bold">
                1
              </div>
              <div className="flex items-center gap-2">
                <span>Tocá el botón</span>
                <Share className="h-5 w-5 text-primary" />
                <span className="font-medium">Compartir</span>
              </div>
            </div>

            <div className="flex items-center gap-3 p-2 rounded-lg bg-muted">
              <div className="flex items-center justify-center w-8 h-8 rounded-full bg-primary text-primary-foreground text-xs font-bold">
                2
              </div>
              <div className="flex items-center gap-2">
                <span>Seleccioná</span>
                <Plus className="h-5 w-5 text-primary" />
                <span className="font-medium">Agregar a inicio</span>
              </div>
            </div>
          </div>
        </div>

        <div className="bg-muted/50 px-4 py-2 text-xs text-center text-muted-foreground">
          Acceso rápido sin necesidad de App Store
        </div>
      </div>
    )
  }

  // Android/Chrome Install Banner
  return (
    <div className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] lg:bottom-4 left-4 right-4 lg:left-auto lg:right-4 lg:max-w-sm bg-card border shadow-lg rounded-lg z-50 overflow-hidden">
      <div className="p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-primary flex items-center justify-center">
              <span className="text-primary-foreground font-bold text-lg">ST</span>
            </div>
            <div>
              <div className="font-bold">Instalar STApp</div>
              <div className="text-sm text-muted-foreground">
                Instalala para tener acceso rápido
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <IconButton
              label="Cerrar"
              variant="ghost"
              className="h-8 w-8"
              onClick={handleDismiss}
            >
              <X className="h-4 w-4" />
            </IconButton>
            <Button
              size="sm"
              onClick={handleInstall}
            >
              <Download className="mr-2 h-4 w-4" />
              Instalar
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
