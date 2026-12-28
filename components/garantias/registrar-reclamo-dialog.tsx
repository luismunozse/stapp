"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Input } from "@/components/ui/input"
import { compressImageToBase64 } from "@/lib/image-compression"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/ui/responsive-dialog"
import type { OrigenGarantia } from "@/lib/garantias/estado"
import type { CausaReclamo } from "@/lib/garantias/cobertura"
import { FOTOS_RECLAMO_MAX } from "@/lib/garantias/fotos-reclamo-limites"
import type { UnidadesGarantiaVenta } from "@/lib/garantias/resolucion"
import { CausaReclamoSelector } from "./causa-reclamo-selector"
import { SerieSelect } from "./serie-select"

/** Sube las fotos al reclamo recién creado, una por una. Devuelve cuántas fallaron. */
async function subirFotos(reclamoId: string, fotos: File[]): Promise<number> {
  let fallidas = 0
  for (const foto of fotos) {
    try {
      const { base64, mime } = await compressImageToBase64(foto)
      const res = await fetch(`/api/garantias/reclamos/${reclamoId}/fotos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: base64, mime }),
      })
      if (!res.ok) fallidas++
    } catch {
      fallidas++
    }
  }
  return fallidas
}

export interface RegistrarReclamoDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  origen: OrigenGarantia
  garantiaId: string
  /** Qué se reclama, para el subtítulo: "iPhone 13 · Juan Pérez". */
  detalle?: string
  /** "forzar": la garantía venció y el ADMIN la reclama igual dejando un motivo. */
  modo?: "vigente" | "forzar"
  onRegistrado?: () => void
}

/**
 * Registrar un reclamo de garantía (reparación o venta). Cualquier rol lo
 * registra; si la garantía venció, solo el ADMIN y con motivo. Si el servidor
 * contesta que hace falta el motivo (la garantía venció mientras tanto), el
 * campo aparece sin cerrar el diálogo.
 */
export function RegistrarReclamoDialog({
  open,
  onOpenChange,
  origen,
  garantiaId,
  detalle,
  modo = "vigente",
  onRegistrado,
}: RegistrarReclamoDialogProps) {
  const [descripcion, setDescripcion] = useState("")
  const [causa, setCausa] = useState<CausaReclamo | null>(null)
  const [fotos, setFotos] = useState<File[]>([])
  const [motivo, setMotivo] = useState("")
  const [pideMotivo, setPideMotivo] = useState(modo === "forzar")
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  // Venta: qué unidad de la línea falló (445). Si no carga, el servidor valida igual.
  const [unidades, setUnidades] = useState<UnidadesGarantiaVenta | null>(null)
  const [serieId, setSerieId] = useState("")
  const [cantidad, setCantidad] = useState("1")

  useEffect(() => {
    if (!open || origen !== "VENTA") return
    let vivo = true
    fetch(`/api/garantias/venta/${encodeURIComponent(garantiaId)}/unidades`)
      .then((r) => (r.ok ? r.json() : null))
      .then((u: UnidadesGarantiaVenta | null) => {
        if (!vivo || !u || !Array.isArray(u.series)) return
        setUnidades(u)
        if (u.series.length === 1) setSerieId(u.series[0].id)
      })
      .catch(() => {})
    return () => {
      vivo = false
    }
  }, [open, origen, garantiaId])

  const reiniciar = () => {
    setDescripcion("")
    setCausa(null)
    setFotos([])
    setMotivo("")
    setPideMotivo(modo === "forzar")
    setError(null)
    setSerieId("")
    setCantidad("1")
  }

  const cerrar = (abierto: boolean) => {
    if (enviando) return
    if (!abierto) reiniciar()
    onOpenChange(abierto)
  }

  const pideSerie = (unidades?.series.length ?? 0) > 0
  const pideCantidad = !!unidades && !pideSerie && unidades.disponible > 1
  const n = Number(cantidad)
  const unidadLista = pideSerie ? serieId !== "" : !pideCantidad || (Number.isInteger(n) && n >= 1 && n <= unidades.disponible)
  const listo =
    causa !== null && descripcion.trim().length > 0 && (!pideMotivo || motivo.trim().length > 0) && unidadLista

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!listo) return
    setEnviando(true)
    setError(null)
    try {
      const res = await fetch("/api/garantias/reclamos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origen,
          garantiaId,
          descripcion: descripcion.trim(),
          causa,
          ...(pideMotivo ? { motivoFueraDeVigencia: motivo.trim() } : {}),
          ...(pideSerie ? { serieId } : pideCantidad ? { cantidad: n } : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (data?.code === "GARANTIA_VENCIDA" && data?.requiereMotivo) setPideMotivo(true)
        setError(data?.error || "No pudimos registrar el reclamo. Probá de nuevo.")
        return
      }
      // Las fotos van después del reclamo, en serie: si alguna falla, el
      // reclamo ya quedó registrado y se avisa cuántas faltaron.
      if (fotos.length > 0 && typeof data?.id === "string") {
        const fallidas = await subirFotos(data.id, fotos)
        if (fallidas > 0) {
          toast.error(
            fallidas === 1
              ? "El reclamo quedó registrado, pero una foto no se subió."
              : `El reclamo quedó registrado, pero ${fallidas} fotos no se subieron.`
          )
        }
      }
      reiniciar()
      onOpenChange(false)
      onRegistrado?.()
    } catch {
      setError("No pudimos registrar el reclamo. Revisá tu conexión y probá de nuevo.")
    } finally {
      setEnviando(false)
    }
  }

  return (
    <ResponsiveDialog open={open} onOpenChange={cerrar}>
      <ResponsiveDialogContent>
        <form onSubmit={enviar} className="space-y-4">
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>Registrar reclamo de garantía</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>
              {detalle ? `${detalle}. ` : ""}
              {origen === "VENTA"
                ? "Un administrador lo revisa y decide si se repara, se cambia por otro igual o se reintegra la plata."
                : "Un administrador lo revisa y, si lo acepta, se abre una orden de re-ingreso sin cargo."}
            </ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          {pideSerie && unidades ? (
            <SerieSelect
              id="reclamo-serie"
              label="¿Qué unidad falló?"
              series={unidades.series}
              valor={serieId}
              onChange={setSerieId}
              disabled={enviando}
            />
          ) : null}
          {pideCantidad && unidades ? (
            <div className="space-y-2">
              <Label htmlFor="reclamo-cantidad">¿Cuántas unidades fallaron?</Label>
              <Input
                id="reclamo-cantidad"
                type="number"
                inputMode="numeric"
                min={1}
                max={unidades.disponible}
                step={1}
                value={cantidad}
                onChange={(e) => setCantidad(e.target.value)}
                className="min-h-11 w-32"
                disabled={enviando}
                aria-describedby="reclamo-cantidad-ayuda"
              />
              <p id="reclamo-cantidad-ayuda" className="text-xs text-muted-foreground">
                El cliente tiene {unidades.disponible}.
              </p>
            </div>
          ) : null}
          <CausaReclamoSelector idBase="reclamo-causa" valor={causa} onChange={setCausa} disabled={enviando} />
          <div className="space-y-2">
            <Label htmlFor="reclamo-descripcion">¿Qué problema tiene?</Label>
            <Textarea
              id="reclamo-descripcion"
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              placeholder="Por ejemplo: la pantalla volvió a quedar en negro."
              rows={3}
              maxLength={2000}
              required
              disabled={enviando}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="reclamo-fotos">Fotos (opcional, hasta {FOTOS_RECLAMO_MAX})</Label>
            <Input
              id="reclamo-fotos"
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              disabled={enviando}
              onChange={(e) => {
                const elegidas = Array.from(e.target.files ?? []).filter((f) => f.type.startsWith("image/"))
                setFotos(elegidas.slice(0, FOTOS_RECLAMO_MAX))
              }}
            />
            {fotos.length > 0 ? (
              <p className="text-xs text-muted-foreground">
                {fotos.length === 1 ? "1 foto elegida" : `${fotos.length} fotos elegidas`}
                {fotos.length === FOTOS_RECLAMO_MAX ? " (el máximo)" : ""}.
              </p>
            ) : null}
          </div>
          {pideMotivo && (
            <div className="space-y-2">
              <Label htmlFor="reclamo-motivo-vigencia">Motivo para aceptarlo fuera de garantía</Label>
              <Textarea
                id="reclamo-motivo-vigencia"
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder="Por ejemplo: venció hace dos días y el cliente es habitual."
                rows={2}
                maxLength={1000}
                required
                disabled={enviando}
              />
              <p className="text-xs text-muted-foreground">La garantía ya venció: el motivo queda en el historial.</p>
            </div>
          )}
          {error ? (
            <p role="alert" className="text-sm text-destructive-text">
              {error}
            </p>
          ) : null}
          <ResponsiveDialogFooter>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => cerrar(false)} disabled={enviando}>
              Cancelar
            </Button>
            <Button type="submit" className="min-h-11" disabled={!listo || enviando}>
              {enviando ? "Registrando…" : "Registrar reclamo"}
            </Button>
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  )
}
