"use client"

import { useEffect, useCallback, use } from "react"
import { useRouter } from "next/navigation"
import { Package } from "lucide-react"
import { PageShell } from "@/components/ui/page-shell"
import { PlanForm } from "../_components/plan-form"
import { useSuperadminFetch } from "@/hooks/use-superadmin-fetch"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import type { PlanWithUsage } from "@/types/superadmin"
import { STAppSpinner } from "@/components/shared/stapp-spinner"

interface PageProps {
  params: Promise<{ id: string }>
}

export default function EditPlanPage({ params }: PageProps) {
  const { id: planId } = use(params)
  const router = useRouter()
  const { data, error, loading, fetchData } = useSuperadminFetch<{ plan: PlanWithUsage }>()

  const loadPlan = useCallback(() => {
    fetchData(`/api/superadmin/plans/${planId}`)
  }, [planId, fetchData])

  useEffect(() => {
    loadPlan()
  }, [loadPlan])

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <STAppSpinner />
      </div>
    )
  }

  const plan = data?.plan
  if (!plan) {
    return error ? <ErrorDeCarga que="el plan" error={error} onReintentar={loadPlan} /> : null
  }

  return (
    <PageShell
      title={`Editar plan: ${plan.nombre}`}
      description="Modificá la configuración del plan de suscripción"
      icon={Package}
      backHref="/superadmin/planes"
      backLabel="Volver a planes"
    >
      <PlanForm
        mode="edit"
        planId={planId}
        initialData={{
          nombre: plan.nombre,
          tipo: plan.tipo,
          descripcion: plan.descripcion,
          precio_mensual: plan.precio_mensual,
          precio_anual: plan.precio_anual,
          precio_mensual_usd: plan.precio_mensual_usd,
          precio_anual_usd: plan.precio_anual_usd,
          limite_ordenes: plan.limite_ordenes,
          limite_tecnicos: plan.limite_tecnicos,
          limite_clientes: plan.limite_clientes,
          limite_storage_mb: plan.limite_storage_mb,
          features: plan.features || [],
          feature_flags: plan.feature_flags || {},
        }}
      />
    </PageShell>
  )
}
