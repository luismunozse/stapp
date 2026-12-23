"use client"

import { useEffect, useState } from "react"
import { AlertTriangle, Info } from "lucide-react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { EstadoFisicoCard } from "@/components/ordenes/danos/estado-fisico-card"
import { ChecklistCard } from "@/components/checklist/checklist-card"
import { ALCANCE_GARANTIA_LABELS } from "@/lib/garantias/condiciones"
import {
  EXCLUSION_LABELS,
  esAlcanceCubierto,
  exclusionesConocidas,
  type AvisoCobertura,
  type CausaReclamo,
} from "@/lib/garantias/cobertura"
import type { OrigenGarantia } from "@/lib/garantias/estado"
import { cn } from "@/lib/utils"

/** Respuesta de GET /api/garantias/reclamos/[id]/evidencia. */
export interface EvidenciaReclamo {
  reclamo: { id: string; estado: string; descripcion: string; causa: CausaReclamo | null; fecha: string | null }
  garantia: { origen: OrigenGarantia; alcance: string | null; exclusiones: string[]; diaVencimiento: string }
  avisos: AvisoCobertura[]
  fotosReclamo: { id: string; url: string; createdAt: string }[]
  ordenOriginal: { id: string; numero: string | null } | null
  venta: {
    id: string
    numero: number | null
    fecha: string | null
    producto: string | null
    serie: string | null
    /** La unidad que se reclama (445). */
    unidad?: { numeroSerie: string | null; cantidad: number }
  } | null
}

/** Valida lo mínimo para dibujar: una respuesta rara cuenta como "no cargó". */
export function esEvidenciaReclamo(v: unknown): v is EvidenciaReclamo {
  const e = v as Partial<EvidenciaReclamo> | null
  return !!e && typeof e === "object" && !!e.reclamo && !!e.garantia && Array.isArray(e.avisos) && Array.isArray(e.fotosReclamo)
}

/** Qué cubre y qué no, con texto para los datos viejos. */
export function CoberturaResumen({
  alcance,
  exclusiones,
  origen = "REPARACION",
}: {
  alcance: string | null
  exclusiones: readonly string[]
  origen?: OrigenGarantia
}) {
  const excl = exclusionesConocidas(exclusiones)
  // Una garantía de venta no tiene alcance: cubre el producto vendido entero.
  const cubre =
    origen === "VENTA" ? "El producto vendido" : esAlcanceCubierto(alcance) ? ALCANCE_GARANTIA_LABELS[alcance] : "Sin especificar"
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
      <dt className="text-muted-foreground">Qué cubre</dt>
      <dd>{cubre}</dd>
      <dt className="text-muted-foreground">No cubre</dt>
      <dd>
        {excl.length > 0 ? (
          <ul className="space-y-0.5">
            {excl.map((e) => (
              <li key={e}>{EXCLUSION_LABELS[e]}</li>
            ))}
          </ul>
        ) : (
          "Sin exclusiones"
        )}
      </dd>
    </dl>
  )
}

/** Avisos "esto no lo cubre": informan, no bloquean. Texto e ícono, no solo color. */
export function AvisosCobertura({ avisos }: { avisos: readonly AvisoCobertura[] }) {
  if (avisos.length === 0) return null
  return (
    <ul className="space-y-2" aria-label="Avisos de cobertura">
      {avisos.map((a) => {
        const advertencia = a.tono === "advertencia"
        const Icono = advertencia ? AlertTriangle : Info
        return (
          <li
            key={a.texto}
            className={cn(
              "flex items-start gap-2 rounded-lg border p-3 text-sm",
              advertencia
                ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                : "border-border bg-muted text-foreground"
            )}
          >
            <Icono className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <span className="sr-only">{advertencia ? "Atención: " : "Nota: "}</span>
              {a.texto}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

function GrillaFotos({ fotos, vacio }: { fotos: { id: string; url: string }[]; vacio: string }) {
  const [ampliada, setAmpliada] = useState<string | null>(null)
  if (fotos.length === 0) return <p className="text-sm text-muted-foreground">{vacio}</p>
  return (
    <>
      <div className="grid grid-cols-3 gap-2">
        {fotos.map((f, i) => (
          <button
            key={f.id}
            type="button"
            className="aspect-square overflow-hidden rounded-md border"
            onClick={() => setAmpliada(f.url)}
            aria-label={`Ver la foto ${i + 1} más grande`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={f.url} alt="" className="h-full w-full object-cover" />
          </button>
        ))}
      </div>
      {ampliada ? (
        <button
          type="button"
          className="mt-2 block w-full overflow-hidden rounded-md border"
          onClick={() => setAmpliada(null)}
          aria-label="Cerrar la foto ampliada"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={ampliada} alt="" className="max-h-[60vh] w-full object-contain" />
        </button>
      ) : null}
    </>
  )
}

export function FotosReclamo({ fotos }: { fotos: EvidenciaReclamo["fotosReclamo"] }) {
  return (
    <section className="space-y-2" aria-label="Fotos del reclamo">
      <h3 className="text-sm font-medium">Fotos del reclamo</h3>
      <GrillaFotos fotos={fotos} vacio="No se cargaron fotos con el reclamo." />
    </section>
  )
}

function FotosRecepcion({ ordenId }: { ordenId: string }) {
  const [fotos, setFotos] = useState<{ id: string; url: string }[] | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    let vivo = true
    fetch(`/api/ordenes/${encodeURIComponent(ordenId)}/fotos?tipo=INGRESO`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((data: unknown) => {
        if (!vivo) return
        const lista = Array.isArray(data) ? data : []
        setFotos(lista.filter((f) => f && typeof f.url === "string" && f.url).map((f) => ({ id: String(f.id), url: f.url })))
      })
      .catch(() => vivo && setError(true))
    return () => {
      vivo = false
    }
  }, [ordenId])
  if (error) return <p className="text-sm text-muted-foreground">No pudimos cargar las fotos de recepción.</p>
  if (!fotos) return <p className="text-sm text-muted-foreground">Cargando fotos…</p>
  return <GrillaFotos fotos={fotos} vacio="No se cargaron fotos al recibir el equipo." />
}

/** Panel derecho: lo que se registró de la orden original, o los datos de la venta. */
export function EvidenciaOriginal({ evidencia }: { evidencia: EvidenciaReclamo }) {
  const { ordenOriginal, venta } = evidencia
  const [tab, setTab] = useState("fotos")
  if (ordenOriginal) {
    return (
      <section className="space-y-2" aria-label="Orden original">
        <h3 className="text-sm font-medium">Orden original {ordenOriginal.numero ?? ""}</h3>
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="w-full">
            <TabsTrigger value="fotos" className="min-h-11 flex-1">
              Fotos de recepción
            </TabsTrigger>
            <TabsTrigger value="danos" className="min-h-11 flex-1">
              Daños
            </TabsTrigger>
            <TabsTrigger value="checklist" className="min-h-11 flex-1">
              Checklist
            </TabsTrigger>
          </TabsList>
          <TabsContent value="fotos">
            <FotosRecepcion ordenId={ordenOriginal.id} />
          </TabsContent>
          <TabsContent value="danos">
            <EstadoFisicoCard ordenId={ordenOriginal.id} soloLectura />
          </TabsContent>
          <TabsContent value="checklist">
            <ChecklistCard ordenId={ordenOriginal.id} soloLectura />
          </TabsContent>
        </Tabs>
      </section>
    )
  }
  if (venta) {
    return (
      <section className="space-y-2" aria-label="Venta">
        <h3 className="text-sm font-medium">Venta {venta.numero != null ? `#${venta.numero}` : ""}</h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Producto</dt>
          <dd>{venta.producto ?? "Sin descripción"}</dd>
          <dt className="text-muted-foreground">Fecha</dt>
          <dd>{venta.fecha ? new Date(venta.fecha).toLocaleDateString("es-AR") : "Sin fecha"}</dd>
          <dt className="text-muted-foreground">Serie o IMEI</dt>
          <dd>{venta.serie ?? "Sin serie registrada"}</dd>
          {venta.unidad ? (
            <>
              <dt className="text-muted-foreground">Se reclama</dt>
              <dd>
                {venta.unidad.numeroSerie
                  ? `La serie ${venta.unidad.numeroSerie}`
                  : venta.unidad.cantidad === 1
                    ? "1 unidad"
                    : `${venta.unidad.cantidad} unidades`}
              </dd>
            </>
          ) : null}
        </dl>
      </section>
    )
  }
  return null
}
