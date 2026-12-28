import { auth } from "@/lib/auth"
import { mostrarFuncionDelPlan } from "@/lib/mostrar-funcion-del-plan"
import { ClienteDetalle } from "@/components/clientes/detalle/cliente-detalle"

export default async function ClienteDetallePage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const session = await auth()
  const canReparacionesExpress = session?.user?.organizationId
    ? await mostrarFuncionDelPlan(session.user.organizationId, "reparaciones_express")
    : false

  return <ClienteDetalle clienteId={id} canReparacionesExpress={canReparacionesExpress} />
}
