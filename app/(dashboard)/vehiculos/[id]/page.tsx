import { VehiculoDetalle } from "@/components/vehiculos/vehiculo-detalle"

export default async function VehiculoDetallePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <VehiculoDetalle vehiculoId={id} />
}
