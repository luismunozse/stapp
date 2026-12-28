"use client"

import { useSession } from "next-auth/react"
import { useRouter } from "next/navigation"
import { useCallback, useState, useRef, useEffect } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { PageShell } from "@/components/ui/page-shell"
import { UserAvatar } from "@/components/shared/user-avatar"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { PersonalInfo } from "@/components/perfil/personal-info"
import { ChangePassword } from "@/components/perfil/change-password"
import { SecuritySettings } from "@/components/configuracion/security-settings"
import { PushSettings } from "@/components/notifications/push-settings"
import { ZonaDePeligro } from "@/components/perfil/zona-de-peligro"
import { Camera, Trash2, User, Shield, Info, Bell } from "lucide-react"
import { toast } from "sonner"
import { AroCarga } from "@/components/ui/spinner"
import { STAppSpinner } from "@/components/shared/stapp-spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { pedirApi } from "@/lib/pedir-api"

interface ProfileData {
  nombre: string
  email: string
  rol: string
  hasPassword: boolean
  totpEnabled: boolean
  avatarUrl: string | null
}

export default function PerfilPage() {
  const { data: session, update } = useSession()
  const router = useRouter()
  const [uploading, setUploading] = useState(false)
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null)
  const [profile, setProfile] = useState<ProfileData | null>(null)
  const [loading, setLoading] = useState(true)
  const [errorCarga, setErrorCarga] = useState<unknown>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [tab, setTab] = useState("general")

  const leerPerfil = useCallback(async (): Promise<ProfileData | null> => {
    try {
      const res = await pedirApi("/api/users/profile", { cache: "no-store" }, "No pudimos cargar tu perfil.")
      const data: ProfileData = await res.json()
      setProfile(data)
      setErrorCarga(null)
      return data
    } catch (err) {
      setErrorCarga(err)
      return null
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void leerPerfil().then((data) => {
      if (data) setAvatarUrl(data.avatarUrl)
    })
  }, [leerPerfil])

  // Deep link de /legal/eliminar-cuenta: /perfil#eliminar abre la pestaña de seguridad.
  useEffect(() => {
    if (typeof window !== "undefined" && window.location.hash === "#eliminar") setTab("seguridad")
  }, [])

  const currentAvatar = avatarUrl ?? session?.user?.avatar ?? null

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    if (file.size > 2 * 1024 * 1024) {
      toast.error("El archivo supera el límite de 2 MB")
      return
    }

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      toast.error("Tipo de archivo no permitido. Usá JPG, PNG o WebP")
      return
    }

    setUploading(true)
    try {
      const formData = new FormData()
      formData.append("file", file)

      const res = await fetch("/api/users/avatar", { method: "POST", body: formData })
      const data = await res.json()

      if (!res.ok) {
        toast.error(data.error || "Error al subir avatar")
        return
      }

      setAvatarUrl(data.avatar_url)
      try { await update() } catch {}
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("stapp:profile-updated"))
      }
      router.refresh()
      toast.success("Avatar actualizado")
    } catch {
      toast.error("Error al subir avatar")
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  const handleDelete = async () => {
    setUploading(true)
    try {
      const res = await fetch("/api/users/avatar", { method: "DELETE" })
      if (!res.ok) {
        toast.error("Error al eliminar avatar")
        return
      }

      setAvatarUrl(null)
      try { await update() } catch {}
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("stapp:profile-updated"))
      }
      router.refresh()
    } catch {
      toast.error("Error al eliminar avatar")
    } finally {
      setUploading(false)
    }
  }

  const handleNameUpdated = async (newName?: string) => {
    // 1. Releer el perfil de la BD sin cache (es la fuente de verdad).
    const data = await leerPerfil()

    // 2. Intentar refrescar el JWT del cliente. NextAuth v5 beta no es del
    //    todo confiable acá, así que no dependemos solo de esto.
    try {
      await update({ name: newName ?? data?.nombre })
    } catch {
      // ignore
    }

    // 3. Disparar evento custom para que el navbar (que ahora lee el nombre
    //    de su propio fetch a /api/users/profile) lo refresque inmediatamente
    //    sin esperar al focus o a un reload.
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("stapp:profile-updated"))
    }

    // 4. Invalidar el Router Cache de Next para que los Server Components
    //    (dashboard, etc.) se re-rendericen.
    router.refresh()
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <STAppSpinner />
      </div>
    )
  }

  return (
    <PageShell
      title="Mi perfil"
      description="Gestioná tu información personal y seguridad"
    >
      <Tabs value={tab} onValueChange={setTab}>
        <div className="overflow-x-auto">
          <TabsList className="w-auto min-w-full sm:min-w-0">
            <TabsTrigger value="general" className="gap-2">
              <User className="h-4 w-4" />
              General
            </TabsTrigger>
            <TabsTrigger value="seguridad" className="gap-2">
              <Shield className="h-4 w-4" />
              Seguridad
            </TabsTrigger>
            <TabsTrigger value="notificaciones" className="gap-2">
              <Bell className="h-4 w-4" />
              Notificaciones
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="general" className="space-y-4 mt-4">
          {/* Avatar */}
          <Card>
            <CardHeader>
              <CardTitle>Avatar</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-center gap-6">
                <UserAvatar
                  src={currentAvatar}
                  nombre={session?.user?.name}
                  size="lg"
                />
                <div className="flex flex-col gap-2">
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={uploading}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {uploading ? (
                        <AroCarga className="mr-2 h-4 w-4" />
                      ) : (
                        <Camera className="mr-2 h-4 w-4" />
                      )}
                      Cambiar foto
                    </Button>
                    {currentAvatar && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={uploading}
                        onClick={handleDelete}
                      >
                        <Trash2 className="mr-2 h-4 w-4" />
                        Eliminar
                      </Button>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    JPG, PNG o WebP. Máximo 2 MB.
                  </p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={handleUpload}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Info personal */}
          {!profile && (
            <ErrorDeCarga que="tu perfil" error={errorCarga} onReintentar={() => void leerPerfil()} />
          )}
          {profile && (
            <PersonalInfo
              initialName={profile.nombre}
              email={profile.email}
              role={profile.rol}
              onNameUpdated={handleNameUpdated}
            />
          )}
        </TabsContent>

        <TabsContent value="seguridad" className="space-y-4 mt-4">
          {/* Cambio de contraseña */}
          {!profile ? (
            <ErrorDeCarga que="tu perfil" error={errorCarga} onReintentar={() => void leerPerfil()} />
          ) : profile.hasPassword ? (
            <ChangePassword />
          ) : (
            <Card>
              <CardContent className="flex items-center gap-3 py-4">
                <Info className="h-5 w-5 text-muted-foreground shrink-0" />
                <p className="text-sm text-muted-foreground">
                  Tu cuenta usa autenticación con Google. La contraseña se gestiona desde tu cuenta de Google.
                </p>
              </CardContent>
            </Card>
          )}

          {/* 2FA */}
          {profile && (
            <SecuritySettings totpEnabled={profile.totpEnabled} />
          )}

          <ZonaDePeligro />
        </TabsContent>

        <TabsContent value="notificaciones" className="space-y-4 mt-4">
          <PushSettings />
        </TabsContent>
      </Tabs>
    </PageShell>
  )
}
