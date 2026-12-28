"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import useSWR from "swr"
import { Pencil, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { PageShell } from "@/components/ui/page-shell"
import { Skeleton } from "@/components/ui/skeleton"
import { OrdenesHistorial } from "@/components/clientes/detalle/cliente-ordenes-historial"
import { useModal } from "@/contexts/modal-context"
import { nombreVehiculo, type Vehiculo } from "@/lib/vehiculos/vehiculo"
import { VehiculoForm, nombreTipoVehiculo } from "./vehiculo-form"
import { formatKm } from "./vehiculos-list"

class HttpError extends Error {
  constructor(public status: number) { super(`HTTP ${status}`) }
}
const fetcher = async (url: string) => {
  const res = await fetch(url)
  if (!res.ok) throw new HttpError(res.status)
  return res.json()
}

export function VehiculoDetalle({ vehiculoId }: { vehiculoId: string }) {
  const router = useRouter()
  const { data: session } = useSession()
  const { confirm, showError } = useModal()
  const [editando, setEditando] = useState(false)
  const { data: vehiculo, error, mutate } = useSWR<Vehiculo>(`/api/vehiculos/${vehiculoId}`, fetcher, {
    revalidateOnFocus: false,
    shouldRetryOnError: (e) => !(e instanceof HttpError && e.status === 404),
  })

  if (!vehiculo) {
    if (!error) {
      return <div className="space-y-4"><Skeleton className="h-10 w-64" /><Skeleton className="h-40 w-full" /></div>
    }
    const noExiste = error instanceof HttpError && error.status === 404
    return (
      <div className="space-y-4 py-20 text-center">
        <p className="text-muted-foreground">{noExiste ? "No se encontró el vehículo." : "No se pudo cargar el vehículo."}</p>
        <div className="flex justify-center gap-2">
          {!noExiste && <Button onClick={() => mutate()}>Reintentar</Button>}
          <Button asChild variant="outline"><Link href="/vehiculos">Volver a vehículos</Link></Button>
        </div>
      </div>
    )
  }

  const eliminar = async () => {
    const ok = await confirm({
      title: "¿Eliminar el vehículo?",
      description: `Se elimina la ficha de ${vehiculo.patente}. Sus órdenes quedan guardadas.`,
      confirmText: "Eliminar",
      variant: "danger",
    })
    if (!ok) return
    try {
      const res = await fetch(`/api/vehiculos/${vehiculo.id}`, { method: "DELETE" })
      if (!res.ok) throw new HttpError(res.status)
      router.push("/vehiculos")
    } catch {
      await showError("No se pudo eliminar el vehículo")
    }
  }

  const datos: [string, string | null][] = [
    ["Tipo", nombreTipoVehiculo(vehiculo.tipo)],
    ["Marca", vehiculo.marca],
    ["Modelo", vehiculo.modelo],
    ["Año", vehiculo.anio],
    ["Kilometraje", vehiculo.kilometraje === null ? null : formatKm(vehiculo.kilometraje)],
    ["Combustible", vehiculo.combustible],
    ["N° de chasis", vehiculo.chasis],
  ]

  return (
    <PageShell
      title={nombreVehiculo(vehiculo)}
      description={vehiculo.patente}
      backHref="/vehiculos"
      backLabel="Volver a vehículos"
      actions={
        <div className="flex flex-wrap gap-2">
          {vehiculo.clienteId && (
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <Link href={`/ordenes?clienteId=${vehiculo.clienteId}`}><Plus className="h-4 w-4" />Nueva orden</Link>
            </Button>
          )}
          <Button size="sm" className="gap-1.5" onClick={() => setEditando(true)}><Pencil className="h-4 w-4" />Editar</Button>
          {session?.user?.role === "ADMIN" && (
            <Button size="sm" variant="outline" className="gap-1.5 text-destructive-text" onClick={eliminar}>
              <Trash2 className="h-4 w-4" />Eliminar
            </Button>
          )}
        </div>
      }
    >
      <Card>
        <CardHeader><CardTitle className="text-base">Datos del vehículo</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-muted-foreground">Cliente</dt>
              <dd className="break-words font-medium">
                {vehiculo.cliente ? (
                  <Link className="hover:text-primary hover:underline" href={`/clientes/${vehiculo.cliente.id}`}>{vehiculo.cliente.nombre}</Link>
                ) : "Sin cliente"}
              </dd>
            </div>
            {datos.filter(([, valor]) => valor).map(([label, valor]) => (
              <div key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="break-words font-medium">{valor}</dd>
              </div>
            ))}
          </dl>
          {vehiculo.notas && <p className="whitespace-pre-wrap break-words border-t pt-3 text-sm">{vehiculo.notas}</p>}
        </CardContent>
      </Card>

      <OrdenesHistorial filtro={`vehiculoId=${vehiculo.id}`} />

      <VehiculoForm
        open={editando}
        vehiculo={vehiculo}
        onClose={() => setEditando(false)}
        onSuccess={(v) => { setEditando(false); mutate(v, { revalidate: false }) }}
      />
    </PageShell>
  )
}
