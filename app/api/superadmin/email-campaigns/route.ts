import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireSuperadmin } from "@/lib/superadmin-auth"
import { supabaseAdmin } from "@/lib/supabase"
import { createSuperadminAuditLogger } from "@/lib/superadmin-audit"
import { safeParseBody } from "@/lib/api-utils"
import { fetchAllRows, fetchAllRowsIn } from "@/lib/fetch-all-rows"
import { leerCancelaciones } from "@/lib/superadmin-cancelaciones"

const ENVIALOSIMPLE_API_URL = "https://backend.envialosimple.email/api/v1/mail/send"
const EMAIL_FROM = process.env.EMAIL_FROM || "noreply@stapp.com.ar"

const emailCampaignSchema = z.object({
  segmentId: z.string().optional(),
  // organizations.id es un cuid (TEXT), no un UUID: .uuid() rechazaba toda campaña.
  organizationIds: z.array(z.string().min(1).max(64)).min(1, "Debe seleccionar al menos una organización"),
  subject: z.string().min(1, "Asunto requerido").max(200),
  htmlContent: z.string().min(1, "Contenido requerido").max(100000),
  emailType: z.string().optional(),
  // El mismo valor al reintentar: a quien ya le llegó no se le vuelve a escribir.
  envioId: z.string().uuid().optional(),
})

const TIPOS_DE_CAMPANA = ["CAMPAIGN_CUSTOM", "CAMPAIGN_TRIAL_EXPIRED", "CAMPAIGN_TRIAL_EXPIRING", "CAMPAIGN_WIN_BACK", "CAMPAIGN_UPGRADE"]
const CAMPANAS_EN_HISTORIAL = 50

interface CorreoDeCampana {
  email_type: string
  status: string
  sent_at: string
  metadata: { subject?: string; envioId?: string } | null
}

// GET: Obtener segmentos disponibles y historial de campañas
export async function GET() {
  try {
    const { error } = await requireSuperadmin()
    if (error) return error

    const now = new Date()

    const in3Days = new Date(now)
    in3Days.setDate(in3Days.getDate() + 3)
    const in7Days = new Date(now)
    in7Days.setDate(in7Days.getDate() + 7)

    // Las audiencias se resuelven en SQL (superadmin_campania_segmentos). Antes
    // se leían suscripciones, orgs y órdenes de 7/30 días por PostgREST, que
    // corta en 1000 filas sin error; y la de órdenes filtraba por created_at,
    // que ordenes_servicio no tiene: fallaba en silencio y TODAS las orgs
    // activas caían en "inactivos".
    const [segmentosRes, cancelaciones, historialData] = await Promise.all([
      supabaseAdmin.rpc("superadmin_campania_segmentos"),

      // No salen del SQL: esa función busca status CANCELED, y quien cancela
      // su plan ahora pasa a Free.
      leerCancelaciones(),

      // Historial: hay una fila por destinatario, así que se leen todas.
      fetchAllRows<CorreoDeCampana>(
        "lifecycle_emails",
        "id, email_type, status, sent_at, metadata",
        (q) => q.in("email_type", TIPOS_DE_CAMPANA),
        [{ column: "sent_at", ascending: false }]
      ),
    ])

    if (segmentosRes.error) throw segmentosRes.error

    type OrgSegmento = { id: string; nombre: string; slug: string; trial_end?: string | null }
    const seg = (segmentosRes.data ?? {}) as {
      trials?: OrgSegmento[]
      inactivas_7?: OrgSegmento[]
      inactivas_30?: OrgSegmento[]
    }

    // Clasificar trials por estado
    const allTrials = seg.trials ?? []
    const trialExpiredData = allTrials.filter(s => new Date(s.trial_end!) <= now)
    const trialExpiring3Data = allTrials.filter(s => {
      const te = new Date(s.trial_end!)
      return te > now && te <= in3Days
    })
    const trialExpiring7Data = allTrials.filter(s => {
      const te = new Date(s.trial_end!)
      return te > now && te <= in7Days
    })
    const allTrialingActiveData = allTrials.filter(s => new Date(s.trial_end!) > now)

    const inactivos7 = seg.inactivas_7 ?? []
    const inactivos30 = seg.inactivas_30 ?? []
    const cancelados: OrgSegmento[] = cancelaciones.map((c) => ({ id: c.organizationId, nombre: c.nombre, slug: c.slug }))

    const formatOrgs = (data: OrgSegmento[]) =>
      data.map((o) => ({
        id: o.id,
        nombre: o.nombre,
        slug: o.slug,
        trialEnd: o.trial_end ?? null,
      }))

    const segments = [
      {
        id: "trial_expired",
        nombre: "Trials vencidos",
        descripcion: "Organizaciones con trial expirado que no se suscribieron",
        count: trialExpiredData.length,
        orgs: formatOrgs(trialExpiredData),
        color: "red",
      },
      {
        id: "trial_expiring_3",
        nombre: "Trial vence en 3 días",
        descripcion: "Organizaciones con trial por vencer en los próximos 3 días",
        count: trialExpiring3Data.length,
        orgs: formatOrgs(trialExpiring3Data),
        color: "orange",
      },
      {
        id: "trial_expiring_7",
        nombre: "Trial vence en 7 días",
        descripcion: "Organizaciones con trial por vencer en los próximos 7 días",
        count: trialExpiring7Data.length,
        orgs: formatOrgs(trialExpiring7Data),
        color: "amber",
      },
      {
        id: "all_trialing",
        nombre: "Todos los trials activos",
        descripcion: "Todas las organizaciones en período de prueba",
        count: allTrialingActiveData.length,
        orgs: formatOrgs(allTrialingActiveData),
        color: "blue",
      },
      {
        id: "inactive_7",
        nombre: "Inactivos 7+ días",
        descripcion: "Organizaciones sin órdenes en los últimos 7 días",
        count: inactivos7.length,
        orgs: formatOrgs(inactivos7),
        color: "yellow",
      },
      {
        id: "inactive_30",
        nombre: "Inactivos 30+ días",
        descripcion: "Organizaciones sin órdenes en los últimos 30 días",
        count: inactivos30.length,
        orgs: formatOrgs(inactivos30),
        color: "red",
      },
      {
        id: "canceled",
        nombre: "Cancelados",
        descripcion: "Organizaciones que cancelaron o no renovaron su plan",
        count: cancelados.length,
        orgs: formatOrgs(cancelados),
        color: "gray",
      },
    ]

    // Agrupar historial por campaña: por envío y, en las viejas, por tipo y minuto.
    const campaigns: Array<{
      emailType: string
      sentAt: string
      totalSent: number
      totalFailed: number
      subject: string
    }> = []

    const grouped = new Map<string, CorreoDeCampana[]>()
    for (const h of historialData) {
      const key = h.metadata?.envioId ?? `${h.email_type}_${h.sent_at?.slice(0, 16)}`
      if (!grouped.has(key)) grouped.set(key, [])
      grouped.get(key)!.push(h)
    }
    for (const items of [...grouped.values()].slice(0, CAMPANAS_EN_HISTORIAL)) {
      campaigns.push({
        emailType: items[0].email_type,
        sentAt: items[0].sent_at,
        totalSent: items.filter((i) => i.status === "SENT").length,
        totalFailed: items.filter((i) => i.status === "FAILED").length,
        subject: items[0].metadata?.subject || items[0].email_type,
      })
    }

    return NextResponse.json({ segments, campaigns })
  } catch (error) {
    console.error("Error fetching email campaign data:", error)
    return NextResponse.json(
      { error: "Error al obtener datos de campañas" },
      { status: 500 }
    )
  }
}

// POST: Enviar campaña de email
export async function POST(request: NextRequest) {
  try {
    const { error: authError, email: superadminEmail } = await requireSuperadmin()
    if (authError) return authError

    const parsed = await safeParseBody(request, emailCampaignSchema)
    if ("error" in parsed) return parsed.error

    const { segmentId, organizationIds, subject, htmlContent, emailType, envioId } = parsed.data

    const apiKey = process.env.ENVIALOSIMPLE_API_KEY
    if (!apiKey) {
      return NextResponse.json(
        { error: "ENVIALOSIMPLE_API_KEY no configurada" },
        { status: 500 }
      )
    }

    // Admins de las organizaciones seleccionadas. Paginado y por tramos de ids:
    // un segmento puede tener miles de orgs (y más de 1000 admins), y una
    // lectura sin paginar se corta en 1000 filas sin error. Si falla, lanza (500).
    const ids = [...new Set(organizationIds)]
    const admins = await fetchAllRowsIn<{ id: string; nombre: string | null; email: string | null; organization_id: string }>(
      "users",
      "id, nombre, email, organization_id",
      "organization_id",
      ids,
      (q) => q.eq("rol", "ADMIN")
    )

    if (!admins || admins.length === 0) {
      return NextResponse.json(
        { error: "No se encontraron administradores para las organizaciones seleccionadas" },
        { status: 400 }
      )
    }

    // Obtener nombres de orgs para personalización
    const orgs = await fetchAllRowsIn<{ id: string; nombre: string; slug: string }>(
      "organizations",
      "id, nombre, slug",
      "id",
      ids
    )

    const orgMap = new Map(orgs.map(o => [o.id, o]))

    let sent = 0
    let failed = 0
    const campaignType = emailType || "CAMPAIGN_CUSTOM"

    // Si es un reintento, quiénes ya lo recibieron. Si no se puede leer, no se manda nada (500).
    const yaLesLlego = new Set<string>()
    if (envioId) {
      const haceUnDia = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
      const previos = await fetchAllRows<CorreoDeCampana & { user_id: string }>(
        "lifecycle_emails",
        "id, user_id, metadata",
        (q) => q.eq("email_type", campaignType).eq("status", "SENT").gte("sent_at", haceUnDia)
      )
      for (const p of previos) if (p.metadata?.envioId === envioId) yaLesLlego.add(p.user_id)
    }

    // Preparar todos los envíos
    const emailTasks = admins
      .filter((admin) => admin.email && !yaLesLlego.has(admin.id))
      .map((admin) => {
        const org = orgMap.get(admin.organization_id)
        const personalizedHtml = htmlContent
          .replace(/\{\{nombre\}\}/g, admin.nombre || "")
          .replace(/\{\{organizacion\}\}/g, org?.nombre || "")
          .replace(/\{\{slug\}\}/g, org?.slug || "")

        return { admin, personalizedHtml }
      })

    // Enviar en batches de 5 con Promise.allSettled
    const BATCH_SIZE = 5
    for (let i = 0; i < emailTasks.length; i += BATCH_SIZE) {
      const batch = emailTasks.slice(i, i + BATCH_SIZE)
      const results = await Promise.allSettled(
        batch.map(({ admin, personalizedHtml }) =>
          fetch(ENVIALOSIMPLE_API_URL, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              from: EMAIL_FROM,
              to: admin.email,
              subject,
              html: personalizedHtml,
            }),
          })
        )
      )

      const registros = []
      for (let j = 0; j < results.length; j++) {
        const result = results[j]
        const { admin } = batch[j]
        const status = result.status === "fulfilled" && result.value.ok ? "SENT" : "FAILED"
        if (status === "SENT") sent++
        else failed++

        registros.push({
          organization_id: admin.organization_id,
          user_id: admin.id,
          email_type: campaignType,
          status,
          sent_at: new Date().toISOString(),
          metadata: { subject, segmentId: segmentId || null, sentBy: superadminEmail, ...(envioId && { envioId }) },
        })
      }
      // Por tanda y no al final: si el envío se corta, queda anotado a quién ya le llegó.
      const { error: registroError } = await supabaseAdmin.from("lifecycle_emails").insert(registros)
      if (registroError) console.error("Campaña: no se pudo registrar una tanda enviada:", registroError)
    }

    // Audit log
    const auditLogger = createSuperadminAuditLogger(superadminEmail || null, request)
    auditLogger.emailCampaign(subject, sent, failed, segmentId).catch(() => {})

    return NextResponse.json({
      success: true,
      message: `Campaña enviada: ${sent} exitosos, ${failed} fallidos`,
      sent,
      failed,
      omitidos: yaLesLlego.size,
      total: admins.length,
    })
  } catch (error) {
    console.error("Error sending email campaign:", error)
    return NextResponse.json(
      { error: "Error al enviar campaña" },
      { status: 500 }
    )
  }
}
