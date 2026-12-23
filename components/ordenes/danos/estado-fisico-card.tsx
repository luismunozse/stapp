"use client"

import { useCallback, useEffect, useState } from "react"
import { Plus, ShieldAlert } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { DiagramaDanos, type PinVista } from "@/components/ordenes/danos/diagrama-danos"
import { ListaDanos } from "@/components/ordenes/danos/lista-danos"
import type { EstadoFisicoPDF } from "@/lib/ordenes/estado-fisico-lineas"
import { VENTANA_BORRADO_DIAGNOSTICO_MS, type DanoInput, type DanoOrden } from "@/lib/ordenes/danos"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"

interface Props {
  ordenId: string
  /** Estado de la orden: al cambiar (p. ej. por el polling del detalle) se vuelve a cargar la lista. */
  estado?: string
  /** Avisa con el estado físico cargado (mismo formato que usa el PDF/ticket), p. ej. para reimprimir el ticket. */
  onCargado?: (e: EstadoFisicoPDF) => void
  /** Solo mirar (p. ej. como evidencia al decidir un reclamo): sin agregar ni borrar. */
  soloLectura?: boolean
}

interface RespuestaDanos {
  danos: DanoOrden[]
  sinDanos: boolean
  diagrama: string
  firmado: boolean
  puedeAgregar: boolean
}

async function mensajeDeError(res: Response, porDefecto: string) {
  try {
    const data = await res.json()
    return typeof data?.error === "string" && data.error ? data.error : porDefecto
  } catch {
    return porDefecto
  }
}

export function EstadoFisicoCard({ ordenId, estado, onCargado, soloLectura = false }: Props) {
  const te = useTextosEquipo()
  const [datos, setDatos] = useState<RespuestaDanos | null>(null)
  const [error, setError] = useState(false)
  const [malformado, setMalformado] = useState(false)
  const [agregando, setAgregando] = useState(false)
  const [resaltado, setResaltado] = useState<number | null>(null)
  const base = `/api/ordenes/${ordenId}/danos`

  const cargar = useCallback(async () => {
    try {
      const res = await fetch(base)
      if (!res.ok) throw new Error()
      const json = (await res.json()) as Partial<RespuestaDanos>
      setError(false)
      if (!Array.isArray(json.danos) || typeof json.diagrama !== "string") {
        setMalformado(true)
        return
      }
      setMalformado(false)
      const sinDanos = json.sinDanos === true
      setDatos({
        danos: json.danos,
        sinDanos,
        diagrama: json.diagrama,
        firmado: json.firmado === true,
        puedeAgregar: json.puedeAgregar === true,
      })
      onCargado?.({ diagrama: json.diagrama, sinDanos, danos: json.danos })
    } catch {
      setError(true)
    }
  }, [base, onCargado])

  useEffect(() => {
    void cargar()
  }, [cargar, estado])

  async function agregar(p: Omit<DanoInput, "diagrama">) {
    if (!datos) return
    try {
      const res = await fetch(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...p, diagrama: datos.diagrama }),
      })
      if (!res.ok) {
        toast.error(await mensajeDeError(res, "No se pudo agregar el daño"))
        return
      }
      await cargar()
    } catch {
      toast.error("No se pudo agregar el daño")
    }
  }

  async function borrar(id: string) {
    try {
      const res = await fetch(`${base}/${id}`, { method: "DELETE" })
      if (!res.ok) {
        toast.error(await mensajeDeError(res, "No se pudo borrar el daño"))
        return
      }
      await cargar()
    } catch {
      toast.error("No se pudo borrar el daño")
    }
  }

  if (error) {
    return (
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 p-4 sm:p-6">
          <p className="text-sm text-muted-foreground">No se pudo cargar el estado físico</p>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void cargar()}>
            Reintentar
          </Button>
        </CardContent>
      </Card>
    )
  }
  if (malformado) return null
  if (!datos) return <Skeleton className="h-32 w-full rounded-xl" />

  const pins: PinVista[] = datos.danos
  const deRecepcion = pins.filter((p) => p.momento === "recepcion")
  const deDiagnostico = pins.filter((p) => p.momento === "diagnostico")
  const puedeBorrar = (p: PinVista) =>
    datos.puedeAgregar &&
    p.momento === "diagnostico" &&
    !!p.createdAt &&
    Date.now() - new Date(p.createdAt).getTime() < VENTANA_BORRADO_DIAGNOSTICO_MS
  const sinRegistro = pins.length === 0 && !datos.sinDanos

  return (
    <Card>
      <CardContent className="space-y-4 p-4 sm:p-6">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <ShieldAlert className="h-4 w-4" aria-hidden="true" />
          Estado físico
        </h2>

        {datos.sinDanos && <p className="text-sm text-muted-foreground">Sin daños visibles al ingreso</p>}
        {sinRegistro && (
          <p className="text-sm text-muted-foreground">No se registró el estado físico al recibir {te.el}</p>
        )}

        {(pins.length > 0 || agregando) && (
          <DiagramaDanos
            diagrama={datos.diagrama}
            pins={pins}
            editable={agregando}
            onAgregar={agregar}
            resaltado={resaltado}
            onSeleccionar={setResaltado}
          />
        )}

        {deRecepcion.length > 0 && (
          <section className="space-y-1.5">
            <h3 className="text-sm font-medium">Al recibir</h3>
            <ListaDanos pins={deRecepcion} firmado={datos.firmado} resaltado={resaltado} onSeleccionar={setResaltado} />
          </section>
        )}
        {deDiagnostico.length > 0 && (
          <section className="space-y-1.5">
            <h3 className="text-sm font-medium">Detectados en diagnóstico</h3>
            <ListaDanos
              pins={deDiagnostico}
              mostrarAutor
              onBorrar={soloLectura ? undefined : borrar}
              puedeBorrar={soloLectura ? () => false : puedeBorrar}
              resaltado={resaltado}
              onSeleccionar={setResaltado}
            />
          </section>
        )}

        {datos.puedeAgregar &&
          !soloLectura &&
          (agregando ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setAgregando(false)}>
              Listo
            </Button>
          ) : (
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setAgregando(true)}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              Agregar daño detectado
            </Button>
          ))}
      </CardContent>
    </Card>
  )
}
