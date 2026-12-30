import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { requireCronAuth } from "@/lib/cron-auth"
import { camposDeBajaAFree, pasarAFreePagoUnico } from "@/lib/subscriptions/baja-a-free"
import { esAdhesionSinCobro, esPagoUnico, inicioAdhesion, venceLaGracia } from "@/lib/subscriptions/sweep-rules"

// Cron diario: barre subscriptions ACTIVE con current_period_end vencido.
//   - Cancelada por el taller → plan Free
//   - MANUAL  → downgrade plan a Free (admin no renovó → asumimos churn)
//   - Pago único de MERCADOPAGO → 3 días de margen y plan Free (no renovó)
//   - Débito automático/REBILL/CREEM → status PAST_DUE (esperamos resolución webhook)
//
// Cada UPDATE repite como guarda lo que se leyó (status y fecha vencida): entre
// el SELECT y el UPDATE puede entrar el webhook de un pago, y sin la guarda el
// barrido bloqueaba o bajaba a Free a quien acababa de renovar.
//
// Sin este sweep, las subs MANUAL quedan "Activa" perpetua porque ningún
// webhook las mueve. El read-time guard en hasValidAccess() ya hace lo
// mismo cuando la org entra, pero orgs inactivas nunca se actualizan.

export const maxDuration = 60

type Sub = {
  id: string
  organization_id: string
  plan_id: string
  payment_provider: string | null
  current_period_end: string | null
  mercadopago_preapproval_id: string | null
  cancel_at_period_end: boolean | null
  organizations: { slug: string } | { slug: string }[] | null
}

type TrialingSub = {
  id: string
  organization_id: string
  plan_id: string
  trial_end: string | null
  payment_provider: string | null
  current_period_end: string | null
  organizations: { slug: string } | { slug: string }[] | null
}

export async function GET(request: Request) {
  const authError = requireCronAuth(request)
  if (authError) return authError

  try {
    const nowIso = new Date().toISOString()
    const results = {
      downgradedManual: 0,
      downgradedPagoUnico: 0,
      markedPastDue: 0,
      canceledAtPeriodEnd: 0,
      skipped: 0,
      failed: 0,
      downgradedTrialLimbo: 0,
    }

    const { data: freePlan, error: planErr } = await supabaseAdmin
      .from("plans")
      .select("id")
      .eq("slug", "free")
      .eq("activo", true)
      .maybeSingle()

    if (planErr || !freePlan) {
      return NextResponse.json(
        { error: "Plan Free no encontrado", planErr },
        { status: 500 }
      )
    }

    const { data: expired, error: selErr } = await supabaseAdmin
      .from("subscriptions")
      .select(`
        id, organization_id, plan_id, payment_provider, current_period_end,
        mercadopago_preapproval_id, cancel_at_period_end,
        organizations!inner ( slug ),
        plans!inner ( tipo )
      `)
      .eq("status", "ACTIVE")
      .eq("plans.tipo", "PREMIUM")
      .not("current_period_end", "is", null)
      .lte("current_period_end", nowIso)
      .neq("organizations.slug", "superadmin")

    if (selErr) {
      console.error("[subscription-sweep] select error:", selErr)
      return NextResponse.json({ error: "Error consultando subs" }, { status: 500 })
    }

    const list = (expired || []) as Sub[]

    for (const sub of list) {
      const slug = Array.isArray(sub.organizations)
        ? sub.organizations[0]?.slug
        : sub.organizations?.slug

      // Cancelada por el taller: el periodo pago termino y no hay cobro que
      // esperar. Pasa al plan Free, no a PAST_DUE ("el pago fallo").
      if (sub.cancel_at_period_end) {
        const { error: upErr } = await supabaseAdmin
          .from("subscriptions")
          .update(camposDeBajaAFree(freePlan.id, nowIso))
          .eq("id", sub.id)
          .eq("status", "ACTIVE")
          .eq("cancel_at_period_end", true)
          .lte("current_period_end", nowIso)

        if (upErr) {
          console.error(`[subscription-sweep] FAIL cancel ${slug}:`, upErr.message)
          results.failed++
          continue
        }

        await supabaseAdmin.from("subscription_history").insert({
          subscription_id: sub.id,
          organization_id: sub.organization_id,
          action: "CANCELED",
          previous_status: "ACTIVE",
          new_status: "ACTIVE",
          details: {
            reason: "cron_sweep_cancel_at_period_end",
            payment_provider: sub.payment_provider,
            previous_plan_id: sub.plan_id,
            new_plan_id: freePlan.id,
            expired_at: sub.current_period_end,
          },
          performed_by: "system:cron",
        })

        results.canceledAtPeriodEnd++
        continue
      }

      if (sub.payment_provider === "MANUAL") {
        const { error: upErr } = await supabaseAdmin
          .from("subscriptions")
          .update({
            plan_id: freePlan.id,
            payment_provider: null,
            current_period_end: null,
            billing_period: null,
            updated_at: nowIso,
          })
          .eq("id", sub.id)
          .eq("status", "ACTIVE")
          .eq("payment_provider", "MANUAL")
          .lte("current_period_end", nowIso)

        if (upErr) {
          console.error(`[subscription-sweep] FAIL downgrade ${slug}:`, upErr.message)
          results.failed++
          continue
        }

        await supabaseAdmin.from("subscription_history").insert({
          subscription_id: sub.id,
          organization_id: sub.organization_id,
          action: "DOWNGRADED",
          previous_status: "ACTIVE",
          new_status: "ACTIVE",
          details: {
            reason: "cron_sweep_expired_manual",
            previous_plan_id: sub.plan_id,
            new_plan_id: freePlan.id,
            expired_at: sub.current_period_end,
          },
          performed_by: "system:cron",
        })

        results.downgradedManual++
      } else if (
        sub.payment_provider === "MERCADOPAGO" ||
        sub.payment_provider === "REBILL" ||
        // Creem quedaba afuera: una suscripción vencida de Creem seguía ACTIVE
        // hasta que alguien de ese taller entrara al panel.
        sub.payment_provider === "CREEM"
      ) {
        if (
          !venceLaGracia({
            tienePreapproval: !!sub.mercadopago_preapproval_id,
            currentPeriodEnd: sub.current_period_end,
            ahora: new Date(nowIso),
            proveedor: sub.payment_provider,
          })
        ) {
          results.skipped++
          continue
        }

        if (esPagoUnico({ paymentProvider: sub.payment_provider, tienePreapproval: !!sub.mercadopago_preapproval_id })) {
          try {
            const paso = await pasarAFreePagoUnico(
              {
                id: sub.id,
                organizationId: sub.organization_id,
                planId: sub.plan_id,
                currentPeriodEnd: sub.current_period_end,
              },
              { ahora: new Date(nowIso), origen: "cron", planFreeId: freePlan.id }
            )
            if (paso) results.downgradedPagoUnico++
            else results.skipped++
          } catch (err) {
            console.error(`[subscription-sweep] FAIL pago único ${slug}:`, err)
            results.failed++
          }
          continue
        }

        const { error: upErr } = await supabaseAdmin
          .from("subscriptions")
          .update({ status: "PAST_DUE", updated_at: nowIso })
          .eq("id", sub.id)
          .eq("status", "ACTIVE")
          .lte("current_period_end", nowIso)

        if (upErr) {
          console.error(`[subscription-sweep] FAIL past_due ${slug}:`, upErr.message)
          results.failed++
          continue
        }

        await supabaseAdmin.from("subscription_history").insert({
          subscription_id: sub.id,
          organization_id: sub.organization_id,
          action: "MARKED_PAST_DUE",
          previous_status: "ACTIVE",
          new_status: "PAST_DUE",
          details: {
            reason: "cron_sweep_expired_external",
            payment_provider: sub.payment_provider,
            expired_at: sub.current_period_end,
          },
          performed_by: "system:cron",
        })

        results.markedPastDue++
      } else {
        results.skipped++
      }
    }

    // Segunda pasada: adhesiones al debito automatico cuyo primer cobro nunca
    // llego. La consulta de arriba no las ve porque filtra current_period_end
    // IS NOT NULL, y estas lo tienen en NULL desde que se autorizaron.
    const { data: adhesiones } = await supabaseAdmin
      .from("subscriptions")
      .select(`
        id, organization_id, created_at, current_period_end,
        mercadopago_preapproval_id, mercadopago_preapproval_at,
        organizations!inner ( slug ),
        plans!inner ( tipo )
      `)
      .eq("status", "ACTIVE")
      .eq("plans.tipo", "PREMIUM")
      .is("current_period_end", null)
      .not("mercadopago_preapproval_id", "is", null)
      .neq("organizations.slug", "superadmin")

    for (const ad of (adhesiones || []) as any[]) {
      // Solo cuentan los pagos de ESTA adhesión: un pago de hace un año (otro
      // plan, otra adhesión, un pago manual) no prueba que esta haya cobrado,
      // y contarlo dejaba el plan pago gratis para siempre.
      const desde = inicioAdhesion(ad)
      const { count, error: countError } = await supabaseAdmin
        .from("subscription_payments")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", ad.organization_id)
        .eq("status", "SUCCEEDED")
        .gte("paid_at", desde)

      // Si esta consulta falla no sabemos cuantos pagos tiene la org: un
      // error de infraestructura no puede leerse como "cero pagos exitosos",
      // porque eso terminaria bloqueando a un taller que si esta pagando.
      // Ante la duda, no se toca la organizacion y se reintenta la proxima
      // corrida del cron.
      if (countError) {
        console.error(
          `[subscription-sweep] FAIL conteo de pagos org ${ad.organization_id}:`,
          countError.message
        )
        results.failed++
        continue
      }

      const marcar = esAdhesionSinCobro({
        tienePreapproval: true,
        currentPeriodEnd: ad.current_period_end,
        adhesionDesde: desde,
        pagosExitosos: count ?? 0,
        ahora: new Date(nowIso),
      })

      if (!marcar) continue

      const { error: adErr } = await supabaseAdmin
        .from("subscriptions")
        .update({ status: "PAST_DUE", updated_at: nowIso })
        .eq("id", ad.id)
        .eq("status", "ACTIVE")
        .is("current_period_end", null)

      if (adErr) {
        console.error(
          `[subscription-sweep] FAIL adhesion sin cobro org ${ad.organization_id}:`,
          adErr.message
        )
        results.failed++
        continue
      }

      await supabaseAdmin.from("subscription_history").insert({
        subscription_id: ad.id,
        organization_id: ad.organization_id,
        action: "MARKED_PAST_DUE",
        previous_status: "ACTIVE",
        new_status: "PAST_DUE",
        details: { reason: "adhesion_sin_primer_cobro" },
        performed_by: "system:cron",
      })

      results.markedPastDue++
    }

    // ============================================
    // 2da pasada: TRIALING limbo
    // ----------------------------------------------
    // Trials cuyo trial_end venció hace más de 7 días (grace window)
    // y siguen en TRIALING porque el usuario nunca hizo clic en /reactivar.
    // El cron trial-management ya les envió el email de reactivación; pasados
    // 7 días sin acción, los bajamos al plan Free para liberar el feature gate.
    // ============================================
    const graceCutoffIso = new Date(
      Date.now() - 7 * 24 * 60 * 60 * 1000
    ).toISOString()

    const { data: trialingLimbo, error: limboErr } = await supabaseAdmin
      .from("subscriptions")
      .select(`
        id, organization_id, plan_id, trial_end, payment_provider, current_period_end,
        organizations!inner ( slug )
      `)
      .eq("status", "TRIALING")
      .not("trial_end", "is", null)
      .lt("trial_end", graceCutoffIso)
      .neq("organizations.slug", "superadmin")

    if (limboErr) {
      console.error("[subscription-sweep] limbo select error:", limboErr)
    } else {
      const limboList = (trialingLimbo || []) as TrialingSub[]

      for (const sub of limboList) {
        const slug = Array.isArray(sub.organizations)
          ? sub.organizations[0]?.slug
          : sub.organizations?.slug

        const { error: upErr } = await supabaseAdmin
          .from("subscriptions")
          .update({
            plan_id: freePlan.id,
            status: "ACTIVE",
            trial_end: null,
            payment_provider: null,
            current_period_end: null,
            billing_period: null,
            updated_at: nowIso,
          })
          .eq("id", sub.id)
          .eq("status", "TRIALING")
          .lt("trial_end", graceCutoffIso)

        if (upErr) {
          console.error(
            `[subscription-sweep] FAIL downgrade trial limbo ${slug}:`,
            upErr.message
          )
          results.failed++
          continue
        }

        await supabaseAdmin.from("subscription_history").insert({
          subscription_id: sub.id,
          organization_id: sub.organization_id,
          action: "DOWNGRADED",
          previous_status: "TRIALING",
          new_status: "ACTIVE",
          details: {
            reason: "cron_sweep_trial_limbo",
            previous_plan_id: sub.plan_id,
            new_plan_id: freePlan.id,
            trial_end: sub.trial_end,
            grace_days: 7,
          },
          performed_by: "system:cron",
        })

        results.downgradedTrialLimbo++
      }
    }

    return NextResponse.json({
      success: true,
      results,
      total: list.length,
      timestamp: nowIso,
    })
  } catch (error) {
    console.error("[subscription-sweep] error:", error)
    return NextResponse.json({ error: "Error en sweep" }, { status: 500 })
  }
}
