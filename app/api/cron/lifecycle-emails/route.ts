import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { getLifecycleEmail, type LifecycleEmailType } from "@/lib/emails/lifecycle-templates"
import { buildTrialDay25Email, buildTrialDay28Email } from "@/lib/emails/fin-de-prueba"
import { resolveTemplate } from "@/lib/emails/template-resolver"
import { requireCronAuth } from "@/lib/cron-auth"
import { fetchAllRows } from "@/lib/fetch-all-rows"
import { cuando, DIAS_AVISO_PAGO_UNICO, margenHasta } from "@/lib/subscriptions/pago-unico"

const ENVIALOSIMPLE_API_URL = "https://backend.envialosimple.email/api/v1/mail/send"
const EMAIL_FROM = process.env.EMAIL_FROM || "noreply@stapp.com.ar"
const ROOT_DOMAIN = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"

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

/** `desde` es para los correos que se repiten: solo cuenta los mandados desde esa fecha. */
async function wasAlreadySent(orgId: string, emailType: string, desde?: string): Promise<boolean> {
  const enviados = supabaseAdmin
    .from("lifecycle_emails")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("email_type", emailType)
    .eq("status", "SENT")
  const { count } = await (desde ? enviados.gte("sent_at", desde) : enviados)
  return (count || 0) > 0
}

async function logEmail(
  orgId: string,
  emailType: string,
  status: "SENT" | "FAILED" | "SKIPPED_DRAFT",
  userId?: string
) {
  await supabaseAdmin.from("lifecycle_emails").insert({
    organization_id: orgId,
    user_id: userId || null,
    email_type: emailType,
    status,
  })
}

export const maxDuration = 60

// El cron corre una vez por dia: 7 dias de margen cubren una semana de runs
// caidos sin mandar felicitaciones por umbrales cruzados hace meses.
const MILESTONE_RECENT_DAYS = 7

export async function GET(request: Request) {
  const authError = requireCronAuth(request)
  if (authError) return authError

  try {
    const now = new Date()
    const results = {
      welcome: 0, tipDay3: 0, tipDay7: 0, tipDay14: 0,
      trialExpiring5: 0, trialExpiring1: 0, trialExpired: 0,
      winBack7: 0, winBack30: 0, milestones: 0,
      trialDay25Sent: 0, trialDay28Sent: 0,
      pagoUnico5: 0, pagoUnico1: 0,
      skippedDraft: 0,
    }

    // Traer todas las orgs activas con sus admins en bulk
    const { data: allOrgs } = await supabaseAdmin
      .from("organizations")
      .select("id, nombre, slug, created_at, zona_horaria, notificaciones_whatsapp, notificaciones_email")
      .eq("activo", true)
      .is("deleted_at", null)

    if (!allOrgs || allOrgs.length === 0) {
      return NextResponse.json({ success: true, results })
    }

    const orgIds = allOrgs.map(o => o.id)

    // Admins en bulk
    const { data: allAdmins } = await supabaseAdmin
      .from("users")
      .select("id, nombre, email, organization_id")
      .in("organization_id", orgIds)
      .eq("rol", "ADMIN")

    const adminMap = new Map((allAdmins || []).map(a => [a.organization_id, a]))

    // Historial de ordenes en bulk (win-back + milestones). ordenes_servicio NO
    // tiene created_at: la fecha de alta es fecha_ingreso. Se lee ANTES de mandar
    // cualquier mail: si la consulta falla lanza (500) en vez de tratar a todas las
    // orgs como "sin actividad". fetchAllRows pagina (PostgREST corta en 1000 filas).
    const ordenes = await fetchAllRows<{ organization_id: string; fecha_ingreso: string }>(
      "ordenes_servicio",
      "id, organization_id, fecha_ingreso",
      (q) => q.in("organization_id", orgIds).eq("es_practica", false).not("fecha_ingreso", "is", null),
      [{ column: "fecha_ingreso", ascending: false }]
    )
    const ordenFechasByOrg = new Map<string, string[]>() // fecha_ingreso desc por org
    for (const row of ordenes) {
      const list = ordenFechasByOrg.get(row.organization_id)
      if (list) list.push(row.fecha_ingreso)
      else ordenFechasByOrg.set(row.organization_id, [row.fecha_ingreso])
    }

    // Helper para enviar un lifecycle email — pasa por el kill switch del resolver.
    async function trySend(org: { id: string; nombre: string; slug: string }, emailType: LifecycleEmailType, extra?: { diasRestantes?: number; milestone?: { tipo: string; valor: number } }) {
      const loggedType = emailType === "MILESTONE" ? `MILESTONE_ORDENES_${extra?.milestone?.valor}` : emailType
      const alreadySent = await wasAlreadySent(org.id, loggedType)
      if (alreadySent) return false

      const admin = adminMap.get(org.id)
      if (!admin?.email) return false

      const data = {
        nombre: admin.nombre,
        organizacion: org.nombre,
        slug: org.slug,
        ...extra,
      }

      // Kill switch: DB-PUBLISHED con cuerpo → DB; PUBLISHED sin cuerpo → fallback hardcoded; DRAFT/missing → null
      const resolved = await resolveTemplate(emailType, data, () => getLifecycleEmail(emailType, data))
      if (!resolved) {
        await logEmail(org.id, loggedType, "SKIPPED_DRAFT", admin.id)
        results.skippedDraft++
        return false
      }

      const sent = await sendEmail(admin.email, resolved.subject, resolved.html)
      await logEmail(org.id, loggedType, sent ? "SENT" : "FAILED", admin.id)
      return sent
    }

    // ============================================
    // 0. VENCE UN PAGO ÚNICO (5 días y 1 día antes)
    // ----------------------------------------------
    // Nadie le cobra solo: si no se entera, a los días de margen pasa a Free.
    // Va primero porque es el correo que más importa si la corrida se corta.
    // Se repite en cada vencimiento, así que el "ya enviado" mira solo los del
    // período que está por terminar.
    // ============================================
    const unDia = 24 * 60 * 60 * 1000
    const { data: porVencer, error: porVencerError } = await supabaseAdmin
      .from("subscriptions")
      .select("organization_id, current_period_end")
      .eq("status", "ACTIVE")
      .eq("payment_provider", "MERCADOPAGO")
      .is("mercadopago_preapproval_id", null)
      .eq("cancel_at_period_end", false)
      .gt("current_period_end", now.toISOString())
      .lte("current_period_end", new Date(now.getTime() + DIAS_AVISO_PAGO_UNICO * unDia).toISOString())
    if (porVencerError) console.error("[lifecycle-emails] No se pudieron leer los pagos por vencer:", porVencerError)

    for (const sub of (porVencer || []) as { organization_id: string; current_period_end: string }[]) {
      const org = allOrgs.find((o) => o.id === sub.organization_id)
      if (!org || org.slug === "superadmin") continue

      const vence = new Date(sub.current_period_end)
      const ultimoDia = vence.getTime() - now.getTime() <= unDia
      const tipo: LifecycleEmailType = ultimoDia ? "PAGO_UNICO_VENCE_1" : "PAGO_UNICO_VENCE_5"
      const inicioDeAvisos = new Date(vence.getTime() - (DIAS_AVISO_PAGO_UNICO + 1) * unDia).toISOString()
      if (await wasAlreadySent(org.id, tipo, inicioDeAvisos)) continue

      let salio = false
      for (const admin of (allAdmins || []).filter((a) => a.organization_id === org.id && a.email)) {
        const data = {
          nombre: admin.nombre,
          organizacion: org.nombre,
          slug: org.slug,
          vence: cuando(vence.toISOString(), now, org.zona_horaria || undefined),
          margenHasta: cuando(margenHasta(vence.toISOString()), now, org.zona_horaria || undefined),
        }
        const resolved = await resolveTemplate(tipo, data, () => getLifecycleEmail(tipo, data))
        if (!resolved) {
          await logEmail(org.id, tipo, "SKIPPED_DRAFT", admin.id)
          results.skippedDraft++
          continue
        }
        const sent = await sendEmail(admin.email, resolved.subject, resolved.html)
        await logEmail(org.id, tipo, sent ? "SENT" : "FAILED", admin.id)
        salio = salio || sent
      }
      if (salio) results[ultimoDia ? "pagoUnico1" : "pagoUnico5"]++
    }

    // ============================================
    // 1-3. WELCOME, TIP_DAY_3, TIP_DAY_7
    // ============================================
    for (const org of allOrgs) {
      const orgAge = Math.floor((now.getTime() - new Date(org.created_at).getTime()) / (1000 * 60 * 60 * 24))

      if (orgAge === 1) {
        if (await trySend(org, "WELCOME")) results.welcome++
      } else if (orgAge === 3) {
        if (await trySend(org, "TIP_DAY_3")) results.tipDay3++
      } else if (orgAge === 7) {
        if (await trySend(org, "TIP_DAY_7")) results.tipDay7++
      } else if (orgAge === 14) {
        if (await trySend(org, "TIP_DAY_14")) results.tipDay14++
      }
    }

    // ============================================
    // 4. TRIAL EXPIRING (5 días, 1 día, expirado)
    // ============================================
    const { data: trialingSubs } = await supabaseAdmin
      .from("subscriptions")
      .select("organization_id, trial_end")
      .eq("status", "TRIALING")
      .not("trial_end", "is", null)
      .in("organization_id", orgIds)

    for (const sub of trialingSubs || []) {
      if (!sub.trial_end) continue
      const daysLeft = Math.ceil((new Date(sub.trial_end).getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
      const org = allOrgs.find(o => o.id === sub.organization_id)
      if (!org) continue

      if (daysLeft === 5) {
        if (await trySend(org, "TRIAL_EXPIRING_5", { diasRestantes: 5 })) results.trialExpiring5++
      } else if (daysLeft === 1) {
        if (await trySend(org, "TRIAL_EXPIRING_1", { diasRestantes: 1 })) results.trialExpiring1++
      } else if (daysLeft <= 0) {
        if (await trySend(org, "TRIAL_EXPIRED", { diasRestantes: 0 })) results.trialExpired++
      }
    }

    // ============================================
    // 4b. TRIAL COUNTDOWN — Day 25 (5 días restantes) y Day 28 (2 días restantes)
    // ----------------------------------------------
    // Refuerzo adicional sobre los TRIAL_EXPIRING_5/1 ya existentes; estos son
    // tipos de email distintos, con copy más urgente y CTA directo a /billing.
    // Idempotente vía lifecycle_emails (un envío por org y tipo).
    // ============================================
    const sendTrialCountdown = async (
      org: { id: string; nombre: string; slug: string },
      emailType: "TRIAL_DAY_25_REMINDER" | "TRIAL_DAY_28_URGENCY",
    ): Promise<boolean> => {
      const already = await wasAlreadySent(org.id, emailType)
      if (already) return false

      const admin = adminMap.get(org.id)
      if (!admin?.email) return false

      const billingUrl = `https://${org.slug}.${ROOT_DOMAIN}/configuracion/billing`
      const data = {
        nombre: admin.nombre,
        organizacion: org.nombre,
        slug: org.slug,
        billingUrl,
      }

      // Kill switch via resolver. Fallback = builders hardcoded existentes.
      const resolved = await resolveTemplate(emailType, data, () =>
        emailType === "TRIAL_DAY_25_REMINDER"
          ? buildTrialDay25Email(admin.nombre, org.nombre, billingUrl)
          : buildTrialDay28Email(admin.nombre, org.nombre, billingUrl)
      )
      if (!resolved) {
        await logEmail(org.id, emailType, "SKIPPED_DRAFT", admin.id)
        results.skippedDraft++
        return false
      }

      const sent = await sendEmail(admin.email, resolved.subject, resolved.html)
      await logEmail(org.id, emailType, sent ? "SENT" : "FAILED", admin.id)
      return sent
    }

    for (const sub of trialingSubs || []) {
      if (!sub.trial_end) continue
      const trialEndMs = new Date(sub.trial_end).getTime()
      const msLeft = trialEndMs - now.getTime()
      if (msLeft <= 0) continue

      const org = allOrgs.find(o => o.id === sub.organization_id)
      if (!org) continue
      if (org.slug === "superadmin") continue

      const oneDay = 24 * 60 * 60 * 1000

      // Día 28 urgency: queda entre 1 y 2 días
      if (msLeft > oneDay && msLeft <= 2 * oneDay) {
        const sent = await sendTrialCountdown(org, "TRIAL_DAY_28_URGENCY")
        if (sent) results.trialDay28Sent++
        continue
      }

      // Día 25 reminder: queda entre 4 y 5 días
      if (msLeft > 4 * oneDay && msLeft <= 5 * oneDay) {
        const sent = await sendTrialCountdown(org, "TRIAL_DAY_25_REMINDER")
        if (sent) results.trialDay25Sent++
      }
    }

    // ============================================
    // 5. WIN-BACK (bulk, sin N+1)
    // ============================================
    for (const org of allOrgs) {
      const ultimaOrden = ordenFechasByOrg.get(org.id)?.[0]
      if (!ultimaOrden) continue
      const lastActivity = new Date(ultimaOrden)

      const daysSince = Math.floor((now.getTime() - lastActivity.getTime()) / (1000 * 60 * 60 * 24))

      if (daysSince >= 6 && daysSince <= 8) {
        if (await trySend(org, "WIN_BACK_7")) results.winBack7++
      } else if (daysSince >= 28 && daysSince <= 32) {
        if (await trySend(org, "WIN_BACK_30")) results.winBack30++
      }
    }

    // ============================================
    // 6. MILESTONES (bulk, sin N+1)
    // ============================================
    const milestoneThresholds = [50, 100, 250, 500, 1000]
    for (const org of allOrgs) {
      const fechas = ordenFechasByOrg.get(org.id) || [] // desc: la mas nueva primero
      const total = fechas.length
      for (const threshold of milestoneThresholds) {
        if (total >= threshold && total < threshold + 5) {
          // Solo se festeja un umbral recien cruzado: la orden numero `threshold`
          // (la t-esima mas vieja) tiene que ser de los ultimos MILESTONE_RECENT_DAYS.
          const cruzadoEl = new Date(fechas[total - threshold])
          const diasDesdeCruce = (now.getTime() - cruzadoEl.getTime()) / (1000 * 60 * 60 * 24)
          if (diasDesdeCruce <= MILESTONE_RECENT_DAYS) {
            if (await trySend(org, "MILESTONE", { milestone: { tipo: "ordenes", valor: threshold } })) {
              results.milestones++
            }
          }
          break
        }
      }
    }

    return NextResponse.json({ success: true, results, timestamp: new Date().toISOString() })
  } catch (error) {
    console.error("Error en cron lifecycle-emails:", error)
    return NextResponse.json({ error: "Error procesando lifecycle emails" }, { status: 500 })
  }
}
