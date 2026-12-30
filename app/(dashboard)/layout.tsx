import { Navbar } from "@/components/layout/navbar"
import { SidebarProvider } from "@/components/layout/sidebar-context"
import { SidebarMain } from "@/components/layout/sidebar-main"
import { AvisosBajoLaBarra } from "@/components/layout/avisos-bajo-la-barra"
import { GuardiaDeCambios } from "@/components/layout/guardia-de-cambios"
import { TrialBanner } from "@/components/subscription/trial-banner"
import { TrialCountdownBanner } from "@/components/billing/trial-countdown-banner"
import { AvisoPagoUnicoBanner } from "@/components/billing/aviso-pago-unico"
import { UsageWarningBanner } from "@/components/subscription/usage-warning-banner"
import { PolicyChangeModal } from "@/components/subscription/policy-change-modal"
import { SkipLinks } from "@/components/shared/skip-links"
import { NievePanelNavidad } from "@/components/shared/nieve-panel-navidad"
import { ApkDownloadBanner } from "@/components/shared/apk-download-banner"
import { MaintenanceBanner } from "@/components/shared/maintenance-banner"
import { apagaAvisosDePlan, avisoGeneralVisible } from "@/lib/aviso-general"
import { ImpersonationBanner } from "@/components/superadmin/impersonation-banner"
import { SampleDataBannerWrapper } from "@/components/onboarding/sample-data-banner-wrapper"
import { GuidedTour } from "@/components/guided-tour"
import { OfflineProvider } from "@/contexts/offline-context"
import { OfflineBanner } from "@/components/offline/offline-banner"
import { SyncStatusIndicator } from "@/components/offline/sync-status-indicator"
import { CapacitorBackButtonHandler } from "@/components/capacitor/back-button-handler"
import { AsistenteProvider } from "@/components/asistente/asistente-context"
import { auth } from "@/lib/auth"
import { isSuperadminEmail } from "@/lib/superadmin-auth"
import { canUseAsistente } from "@/lib/asistente/access"
import { hasValidAccess, getTrialInfo, getSubscriptionInfo } from "@/lib/subscriptions"
import { avisoPagoUnico, cuando } from "@/lib/subscriptions/pago-unico"
import { supabaseAdmin } from "@/lib/supabase"
import { debeVerAvisoCambioPolitica } from "@/lib/politica-trial"
import { redirect } from "next/navigation"
import { unstable_cache } from "next/cache"
import { connection } from "next/server"

// Cachear verificación de acceso por 1 minuto para mejorar performance
const getCachedAccessInfo = unstable_cache(
  async (organizationId: string) => {
    const [accessResult, trialInfo, subscription] = await Promise.all([
      hasValidAccess(organizationId),
      getTrialInfo(organizationId),
      getSubscriptionInfo(organizationId),
    ])
    return {
      accessResult,
      trialInfo,
      planNombre: subscription?.planNombre || "Profesional",
      avisoPago: avisoPagoUnico(subscription, new Date()),
    }
  },
  ["access-info", "by-org"],
  { revalidate: 60, tags: ["subscription"] }
)

// Cachear el gate del asistente por 1 minuto — evita ~3 queries de
// suscripción/override en cada navegación del dashboard (mismo patrón que
// getCachedAccessInfo arriba).
const getCachedAsistenteEnabled = unstable_cache(
  async (organizationId: string) => canUseAsistente(organizationId),
  ["asistente-enabled", "by-org"],
  { revalidate: 60, tags: ["subscription"] }
)

/**
 * Si no se pudo leer la suscripción se deja entrar, igual que el proxy: bloquear
 * diciendo "tu prueba terminó" le cierra el sistema a quien está pagando. El
 * error no se cachea, así que la próxima navegación vuelve a leer.
 */
async function leerAcceso(organizationId: string) {
  try {
    return { ...(await getCachedAccessInfo(organizationId)), leido: true }
  } catch (error) {
    console.error("[DashboardLayout] No se pudo leer la suscripción:", error)
    return {
      accessResult: { hasAccess: true, reason: undefined },
      trialInfo: { isInTrial: false, isPaid: false, daysRemaining: 0 },
      planNombre: "",
      avisoPago: null,
      leido: false,
    }
  }
}

// Query directo sin cache — es un single-row lookup por PK, ultra rápido
async function getMaintenanceBanner() {
  await connection()
  const { data } = await supabaseAdmin
    .from("maintenance_banner")
    .select("active, message, severity")
    .eq("id", "global")
    .maybeSingle()
  return data
}

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await auth()

  if (!session) {
    redirect("/login")
  }

  const organizationId = session.user.organizationId

  // Superadmin siempre tiene acceso (no depende de suscripción)
  const superadmin = isSuperadminEmail(session.user.email) && session.user.isSuperadmin === true

  // Verificar acceso válido con caché (trial no expirado o suscripción activa)
  const { accessResult, trialInfo, planNombre, avisoPago, leido } = await leerAcceso(organizationId)

  if (!accessResult.hasAccess && !superadmin) {
    // Redirigir a página de trial expirado/bloqueo
    redirect(`/suscripcion-requerida?reason=${accessResult.reason || "trial_expired"}`)
  }

  // Gate del asistente IA (plan Profesional con suscripción ACTIVE)
  // Con error queda abierto: /api/asistente vuelve a comprobar el plan.
  const asistenteEnabled = await getCachedAsistenteEnabled(organizationId).catch(() => true)

  // Verificar si tiene datos de ejemplo
  const { data: orgData } = await supabaseAdmin
    .from("organizations")
    .select("has_sample_data, onboarding_completed, created_at, zona_horaria")
    .eq("id", organizationId)
    .single()

  const hasSampleData = orgData?.has_sample_data || false
  const esAdmin = session.user.role === "ADMIN"
  const enPrueba = trialInfo.isInTrial && !trialInfo.isPaid
  // La suscripción la maneja el administrador: al resto no se le avisa.
  const showTrialBanner = enPrueba && esAdmin
  // El aviso de cambio de políticas es sólo para cuentas previas al cambio:
  // las nuevas ya aceptaron la política vigente al registrarse.
  const showPolicyChange = showTrialBanner && debeVerAvisoCambioPolitica(orgData?.created_at)

  const ahora = new Date()
  const zonaHoraria = orgData?.zona_horaria || undefined

  // Banner de mantenimiento global (gestionado por superadmin)
  const maintenanceBanner = await getMaintenanceBanner()
  const showMaintenanceBanner = avisoGeneralVisible(maintenanceBanner)
  const sinAvisosDePlan = apagaAvisosDePlan(maintenanceBanner)
  // Los que en el celular van fijos bajo el encabezado y necesitan su lugar.
  const avisoFijoEnCelular = sinAvisosDePlan || showTrialBanner

  return (
    <SidebarProvider>
      <OfflineProvider>
        {/* Asistente IA: botón en la barra superior + panel lateral (bloqueado si el plan no lo incluye) */}
        <AsistenteProvider enabled={asistenteEnabled}>
        <div
          className="min-h-dvh"
          style={
            {
              // Where sticky in-page bars (MobileSectionTabs) stop on phones:
              // under the fixed mobile header, plus the fixed trial/maintenance
              // pill when it shows. Desktop has no fixed top bar.
              "--app-sticky-top":
                avisoFijoEnCelular
                  ? "calc(3.5rem + var(--aviso-alto, 2.5rem) + env(safe-area-inset-top, 0px))"
                  : "calc(3.5rem + env(safe-area-inset-top, 0px))",
            } as React.CSSProperties
          }
        >
          <SkipLinks />
          <NievePanelNavidad />
          {session.user.isImpersonating && (
            <ImpersonationBanner viewingAs={session.user.name || session.user.email || "tenant"} />
          )}
          <OfflineBanner />
          <Navbar zonaHoraria={orgData?.zona_horaria} />
          {/* Banner de descarga APK para móvil (no se muestra en app nativa) */}
          {!showMaintenanceBanner && !showTrialBanner && !hasSampleData && <ApkDownloadBanner variant="top" />}
          {/* `lg:pt-10`: con o sin avisos, el contenido empieza debajo de la barra
              fija de escritorio; si no, tapa los botones del encabezado de cada página. */}
          <SidebarMain
            className={
              avisoFijoEnCelular
                ? "pt-[calc(3.5rem+var(--aviso-alto,2.5rem)+env(safe-area-inset-top,0px))] lg:pt-10"
                : "pt-[calc(3.5rem+env(safe-area-inset-top,0px))] lg:pt-10"
            }
          >
            <AvisosBajoLaBarra>
              {/* Aviso general (gestionado por superadmin). Uno de mantenimiento o
                  crítico va solo; uno informativo convive con los de plan. */}
              {showMaintenanceBanner && maintenanceBanner && (
                <MaintenanceBanner
                  message={maintenanceBanner.message}
                  severity={maintenanceBanner.severity as "INFO" | "WARNING" | "CRITICAL"}
                />
              )}
              {!sinAvisosDePlan && showTrialBanner && (
                <TrialBanner daysRemaining={trialInfo.daysRemaining} planNombre={planNombre} />
              )}
              {/* Prueba vencida o plan Free. Durante la prueba ya avisa TrialBanner. */}
              {leido && esAdmin && !enPrueba && !sinAvisosDePlan && <TrialCountdownBanner />}
              {/* Vence un pago único: nadie le cobra solo. */}
              {avisoPago && esAdmin && !sinAvisosDePlan && (
                <AvisoPagoUnicoBanner
                  tipo={avisoPago.tipo}
                  vence={cuando(avisoPago.vence, ahora, zonaHoraria)}
                  margenHasta={cuando(avisoPago.margenHasta, ahora, zonaHoraria)}
                  ultimoDia={avisoPago.ultimoDia}
                />
              )}
              {/* Aviso de uso cuando se acerca a límites del plan Free (>=80%). */}
              {leido && !enPrueba && !sinAvisosDePlan && <UsageWarningBanner />}
            </AvisosBajoLaBarra>
            {hasSampleData && <SampleDataBannerWrapper puedeBorrar={esAdmin} />}
            {children}
          </SidebarMain>
          {/* Modal de cambio de políticas - una sola vez, sólo cuentas previas al cambio */}
          {showPolicyChange && (
            <PolicyChangeModal daysRemaining={trialInfo.daysRemaining} />
          )}
          {/* Tour guiado - se muestra automáticamente la primera vez */}
          <GuidedTour />
          {/* Indicador de operaciones offline pendientes */}
          <SyncStatusIndicator />
          {/* Handler del botón "Atrás" hardware (Android/Capacitor) */}
          <CapacitorBackButtonHandler />
          {/* Pregunta antes de salir de una pantalla con cambios sin guardar */}
          <GuardiaDeCambios />
        </div>
        </AsistenteProvider>
      </OfflineProvider>
    </SidebarProvider>
  )
}
