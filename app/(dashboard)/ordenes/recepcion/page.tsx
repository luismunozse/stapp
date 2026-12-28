import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { mostrarFuncionDelPlan } from "@/lib/mostrar-funcion-del-plan"
import { FeatureLockedView } from "@/components/billing/feature-locked-view"
import { PageShell } from "@/components/ui/page-shell"
import { RecepcionForm } from "@/components/ordenes/recepcion-form"
import { getTerminologia } from "@/lib/terminologia-server"
import { t } from "@/lib/terminologia"
import { textosEquipo } from "@/lib/textos-equipo"

export default async function RecepcionMultiplePage() {
  const session = await auth()
  if (!session) redirect("/login")

  const [canRecepcionMultiple, term] = await Promise.all([
    mostrarFuncionDelPlan(session.user.organizationId, "recepcion_multiple"),
    getTerminologia(session.user.organizationId),
  ])

  const { equipo, equipos, los, g } = textosEquipo((k) => t(term, k))
  const varios = `${g("varios", "varias")} ${equipos}`
  const todos = `${g("todos", "todas")} ${los}`

  if (!canRecepcionMultiple) {
    return (
      <div className="py-8 px-4">
        <FeatureLockedView
          featureName={`Recepción de ${varios}`}
          description={`Recibí ${todos} que trae un cliente en una sola atención, con un comprobante y una firma.`}
          benefits={[
            `Cargar ${varios} sin volver a tipear los datos del cliente`,
            `Un comprobante con ${todos} y una sola firma`,
            `Una orden por ${equipo}, cada una con su seguimiento y su etiqueta`,
          ]}
        />
      </div>
    )
  }

  return (
    <PageShell
      title={`Recibir ${varios}`}
      description={`Cargá ${todos} que trae el cliente en una sola atención`}
    >
      <RecepcionForm />
    </PageShell>
  )
}
