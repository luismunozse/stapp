"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { formatearDuracion } from "@/lib/servicios/codigo-y-duracion"
import { AroCarga } from "@/components/ui/spinner"

interface Sugerido {
  nombre: string
  categoria: string
  duracionEstimadaMin: number | null
  yaCargado: boolean
}

interface PlantillaDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Se llama tras crear, con el resumen del servidor, para refrescar la lista. */
  onCreados: (resumen: { creados: number; omitidos: number }) => void | Promise<void>
}

/**
 * Catálogo inicial según el rubro del taller: se eligen los servicios, se les
 * pone precio y se crean de una vez, con código automático y en moneda local.
 */
export function PlantillaDialog({ open, onOpenChange, onCreados }: PlantillaDialogProps) {
  const [creando, setCreando] = useState(false)
  return (
    <Dialog open={open} onOpenChange={(o) => !creando && onOpenChange(o)}>
      <DialogContent className="sm:max-w-2xl max-h-[90dvh] flex flex-col">
        {/* DialogContent se desmonta al cerrar: cada apertura vuelve a leer la plantilla. */}
        <ContenidoPlantilla
          creando={creando}
          setCreando={setCreando}
          onCerrar={() => onOpenChange(false)}
          onCreados={onCreados}
        />
      </DialogContent>
    </Dialog>
  )
}

interface ContenidoProps {
  creando: boolean
  setCreando: (v: boolean) => void
  onCerrar: () => void
  onCreados: PlantillaDialogProps["onCreados"]
}

function ContenidoPlantilla({ creando, setCreando, onCerrar, onCreados }: ContenidoProps) {
  const [rubro, setRubro] = useState<string | null>(null)
  const [sugeridos, setSugeridos] = useState<Sugerido[] | null>(null)
  const [elegidos, setElegidos] = useState<Set<number>>(new Set())
  const [precios, setPrecios] = useState<Record<number, string>>({})
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let vigente = true
    fetch("/api/servicios/plantilla", { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}))
        if (!vigente) return
        if (!res.ok) {
          setError(data.error || "No se pudo cargar la plantilla")
          setSugeridos([])
          return
        }
        setRubro(data.rubro?.nombre ?? null)
        setSugeridos(data.sugeridos ?? [])
      })
      .catch(() => {
        if (!vigente) return
        setError("No se pudo cargar la plantilla")
        setSugeridos([])
      })
    return () => {
      vigente = false
    }
  }, [])

  const disponibles = (sugeridos ?? []).map((s, i) => ({ ...s, i })).filter((s) => !s.yaCargado)
  const todosElegidos = disponibles.length > 0 && disponibles.every((s) => elegidos.has(s.i))

  const alternar = (i: number) => {
    setElegidos((prev) => {
      const next = new Set(prev)
      if (next.has(i)) next.delete(i)
      else next.add(i)
      return next
    })
  }
  const alternarTodos = () => setElegidos(todosElegidos ? new Set() : new Set(disponibles.map((s) => s.i)))

  const precioDe = (i: number): number | null => {
    const raw = (precios[i] ?? "").trim().replace(",", ".")
    if (raw === "") return null
    const n = Number(raw)
    return Number.isFinite(n) && n >= 0 ? n : null
  }
  const faltanPrecios = [...elegidos].filter((i) => precioDe(i) === null).length

  const crear = async () => {
    if (!sugeridos || elegidos.size === 0 || faltanPrecios > 0) return
    setCreando(true)
    setError(null)
    try {
      const items = [...elegidos]
        .sort((a, b) => a - b)
        .map((i) => ({
          nombre: sugeridos[i].nombre,
          categoria: sugeridos[i].categoria,
          duracionEstimadaMin: sugeridos[i].duracionEstimadaMin,
          precio: precioDe(i)!,
        }))
      const res = await fetch("/api/servicios/plantilla", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || "No se pudieron crear los servicios")
        return
      }
      setCreando(false)
      onCerrar()
      await onCreados(data)
    } catch {
      setError("No se pudieron crear los servicios")
    } finally {
      setCreando(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Agregar desde plantilla</DialogTitle>
        <DialogDescription>
          {rubro ? `Servicios habituales en ${rubro}. ` : ""}Elegí los que ofrecés y poné el precio de cada uno. Se
          crean con código automático y los podés editar después.
        </DialogDescription>
      </DialogHeader>

      {sugeridos === null ? (
        <div className="flex justify-center py-8">
          <AroCarga className="h-6 w-6 text-primary" />
        </div>
      ) : (
        <>
          {disponibles.length > 0 && (
            <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
              <input
                type="checkbox"
                className="h-4 w-4 accent-primary"
                checked={todosElegidos}
                onChange={alternarTodos}
              />
              Elegir todos ({disponibles.length})
            </label>
          )}
          <div className="flex-1 min-h-0 overflow-y-auto rounded-md border divide-y">
            {sugeridos.map((s, i) => {
              const elegido = elegidos.has(i)
              const sinPrecio = elegido && precioDe(i) === null
              return (
                <div key={s.nombre} className={`flex items-center gap-3 px-3 py-2 ${s.yaCargado ? "opacity-60" : ""}`}>
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary shrink-0"
                    checked={elegido}
                    disabled={s.yaCargado || creando}
                    onChange={() => alternar(i)}
                    aria-label={`Elegir ${s.nombre}`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium truncate">{s.nombre}</div>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Badge variant="secondary" className="text-xs font-normal">
                        {s.categoria}
                      </Badge>
                      {s.duracionEstimadaMin != null && <span>{formatearDuracion(s.duracionEstimadaMin)}</span>}
                    </div>
                  </div>
                  {s.yaCargado ? (
                    <span className="text-xs text-muted-foreground whitespace-nowrap">Ya cargado</span>
                  ) : (
                    <Input
                      inputMode="decimal"
                      placeholder="Precio"
                      aria-label={`Precio de ${s.nombre}`}
                      className={`w-28 h-8 ${sinPrecio ? "border-destructive" : ""}`}
                      value={precios[i] ?? ""}
                      disabled={creando}
                      onChange={(e) => {
                        setPrecios({ ...precios, [i]: e.target.value })
                        if (!elegido && e.target.value.trim() !== "") alternar(i)
                      }}
                    />
                  )}
                </div>
              )
            })}
          </div>
          {disponibles.length === 0 && !error && (
            <p className="text-sm text-muted-foreground">Ya tenés cargados todos los servicios de la plantilla.</p>
          )}
        </>
      )}

      {faltanPrecios > 0 && (
        <p className="text-xs text-muted-foreground">
          Falta el precio de {faltanPrecios} {faltanPrecios === 1 ? "servicio elegido" : "servicios elegidos"}.
        </p>
      )}
      {error && <p className="text-sm text-destructive-text">{error}</p>}

      <DialogFooter>
        <Button variant="ghost" onClick={onCerrar} disabled={creando}>
          Cancelar
        </Button>
        <Button onClick={crear} disabled={creando || elegidos.size === 0 || faltanPrecios > 0}>
          {creando
            ? "Creando…"
            : `Crear ${elegidos.size} ${elegidos.size === 1 ? "servicio" : "servicios"}`}
        </Button>
      </DialogFooter>
    </>
  )
}
