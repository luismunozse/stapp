import { PageShell } from "@/components/ui/page-shell"
import { VehiculosList } from "@/components/vehiculos/vehiculos-list"

export default function VehiculosPage() {
  return (
    <PageShell title="Vehículos" description="Los vehículos de tus clientes y lo que se le hizo a cada uno">
      <VehiculosList />
    </PageShell>
  )
}
