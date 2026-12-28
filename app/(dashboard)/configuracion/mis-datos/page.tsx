"use client"

import { Download } from "lucide-react"
import { DescargarMisDatos } from "@/components/configuracion/descargar-mis-datos"
import { PageShell } from "@/components/ui/page-shell"

export default function MisDatosPage() {
  return (
    <PageShell
      title="Descargar mis datos"
      description="Llevate una copia de todo lo que cargaste en STApp, cuando quieras."
      icon={Download}
      backHref="/configuracion"
      backLabel="Volver a configuración"
    >
      <DescargarMisDatos />
    </PageShell>
  )
}
