"use client"

import { useMemo, useState } from "react"
import useSWR from "swr"
import { AvisoNoCargo } from "@/components/ordenes/aviso-no-cargo"
import { leerApi } from "@/lib/pedir-api"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ArrowRightLeft } from "lucide-react"
import { toast } from "sonner"
import { AroCarga } from "@/components/ui/spinner"
import { cuantos } from "@/lib/ordenes/cuantos"

interface TecnicoOpt {
  id: string
  nombre: string
  email: string
  activo: boolean
  ordenesActivas: number
  porcentajeComision?: number
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  tecnicoOrigenId: string
  tecnicoOrigenNombre: string
  ordenesActivas: number
  onSuccess?: () => void
}

const SIN_TECNICOS: TecnicoOpt[] = []

export function ReasignarOrdenesDialog({
  open,
  onOpenChange,
  tecnicoOrigenId,
  tecnicoOrigenNombre,
  ordenesActivas,
  onSuccess,
}: Props) {
  const { data: tecnicos = SIN_TECNICOS, error, isLoading, mutate } = useSWR<TecnicoOpt[]>(
    open ? "/api/tecnicos" : null,
    leerApi,
    { revalidateOnFocus: false }
  )

  const [destinoId, setDestinoId] = useState<string>("")
  const [submitting, setSubmitting] = useState(false)

  const opciones = useMemo(
    () =>
      tecnicos.filter(
        (t) => t.id !== tecnicoOrigenId && t.activo !== false
      ),
    [tecnicos, tecnicoOrigenId]
  )

  const handleSubmit = async () => {
    if (!destinoId) return
    setSubmitting(true)
    try {
      const res = await fetch(`/api/tecnicos/${tecnicoOrigenId}/reasignar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tecnicoDestinoId: destinoId }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || "Error al reasignar")
      }
      const data = await res.json()
      toast.success(
        data.reasignadas === 0
          ? "No había órdenes activas para reasignar"
          : data.reasignadas === 1
            ? "Se reasignó 1 orden"
            : `Se reasignaron ${data.reasignadas} órdenes`
      )
      onSuccess?.()
      onOpenChange(false)
      setDestinoId("")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error al reasignar")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ArrowRightLeft className="h-5 w-5" />
            Reasignar órdenes activas
          </DialogTitle>
          <DialogDescription>
            Mover <strong>{cuantos(ordenesActivas, "orden activa", "órdenes activas")}</strong> de{" "}
            <strong>{tecnicoOrigenNombre}</strong> a otro técnico. Las comisiones aún
            no pagadas adoptarán el % del nuevo técnico.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2">
          <div className="space-y-2">
            <Label htmlFor="reasignar-destino">Técnico destino</Label>
            {isLoading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground py-2">
                <AroCarga className="h-4 w-4" /> Cargando técnicos…
              </div>
            ) : error && tecnicos.length === 0 ? (
              <AvisoNoCargo que="los técnicos" onReintentar={() => void mutate()} />
            ) : opciones.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No hay otros técnicos activos disponibles.
              </p>
            ) : (
              <Select value={destinoId} onValueChange={setDestinoId}>
                <SelectTrigger id="reasignar-destino">
                  <SelectValue placeholder="Seleccionar técnico" />
                </SelectTrigger>
                <SelectContent>
                  {opciones.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      <span className="flex items-center gap-2">
                        <span>{t.nombre}</span>
                        <span className="text-xs text-muted-foreground">
                          · {cuantos(t.ordenesActivas, "activa", "activas")}
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            Cancelar
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={!destinoId || submitting || opciones.length === 0}
          >
            {submitting ? (
              <AroCarga className="h-4 w-4 mr-2" />
            ) : (
              <ArrowRightLeft className="h-4 w-4 mr-2" />
            )}
            Reasignar {cuantos(ordenesActivas, "orden", "órdenes")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
