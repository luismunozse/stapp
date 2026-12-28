import { auth } from "@/lib/auth"
import { OrdenesList } from "@/components/ordenes/ordenes-list"
import { PageShell } from "@/components/ui/page-shell"
import { mostrarFuncionDelPlan } from "@/lib/mostrar-funcion-del-plan"

export default async function OrdenesPage() {
  const session = await auth()
  const canRecepcionMultiple = session?.user?.organizationId
    ? await mostrarFuncionDelPlan(session.user.organizationId, "recepcion_multiple")
    : false

  return (
    <PageShell
      title="Órdenes de servicio"
      description="Gestioná las órdenes de servicio y su estado"
    >
      <OrdenesList canRecepcionMultiple={canRecepcionMultiple} />
    </PageShell>
  )
}
