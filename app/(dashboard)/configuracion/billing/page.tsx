"use client"

import { useState, useEffect, Suspense } from "react"
import { useSearchParams } from "next/navigation"
import { CurrentPlan } from "@/components/billing/current-plan"
import { UsageStats } from "@/components/billing/usage-stats"
import { PaymentHistory } from "@/components/billing/payment-history"
import { UpgradeModal } from "@/components/billing/upgrade-modal"
import { Button } from "@/components/ui/button"
import { PageShell } from "@/components/ui/page-shell"
import { CheckCircle, XCircle } from "lucide-react"
import { useModal } from "@/contexts/modal-context"
import type { SubscriptionInfo, UsageInfo } from "@/lib/subscriptions"
import { getMpRejectionInfo, type MpRejectionInfo } from "@/lib/mp-status-detail"
import { STAppSpinner } from "@/components/shared/stapp-spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"
import { avisoPagoUnico, volvioDePagar } from "@/lib/subscriptions/pago-unico"

interface Plan {
  id: string
  nombre: string
  tipo: string
  precio_mensual: number
  precio_anual: number
}

interface Payment {
  id: string
  amount: number
  currency: string
  status: string
  payment_provider: string
  invoice_url?: string
  receipt_url?: string
  paid_at: string
}

function BillingContent() {
  const searchParams = useSearchParams()
  const { confirm, showError } = useModal()
  const [loading, setLoading] = useState(true)
  const [subscription, setSubscription] = useState<SubscriptionInfo | null>(null)
  const [usage, setUsage] = useState<UsageInfo | null>(null)
  const [plans, setPlans] = useState<Plan[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [errorCarga, setErrorCarga] = useState<unknown>(null)
  const [errorPagos, setErrorPagos] = useState<unknown>(null)
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false)
  // Con qué intención se abre el modal. Contratar el plan arranca en pago único
  // (el default deliberado) y deja que el modal resuelva el plan; activar el
  // débito automático arranca ya en ese modo y sobre el plan que la org tiene.
  const [modalIntent, setModalIntent] = useState<{
    modo: "unico" | "automatico"
    planSlug?: string
    renovando?: boolean
  }>({ modo: "unico" })
  const [cancelLoading, setCancelLoading] = useState(false)
  const [rejectionInfo, setRejectionInfo] = useState<MpRejectionInfo | null>(null)

  const success = searchParams.get("success") === "true"
  const canceled = searchParams.get("canceled") === "true"
  const mpSuccess = searchParams.get("mp_success") === "true"
  const mpFailure = searchParams.get("mp_failure") === "true"
  const lsSuccess = searchParams.get("ls_success") === "true"
  const creemSuccess = searchParams.get("creem_success") === "true"
  // MP agrega payment_id al back_url, pero NO el status_detail. Lo buscamos
  // para mostrar el motivo real del rechazo y qué puede hacer el usuario.
  const mpPaymentId = searchParams.get("payment_id")

  useEffect(() => {
    loadData()
  }, [])

  useEffect(() => {
    if (!mpFailure || !mpPaymentId) return
    let cancelled = false
    fetch(`/api/mercadopago/payment-status?payment_id=${encodeURIComponent(mpPaymentId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return
        if (data.status === "rejected") {
          setRejectionInfo(getMpRejectionInfo(data.statusDetail))
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [mpFailure, mpPaymentId])

  const abrirContratacion = () => {
    setModalIntent({ modo: "unico" })
    setUpgradeModalOpen(true)
  }

  const abrirRenovacion = () => {
    setModalIntent({ modo: "unico", planSlug: subscription?.planSlug, renovando: true })
    setUpgradeModalOpen(true)
  }

  // Enlace del correo y del aviso del panel. Se decide con la suscripción leída:
  // un correo viejo no le abre el pago a quien ya renovó. El parámetro se saca
  // para que tocar otra vez el aviso funcione y recargar no reabra la ventana.
  const pideRenovar = searchParams.get("renovar") === "true"
  useEffect(() => {
    if (!pideRenovar || !subscription) return
    window.history.replaceState(null, "", window.location.pathname)
    if (avisoPagoUnico(subscription, new Date())) abrirRenovacion()
    else if (subscription.planTipo === "FREE") abrirContratacion()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pideRenovar, subscription])

  const abrirAdhesion = () => {
    setModalIntent({ modo: "automatico", planSlug: subscription?.planSlug })
    setUpgradeModalOpen(true)
  }

  const loadPayments = async () => {
    try {
      const paymentsData = await leerApi("/api/subscriptions/payments")
      setPayments(paymentsData.payments || [])
      setErrorPagos(null)
    } catch (error) {
      setErrorPagos(error)
    }
  }

  const loadData = async () => {
    setLoading(true)
    try {
      // Cargar suscripción y uso
      const subData = await leerApi("/api/subscriptions")
      setSubscription(subData.subscription)
      setUsage(subData.usage)
      setPlans(subData.plans)
      setErrorCarga(null)
      await loadPayments()
    } catch (error) {
      console.error("Error loading billing data:", error)
      setErrorCarga(error)
    } finally {
      setLoading(false)
    }
  }

  const handleCancelSubscription = async () => {
    const confirmed = await confirm({
      title: "Cancelar suscripción",
      description: "¿Seguro que querés cancelar tu suscripción? Vas a mantener el plan Profesional hasta el final del período actual. Después tu cuenta pasa al plan Free, con todos tus datos.",
      confirmText: "Sí, cancelar",
      cancelText: "No, mantener",
      variant: "warning",
    })

    if (!confirmed) return

    setCancelLoading(true)
    try {
      const response = await fetch("/api/subscriptions/cancel", {
        method: "POST",
      })
      const data = await response.json()
      if (data.success) {
        await loadData()
      } else {
        await showError(data.error || "Error al cancelar suscripción")
      }
    } catch (error) {
      console.error("Error canceling subscription:", error)
      await showError("Error al cancelar suscripción")
    } finally {
      setCancelLoading(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <STAppSpinner />
      </div>
    )
  }

  return (
    <PageShell
      title="Mi plan"
      description="Tu suscripción a STApp y sus pagos"
      backHref="/configuracion"
      backLabel="Volver a configuración"
    >
      {/* Success/Error messages */}
      {(success || mpSuccess || lsSuccess || creemSuccess) && (
        <div className="bg-green-50 dark:bg-green-950/50 border border-green-200 dark:border-green-800 text-success-text px-3 sm:px-4 py-2 sm:py-3 rounded-lg flex items-center gap-2">
          <CheckCircle className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
          <div>
            <p className="font-medium text-sm">¡Pago exitoso!</p>
            <p className="text-xs sm:text-sm">
              Tu suscripción al plan Profesional está activa.
            </p>
          </div>
        </div>
      )}

      {(canceled || mpFailure) && (
        <div className="bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-destructive-text px-3 sm:px-4 py-2 sm:py-3 rounded-lg flex items-start gap-2">
          <XCircle className="h-4 w-4 sm:h-5 sm:w-5 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-medium text-sm">
              {canceled
                ? "Pago cancelado"
                : rejectionInfo
                  ? rejectionInfo.title
                  : "No pudimos procesar el pago"}
            </p>
            <p className="text-xs sm:text-sm">
              {canceled
                ? "Podés intentarlo de nuevo cuando quieras."
                : rejectionInfo
                  ? rejectionInfo.message
                  : "El pago no se completó. Intentá de nuevo o usá otro medio de pago."}
            </p>
            {mpFailure && (
              <Button
                size="sm"
                variant="outline"
                className="mt-2 h-8 border-red-300 dark:border-red-800"
                onClick={abrirContratacion}
              >
                Reintentar pago
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Main content */}
      {errorCarga && !subscription ? (
        <ErrorDeCarga que="tu plan" error={errorCarga} onReintentar={loadData} />
      ) : (
      <>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
        <CurrentPlan
          subscription={subscription}
          onUpgrade={abrirContratacion}
          onRenovar={abrirRenovacion}
          volvioDePagar={volvioDePagar(searchParams)}
          onCancel={handleCancelSubscription}
          onActivarDebito={abrirAdhesion}
        />

        {subscription && usage && (
          <UsageStats
            usage={usage}
            limits={subscription.limits}
            planType={subscription.planTipo}
          />
        )}
      </div>

      {/* Payment history */}
      {errorPagos && payments.length === 0 ? (
        <ErrorDeCarga que="tus pagos" error={errorPagos} onReintentar={loadPayments} />
      ) : (
        <PaymentHistory payments={payments} />
      )}
      </>
      )}

      {/* Upgrade modal */}
      <UpgradeModal
        open={upgradeModalOpen}
        onClose={() => setUpgradeModalOpen(false)}
        modoCobroInicial={modalIntent.modo}
        renovando={modalIntent.renovando}
        {...(modalIntent.planSlug ? { planSlug: modalIntent.planSlug } : {})}
      />
    </PageShell>
  )
}

export default function BillingPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center min-h-[400px]">
          <STAppSpinner />
        </div>
      }
    >
      <BillingContent />
    </Suspense>
  )
}
