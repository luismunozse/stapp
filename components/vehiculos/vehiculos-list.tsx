"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import useSWR from "swr"
import { Plus, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DataTable, type Column } from "@/components/ui/data-table"
import { EnlaceFila } from "@/components/ui/enlace-fila"
import { Input } from "@/components/ui/input"
import { nombreVehiculo, type Vehiculo } from "@/lib/vehiculos/vehiculo"
import { VehiculoForm } from "./vehiculo-form"

const fetcher = async (url: string) => {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

export const formatKm = (km: number | null) => (km === null ? "—" : `${km.toLocaleString("es-AR")} km`)

export function VehiculosList() {
  const router = useRouter()
  const [texto, setTexto] = useState("")
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [showForm, setShowForm] = useState(false)

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(texto.trim())
      setPage(1)
    }, 300)
    return () => clearTimeout(t)
  }, [texto])

  const { data, error, isLoading, mutate } = useSWR<{ data: Vehiculo[]; total: number }>(
    `/api/vehiculos?page=${page}&limit=${pageSize}&search=${encodeURIComponent(search)}`,
    fetcher,
    { revalidateOnFocus: false, keepPreviousData: true }
  )

  const columns: Column<Vehiculo>[] = [
    { key: "patente", header: "Patente", render: (v) => <EnlaceFila href={`/vehiculos/${v.id}`} className="font-medium hover:underline">{v.patente}</EnlaceFila> },
    { key: "modelo", header: "Vehículo", render: (v) => [v.marca, v.modelo].filter(Boolean).join(" ") || "—" },
    { key: "anio", header: "Año", render: (v) => v.anio ?? "—" },
    { key: "kilometraje", header: "Kilometraje", render: (v) => <span className="tabular-nums">{formatKm(v.kilometraje)}</span> },
    { key: "cliente", header: "Cliente", render: (v) => v.cliente?.nombre ?? <span className="text-muted-foreground">Sin cliente</span> },
  ]

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            aria-label="Buscar vehículo"
            placeholder="Buscar por patente, modelo o cliente..."
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            className="pl-10"
          />
        </div>
        <Button onClick={() => setShowForm(true)} className="shrink-0 gap-1.5">
          <Plus className="h-4 w-4" />
          Nuevo
        </Button>
      </div>

      {error && !data ? (
        <div className="space-y-3 py-12 text-center">
          <p className="text-muted-foreground">No se pudieron cargar los vehículos.</p>
          <Button variant="outline" onClick={() => mutate()}>Reintentar</Button>
        </div>
      ) : (
        <DataTable
          data={data?.data ?? []}
          columns={columns}
          keyExtractor={(v) => v.id}
          loading={isLoading}
          emptyMessage={search ? "Ningún vehículo coincide con la búsqueda" : "Todavía no hay vehículos cargados"}
          onRowClick={(v) => router.push(`/vehiculos/${v.id}`)}
          renderMobileCard={(v) => (
            <div className="space-y-1">
              <div className="flex items-start justify-between gap-2 text-sm">
                <EnlaceFila href={`/vehiculos/${v.id}`} className="min-w-0 break-words font-medium">{nombreVehiculo(v)}</EnlaceFila>
                <span className="shrink-0 font-medium">{v.patente}</span>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="min-w-0 truncate">{v.cliente?.nombre ?? "Sin cliente"}</span>
                {v.kilometraje !== null && <span className="shrink-0 tabular-nums">{formatKm(v.kilometraje)}</span>}
              </div>
            </div>
          )}
          pagination={{
            page,
            pageSize,
            total: data?.total ?? 0,
            onPageChange: setPage,
            onPageSizeChange: (n) => { setPageSize(n); setPage(1) },
          }}
        />
      )}

      <VehiculoForm
        open={showForm}
        onClose={() => setShowForm(false)}
        onSuccess={() => { setShowForm(false); mutate() }}
      />
    </div>
  )
}
