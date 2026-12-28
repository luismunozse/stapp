import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireSuperadmin } from "@/lib/superadmin-auth"
import { createSuperadminAuditLogger } from "@/lib/superadmin-audit"
import { safeParseBody } from "@/lib/api-utils"
import { VALID_CRON_PATHS } from "@/lib/cron-config"

// Importar las funciones de cron directamente
import { GET as engagementCron } from "@/app/api/cron/engagement/route"
import { GET as featureUsageCron } from "@/app/api/cron/feature-usage/route"
import { GET as trialManagementCron } from "@/app/api/cron/trial-management/route"
import { GET as recordatoriosCron } from "@/app/api/cron/recordatorios/route"
import { GET as lifecycleEmailsCron } from "@/app/api/cron/lifecycle-emails/route"
import { GET as subscriptionSweepCron } from "@/app/api/cron/subscription-sweep/route"
import { GET as whatsappHealthCron } from "@/app/api/cron/whatsapp-health/route"
import { GET as garantiasPorVencerCron } from "@/app/api/cron/garantias-por-vencer/route"
import { GET as mantenimientosCron } from "@/app/api/cron/mantenimientos/route"
import { GET as avisosPushCron } from "@/app/api/cron/avisos-push/route"

const CRON_HANDLERS: Record<string, (req: Request) => Promise<Response>> = {
  "/api/cron/engagement": engagementCron,
  "/api/cron/feature-usage": featureUsageCron,
  "/api/cron/trial-management": trialManagementCron,
  "/api/cron/recordatorios": recordatoriosCron,
  "/api/cron/lifecycle-emails": lifecycleEmailsCron,
  "/api/cron/subscription-sweep": subscriptionSweepCron,
  "/api/cron/whatsapp-health": whatsappHealthCron,
  "/api/cron/garantias-por-vencer": garantiasPorVencerCron,
  "/api/cron/mantenimientos": mantenimientosCron,
  "/api/cron/avisos-push": avisosPushCron,
}

export const maxDuration = 60

export async function POST(request: NextRequest) {
  try {
    const { error, email } = await requireSuperadmin()
    if (error) return error

    const parsed = await safeParseBody(request, z.object({ path: z.string().min(1) }))
    if ("error" in parsed) return parsed.error

    const { path } = parsed.data
    const handler = CRON_HANDLERS[path]
    if (!handler) {
      return NextResponse.json({ error: "Ruta de cron no válida" }, { status: 400 })
    }

    // Auditoría fail-closed ANTES de correr el cron.
    const intento = await createSuperadminAuditLogger(email, request).exigir({
      action: "CRON_RUN",
      entity: "cron_jobs",
      description: `Cron ejecutado manualmente: ${path}`,
      metadata: { cronPath: path },
    })
    if (!intento.ok) return intento.respuesta

    // Crear un request fake con el CRON_SECRET para pasar la autenticación.
    // `force=1`: una corrida manual debe ejecutarse ahora, sin importar la hora
    // local de cada org (recordatorios sólo procesa las orgs donde son las 10).
    const cronSecret = process.env.CRON_SECRET
    const fakeUrl = new URL(request.url)
    fakeUrl.searchParams.set("force", "1")
    const fakeRequest = new Request(fakeUrl, {
      headers: {
        ...(cronSecret ? { authorization: `Bearer ${cronSecret}` } : {}),
      },
    })

    // Ejecutar el handler directamente (sin fetch)
    const response = await handler(fakeRequest)
    const data = await response.json()

    await intento.completar(
      { success: response.ok, status: response.status },
      response.ok ? "completado" : "fallido"
    )

    return NextResponse.json(data, { status: response.status })
  } catch (error) {
    console.error("Error running cron:", error)
    return NextResponse.json({ error: "Error al ejecutar cron" }, { status: 500 })
  }
}
