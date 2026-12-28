"use client"

import { useState } from "react"
import Link from "next/link"
import useSWR from "swr"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useCurrency } from "@/contexts/currency-context"
import { nombreVehiculo, rubroConVehiculos, type Vehiculo } from "@/lib/vehiculos/vehiculo"
import { VehiculoForm } from "./vehiculo-form"

const fetcher = async (url: string) => {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

/** Vehículos en la ficha del cliente. No se muestra fuera del rubro automotor. */
export function ClienteVehiculos({ clienteId }: { clienteId: string }) {
  const { rubro } = useCurrency()
  const activo = rubroConVehiculos(rubro)
  const [showForm, setShowForm] = useState(false)
  const { data, error, mutate } = useSWR<{ data: Vehiculo[] }>(
    activo ? `/api/vehiculos?clienteId=${clienteId}&limit=100` : null, fetcher, { revalidateOnFocus: false }
  )
  if (!activo) return null

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-base">Vehículos</CardTitle>
        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setShowForm(true)}>
          <Plus className="h-4 w-4" />Agregar
        </Button>
      </CardHeader>
      <CardContent>
        {error && !data ? (
          <p className="text-sm text-muted-foreground">No se pudieron cargar los vehículos.</p>
        ) : data && data.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">Este cliente no tiene vehículos cargados.</p>
        ) : (
          <ul className="divide-y">
            {data?.data.map((v) => (
              <li key={v.id}>
                <Link href={`/vehiculos/${v.id}`} className="flex min-h-11 items-center justify-between gap-2 py-2 text-sm hover:text-primary">
                  <span className="min-w-0 break-words">{nombreVehiculo(v)}</span>
                  <span className="shrink-0 font-medium">{v.patente}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <VehiculoForm
        open={showForm}
        clienteId={clienteId}
        onClose={() => setShowForm(false)}
        onSuccess={() => { setShowForm(false); mutate() }}
      />
    </Card>
  )
}
