import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { getReactivationEmailHtml } from "@/lib/emails/fin-de-prueba"
import { resolveTemplate } from "@/lib/emails/template-resolver"
import { requireCronAuth } from "@/lib/cron-auth"
import { fetchAllRows } from "@/lib/fetch-all-rows"

const ENVIALOSIMPLE_API_URL = "https://backend.envialosimple.email/api/v1/mail/send"
const EMAIL_FROM = process.env.EMAIL_FROM || "noreply@stapp.com.ar"
const ROOT_DOMAIN = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"

const ACTIVITY_LOOKBACK_DAYS = 14

async function sendEmail(to: string, subject: string, html: string): Promise<boolean> {
  const apiKey = process.env.ENVIALOSIMPLE_API_KEY
  if (!apiKey) return false
  try {
    const res = await fetch(ENVIALOSIMPLE_API_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: EMAIL_FROM, to, subject, html }),
    })
    return res.ok
  } catch {
    return false
  }
}

async function wasAlreadySent(orgId: string, emailType: string): Promise<boolean> {
  const { count } = await supabaseAdmin
    .from("lifecycle_emails")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("email_type", emailType)
    .eq("status", "SENT")
  return (count || 0) > 0
}

export const maxDuration = 60

export async function GET(request: Request) {
  const authError = requireCronAuth(request)
  if (authError) return authError

  try {
    const now = new Date()
    const results = { autoExtended: 0, lastChanceEmails: 0, alreadyHandled: 0, skippedDraft: 0 }

    // Buscar trials vencidos o por vencer en 3 días
    const threeDaysFromNow = new Date(now)
    threeDaysFromNow.setDate(threeDaysFromNow.getDate() + 3)

    const { data: subs } = await supabaseAdmin
      .from("subscriptions")
      .select(`
        id, organization_id, trial_end, status,
        organizations!inner (id, nombre, slug, activo)
      `)
      .eq("status", "TRIALING")
      .not("trial_end", "is", null)
      .lte("trial_end", threeDaysFromNow.toISOString())
      .eq("organizations.activo", true)
      .is("organizations.deleted_at", null)
      .neq("organizations.slug", "superadmin")

    if (!subs || subs.length === 0) {
      return NextResponse.json({ success: true, results })
    }

    const orgIds = subs.map(s => s.organization_id)

    // Admins en bulk
    const { data: allAdmins } = await supabaseAdmin
      .from("users")
      .select("id, nombre, email, organization_id")
      .in("organization_id", orgIds)
      .eq("rol", "ADMIN")

    const adminMap = new Map((allAdmins || []).map(a => [a.organization_id, a]))

    // Actividad reciente en bulk
    const lookbackDate = new Date(now)
    lookbackDate.setDate(lookbackDate.getDate() - ACTIVITY_LOOKBACK_DAYS)

    // Paginado: PostgREST trunca en 1000 filas sin error. Cualquier fallo lanza (500).
    const desde = lookbackDate.toISOString()
    const [ordenes, ventas, clientes] = await Promise.all([
      // ordenes_servicio no tiene created_at: la fecha de alta es fecha_ingreso.
      fetchAllRows<{ organization_id: string }>("ordenes_servicio", "organization_id", (q) =>
        q.in("organization_id", orgIds).eq("es_practica", false).gte("fecha_ingreso", desde)
      ),
      fetchAllRows<{ organization_id: string }>("ventas", "organization_id", (q) =>
        q.in("organization_id", orgIds).gte("created_at", desde)
      ),
      fetchAllRows<{ organization_id: string }>("clientes", "organization_id", (q) =>
        q.in("organization_id", orgIds).eq("es_practica", false).gte("created_at", desde)
      ),
    ])

    // Contar actividad por org
    const activityCounts: Record<string, number> = {}
    for (const row of [...ordenes, ...ventas, ...clientes]) {
      activityCounts[row.organization_id] = (activityCounts[row.organization_id] || 0) + 1
    }

    // Extensiones previas en bulk
    const { data: prevExtensions } = await supabaseAdmin
      .from("trial_extensions")
      .select("organization_id")
      .in("organization_id", orgIds)
      .like("motivo", "%auto-extension%")

    const extensionCounts: Record<string, number> = {}
    for (const ext of prevExtensions || []) {
      extensionCounts[ext.organization_id] = (extensionCounts[ext.organization_id] || 0) + 1
    }

    for (const sub of subs) {
      const org = sub.organizations as unknown as { id: string; nombre: string; slug: string; activo: boolean }
      const trialEnd = new Date(sub.trial_end!)
      const daysLeft = Math.ceil((trialEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))

      if (daysLeft > 3) continue

      // Verificar si ya se le envió email de reactivación
      const alreadyNotified = await wasAlreadySent(org.id, "TRIAL_REACTIVATION_INVITE")
      if (alreadyNotified) {
        results.alreadyHandled++
        continue
      }

      const admin = adminMap.get(org.id)
      if (!admin?.email) continue

      const appUrl = `https://${org.slug}.${ROOT_DOMAIN}`
      const reactivarUrl = `${appUrl}/reactivar`

      if (daysLeft <= 0) {
        // Trial vencido: enviar email invitando a reactivar (NO extender automáticamente)
        // Los 7 días se activan solo cuando el usuario hace clic en /reactivar
        // Kill switch via resolver: TRIAL_REACTIVATION_INVITE seedeado PUBLISHED con cuerpo vacío,
        // fallback = builder hardcoded existente.
        const data = {
          nombre: admin.nombre,
          organizacion: org.nombre,
          slug: org.slug,
          reactivarUrl,
        }
        const resolved = await resolveTemplate("TRIAL_REACTIVATION_INVITE", data, () => ({
          subject: "Tenés 7 días más para probar STApp Profesional",
          html: getReactivationEmailHtml(admin.nombre, org.nombre, reactivarUrl),
        }))

        if (!resolved) {
          await supabaseAdmin.from("lifecycle_emails").insert({
            organization_id: org.id, user_id: admin.id,
            email_type: "TRIAL_REACTIVATION_INVITE",
            status: "SKIPPED_DRAFT",
          })
          results.skippedDraft++
          continue
        }

        const sent = await sendEmail(admin.email, resolved.subject, resolved.html)
        await supabaseAdmin.from("lifecycle_emails").insert({
          organization_id: org.id, user_id: admin.id,
          email_type: "TRIAL_REACTIVATION_INVITE",
          status: sent ? "SENT" : "FAILED",
        })
        if (sent) results.lastChanceEmails++
      }
    }

    return NextResponse.json({ success: true, results, timestamp: new Date().toISOString() })
  } catch (error) {
    console.error("Error en cron trial-management:", error)
    return NextResponse.json({ error: "Error procesando trials" }, { status: 500 })
  }
}
