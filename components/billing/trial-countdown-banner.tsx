"use client"

/**
 * Aviso de suscripción para cuando no hay prueba en curso:
 *
 *  - Prueba vencida: fijo, lleva a /reactivar.
 *  - Plan Free:      suave, se cierra para siempre.
 *
 * Durante la prueba avisa TrialBanner; el layout monta uno o el otro.
 */

import { useEffect, useState } from "react"
import Link from "next/link"
import { AlertTriangle, Sparkles, X, Zap } from "lucide-react"

interface SubResponse {
  subscription: {
    id?: string
    planSlug?: string
    planTipo?: "FREE" | "PREMIUM"
    status?: string
    paymentProvider?: string | null
  } | null
  trialInfo?: {
    isInTrial: boolean
    isTrialExpired: boolean
    trialEnd: string | null
    daysRemaining: number
    isPaid: boolean
  }
}

type BannerKind = "trial-expired" | "free-nudge" | null

export function TrialCountdownBanner() {
  const [loaded, setLoaded] = useState(false)
  const [orgId, setOrgId] = useState<string | null>(null)
  const [kind, setKind] = useState<BannerKind>(null)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    let cancelled = false

    fetch("/api/subscriptions", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: SubResponse | null) => {
        if (cancelled || !data) {
          setLoaded(true)
          return
        }

        const sub = data.subscription
        const trial = data.trialInfo
        const subId = sub?.id || null
        setOrgId(subId)

        // Paid: NO banner.
        const isPaid =
          trial?.isPaid ||
          (sub?.status === "ACTIVE" &&
            sub?.paymentProvider != null &&
            sub?.paymentProvider !== "MANUAL")
        if (isPaid) {
          setKind(null)
          setLoaded(true)
          return
        }

        // Trial expirado (incluye case daysRemaining===0 con isTrialExpired)
        if (trial?.isTrialExpired) {
          setKind("trial-expired")
          setLoaded(true)
          return
        }

        // Prueba en curso: avisa TrialBanner.
        if (trial?.isInTrial) {
          setKind(null)
          setLoaded(true)
          return
        }

        // Free (no en trial, sub ACTIVE manual o sin payment_provider)
        if (sub?.planSlug === "free" || sub?.planTipo === "FREE") {
          setKind("free-nudge")
          setLoaded(true)
          return
        }

        setKind(null)
        setLoaded(true)
      })
      .catch(() => {
        if (!cancelled) setLoaded(true)
      })

    return () => {
      cancelled = true
    }
  }, [])

  // Resolver dismiss persistente al cambiar kind/orgId
  useEffect(() => {
    if (!loaded || !kind) return

    try {
      if (kind === "free-nudge" && orgId) {
        const key = `free_banner_dismissed_${orgId}`
        if (localStorage.getItem(key) === "1") {
          setDismissed(true)
          return
        }
      }

      setDismissed(false)
    } catch {
      setDismissed(false)
    }
  }, [loaded, kind, orgId])

  if (!loaded || !kind || dismissed) return null

  // Trial expirado: no se puede dismiss
  if (kind === "trial-expired") {
    return (
      <div
        className="w-full pl-4 pr-3 lg:pr-[34rem] py-1.5 border-b flex items-center gap-2 sm:gap-3 text-xs bg-red-50/70 dark:bg-red-950/20 border-red-200/70 dark:border-red-900/40 text-red-900 dark:text-red-200"
        role="alert"
      >
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        <div className="flex-1 min-w-0 sm:truncate">
          <span className="font-medium">Tu prueba venció — </span>
          <span>reactivá para seguir usando STApp sin restricciones.</span>
        </div>
        <Link
          href="/reactivar"
          className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-md font-semibold text-xs shrink-0 bg-red-600 hover:bg-red-700 text-white transition-colors"
        >
          <Sparkles className="h-3 w-3" />
          <span>Reactivar</span>
        </Link>
      </div>
    )
  }

  // Free nudge: dismiss permanente
  return (
    <div
      className="w-full pl-4 pr-3 lg:pr-[34rem] py-1.5 border-b flex items-center gap-2 sm:gap-3 text-xs bg-blue-50/70 dark:bg-blue-950/20 border-blue-200/70 dark:border-blue-900/40 text-blue-900 dark:text-blue-200"
      role="status"
    >
      <Zap className="h-3.5 w-3.5 shrink-0" />
      <div className="flex-1 min-w-0 sm:truncate">
        <span className="font-medium">Estás en plan Free — </span>
        <span>actualizá a Profesional para desbloquear todas las funciones.</span>
      </div>
      <Link
        href="/configuracion/billing"
        className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-md font-semibold text-xs shrink-0 bg-blue-600 hover:bg-blue-700 text-white transition-colors"
      >
        <Sparkles className="h-3 w-3" />
        <span>Ver Profesional</span>
      </Link>
      <button
        onClick={() => {
          if (orgId) {
            try {
              localStorage.setItem(`free_banner_dismissed_${orgId}`, "1")
            } catch {}
          }
          setDismissed(true)
        }}
        className="opacity-60 hover:opacity-100 shrink-0 p-0.5"
        aria-label="Cerrar aviso"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}
