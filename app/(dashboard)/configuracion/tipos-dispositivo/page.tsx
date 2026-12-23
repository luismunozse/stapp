import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { TiposDispositivoEditor } from "@/components/configuracion/tipos-dispositivo-editor"
import { PageShell } from "@/components/ui/page-shell"
import { getTerminologia } from "@/lib/terminologia-server"
import { t } from "@/lib/terminologia"
import { textosEquipo } from "@/lib/textos-equipo"

export default async function TiposDispositivoPage() {
  const session = await auth()

  if (!session) {
    redirect("/login")
  }

  if (session.user?.role !== "ADMIN") {
    redirect("/dashboard")
  }

  const term = await getTerminologia(session.user.organizationId)
  const { equipo } = textosEquipo((k) => t(term, k))

  return (
    <PageShell
      title={`Tipos de ${equipo}`}
      description="Se usan en las órdenes y en el inventario"
      backHref="/configuracion"
      backLabel="Volver a configuración"
    >
      <TiposDispositivoEditor />
    </PageShell>
  )
}
