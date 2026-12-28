"use client"

import { useState } from "react"
import { useSession } from "next-auth/react"
import useSWR from "swr"
import { CalendarClock, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { IconButton } from "@/components/ui/icon-button"
import { StatusPill } from "@/components/ui/status-pill"
import { PrecioEnMoneda } from "@/components/moneda/precio-en-moneda"
import { useCurrency } from "@/contexts/currency-context"
import { textoFrecuencia } from "@/lib/mantenimientos/fechas"
import type { Mantenimiento } from "@/lib/mantenimientos/mantenimiento"
import { leerApi, mensajeDeError, pedirApi } from "@/lib/pedir-api"
import { MantenimientoForm } from "./mantenimiento-form"

interface ClienteMantenimientosProps {
  clienteId: string
  /** % del cliente mayorista (0 = no es). */
  descuentoPct: number
}

/** Servicios que se repiten y crean su orden solos. Solo para administradores, igual que sus rutas. */
export function ClienteMantenimientos(props: ClienteMantenimientosProps) {
  const { data: session } = useSession()
  if (session?.user?.role !== "ADMIN") return null
  return <Mantenimientos {...props} />
}

function Mantenimientos({ clienteId, descuentoPct }: ClienteMantenimientosProps) {
  const { data, error, mutate } = useSWR<{ data: Mantenimiento[] }>(
    `/api/mantenimientos?clienteId=${encodeURIComponent(clienteId)}`, leerApi, { revalidateOnFocus: false }
  )
  // undefined = cerrado; null = uno nuevo.
  const [editando, setEditando] = useState<Mantenimiento | null | undefined>(undefined)
  const [aEliminar, setAEliminar] = useState<Mantenimiento | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)

  const pedir = async (m: Mantenimiento, init: RequestInit, exito: string, porDefecto: string) => {
    setOcupado(m.id)
    try {
      await pedirApi(`/api/mantenimientos/${m.id}`, init, porDefecto)
      toast.success(exito)
      await mutate()
      return true
    } catch (err) {
      toast.error(mensajeDeError(err, porDefecto))
      return false
    } finally {
      setOcupado(null)
    }
  }

  const cambiarActivo = (m: Mantenimiento) =>
    pedir(
      m,
      { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ activo: !m.activo }) },
      m.activo ? "Mantenimiento en pausa" : "Mantenimiento reanudado",
      m.activo ? "No se pudo pausar el mantenimiento" : "No se pudo reanudar el mantenimiento",
    )

  const eliminar = async (m: Mantenimiento) => {
    if (await pedir(m, { method: "DELETE" }, "Mantenimiento eliminado", "No se pudo eliminar el mantenimiento")) setAEliminar(null)
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 p-4 sm:p-6">
        <CardTitle className="text-base">Mantenimientos</CardTitle>
        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEditando(null)}>
          <CalendarClock className="h-4 w-4" />Programar
        </Button>
      </CardHeader>
      <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0">
        {error && !data ? (
          <ErrorDeCarga que="los mantenimientos" error={error} onReintentar={() => mutate()} />
        ) : data && data.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Programá un servicio que se repite, como un mantenimiento mensual, y la orden se crea sola ese día.
          </p>
        ) : (
          <ul className="divide-y">
            {data?.data.map((m) => (
              <FilaMantenimiento
                key={m.id}
                mantenimiento={m}
                ocupado={ocupado === m.id}
                onEditar={() => setEditando(m)}
                onCambiarActivo={() => cambiarActivo(m)}
                onEliminar={() => setAEliminar(m)}
              />
            ))}
          </ul>
        )}
      </CardContent>

      <MantenimientoForm
        open={editando !== undefined}
        clienteId={clienteId}
        descuentoPct={descuentoPct}
        mantenimiento={editando ?? null}
        onClose={() => setEditando(undefined)}
        onSuccess={() => { setEditando(undefined); mutate() }}
      />
      <ConfirmDialog
        open={aEliminar !== null}
        onOpenChange={(abierto) => !abierto && setAEliminar(null)}
        title="Eliminar mantenimiento"
        description={`No se van a crear más órdenes de "${aEliminar?.descripcion ?? ""}". Las órdenes que ya se crearon quedan.`}
        confirmText="Eliminar"
        loading={ocupado !== null}
        onConfirm={() => aEliminar && eliminar(aEliminar)}
      />
    </Card>
  )
}

interface FilaProps {
  mantenimiento: Mantenimiento
  ocupado: boolean
  onEditar: () => void
  onCambiarActivo: () => void
  onEliminar: () => void
}

function FilaMantenimiento({ mantenimiento: m, ocupado, onEditar, onCambiarActivo, onEliminar }: FilaProps) {
  const { formatDate } = useCurrency()
  return (
    <li className="space-y-1 py-3 text-sm first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {m.servicio ? (
          <span className="font-medium">{m.servicio}</span>
        ) : (
          <span className="font-medium text-warning-text">El servicio ya no está en tu lista. Editalo y elegí otro.</span>
        )}
        {!m.activo && <StatusPill tone="neutral" size="sm">En pausa</StatusPill>}
      </div>
      <p className="break-words">{m.descripcion}</p>
      <p className="text-muted-foreground">
        {m.servicio && (
          <>
            <PrecioEnMoneda monto={m.precio} moneda={m.moneda} />
            {m.precioFijo !== null && " (precio fijo)"}
            {" · "}
          </>
        )}
        {textoFrecuencia(m.diaDelMes, m.cadaMeses)}
        {m.tecnico && ` · ${m.tecnico}`}
      </p>
      {m.activo && <p>Próxima orden: {formatDate(m.proximaFecha)}</p>}
      {m.activo && m.sinCupo && (
        <p className="text-warning-text">
          Llegaste al límite de órdenes de tu plan. La orden se crea sola cuando vuelva a haber lugar.
        </p>
      )}
      <div className="flex items-center gap-2 pt-1">
        <Button size="sm" variant="outline" disabled={ocupado} onClick={onEditar}>Editar</Button>
        <Button size="sm" variant="outline" disabled={ocupado} onClick={onCambiarActivo}>{m.activo ? "Pausar" : "Reanudar"}</Button>
        <IconButton label={`Eliminar mantenimiento de ${m.descripcion}`} variant="ghost" className="h-9 w-9" disabled={ocupado} onClick={onEliminar}>
          <Trash2 className="h-4 w-4 text-destructive-text" />
        </IconButton>
      </div>
    </li>
  )
}
