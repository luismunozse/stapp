"use client"

import { ArrowLeftRight, Building2, ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { AuthSplitLayout } from "@/components/auth/auth-split-layout"
import { AuthHeader } from "@/components/auth/auth-header"
import { useIsNativePlatform } from "@/hooks/use-is-native-platform"
import { ENTRADA_CAMBIAR_NEGOCIO } from "@/lib/app-entry-tenants"

export default function TenantNotFoundPage() {
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"
  const homeUrl = `https://${rootDomain}`
  const enLaApp = useIsNativePlatform()

  return (
    <AuthSplitLayout>
      <div className="space-y-8">
        <AuthHeader
          icon={<Building2 />}
          tone="error"
          title="Negocio no encontrado"
          description="El negocio que buscás no existe o fue desactivado. Revisá que la dirección sea correcta o consultá al administrador del negocio."
        />
        <Button asChild className="w-full h-11 gap-2">
          {enLaApp ? (
            <a href={`${homeUrl}${ENTRADA_CAMBIAR_NEGOCIO}`}>
              <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
              Cambiar de negocio
            </a>
          ) : (
            <a href={homeUrl} target="_blank" rel="noopener noreferrer">
              Ir a {rootDomain}
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          )}
        </Button>
        <p className="text-center text-sm text-muted-foreground lg:text-left">
          ¿Querés crear tu propio negocio?{" "}
          {/* Con el dominio completo: en un subdominio que no existe, /registro vuelve a esta pantalla. */}
          <a href={`${homeUrl}/registro`} className="font-medium text-primary hover:underline">
            Registralo acá
          </a>
        </p>
      </div>
    </AuthSplitLayout>
  )
}
