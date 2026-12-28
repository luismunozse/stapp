"use client"

import { useEffect, useRef, useState } from "react"
import { CheckCircle, MessageCircle } from "lucide-react"
import { StatusBanner } from "@/components/ui/status-banner"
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
import { avisosCobertura, esAlcanceCubierto, type CausaReclamo } from "@/lib/garantias/cobertura"
import { CausaReclamoSelector } from "./causa-reclamo-selector"
import { cn } from "@/lib/utils"
import type { TipoResolucion } from "@/lib/garantias/resolucion"
import {
  RESOLUCION_INICIAL,
  ResolucionVentaCampos,
  cuerpoResolucion,
  resolucionLista,
  useOpcionesResolucion,
  type ValorResolucion,
} from "./resolucion-venta"
import {
  AvisosCobertura,
  CoberturaResumen,
  EvidenciaOriginal,
  FotosReclamo,
  esEvidenciaReclamo,
  type EvidenciaReclamo,
} from "./evidencia-reclamo"

export type AccionReclamo = "aceptar" | "rechazar"

export interface ResultadoDecision {
  accion: AccionReclamo
  orden: { id: string; numeroOrden: number; codigoOrden: string | null } | null
}

export interface DecidirReclamoDialogProps {
  /** null = cerrado. */
  pendiente: { reclamoId: string; accion: AccionReclamo; descripcion: string; detalle?: string } | null
  onClose: () => void
  onDecidido?: (r: ResultadoDecision) => void
}

const COPY: Record<AccionReclamo, { titulo: string; boton: string; enviando: string }> = {
  aceptar: { titulo: "Aceptar reclamo", boton: "Aceptar y crear re-ingreso", enviando: "Creando re-ingreso…" },
  rechazar: { titulo: "Rechazar reclamo", boton: "Rechazar reclamo", enviando: "Rechazando…" },
}

const BOTON_RESOLUCION: Record<Exclude<TipoResolucion, "REINGRESO">, { boton: string; enviando: string; listo: string }> = {
  CAMBIO: { boton: "Aceptar y entregar el cambio", enviando: "Registrando el cambio…", listo: "Cambio registrado" },
  REINTEGRO: { boton: "Aceptar y reintegrar", enviando: "Registrando el reintegro…", listo: "Reintegro registrado" },
}

interface AvisoCliente {
  texto: string
  whatsappUrl: string | null
}

/**
 * Aceptar o rechazar un reclamo (solo ADMIN). Aceptar crea la orden de
 * re-ingreso sin cargo; rechazar pide el motivo, que queda en el historial.
 * Uno de venta también se puede resolver en el acto (445): cambio por otro
 * igual o reintegro. Al terminar, ofrece avisarle al cliente por WhatsApp.
 * Diálogo propio: nada de prompt() ni confirm() nativos.
 *
 * Al abrir trae la evidencia (444): causa (editable), cobertura, avisos "esto
 * no lo cubre" (no bloquean), fotos del reclamo y, del lado derecho, lo que se
 * registró en la orden original o los datos de la venta. Si la evidencia no
 * carga, se decide igual.
 */
export function DecidirReclamoDialog({ pendiente, onClose, onDecidido }: DecidirReclamoDialogProps) {
  const [motivo, setMotivo] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [abiertoPara, setAbiertoPara] = useState<string | null>(null)
  const [evidenciaPara, setEvidenciaPara] = useState<string | null>(null)
  const [evidencia, setEvidencia] = useState<EvidenciaReclamo | null>(null)
  const [cargaEvidencia, setCargaEvidencia] = useState<"cargando" | "ok" | "error">("cargando")
  const [causa, setCausa] = useState<CausaReclamo | null>(null)
  const [causaTocada, setCausaTocada] = useState(false)
  const [resolucion, setResolucion] = useState<ValorResolucion>(RESOLUCION_INICIAL)
  const [resuelto, setResuelto] = useState<{ tipo: Exclude<TipoResolucion, "REINGRESO">; aviso: AvisoCliente | null } | null>(null)
  // El estado `enviando` llega tarde para un doble clic: acá hay plata y stock.
  const enviandoRef = useRef(false)

  // Cada vez que se abre para otro reclamo o acción, el formulario arranca limpio.
  const clave = pendiente ? `${pendiente.reclamoId}:${pendiente.accion}` : null
  if (clave !== abiertoPara) {
    setAbiertoPara(clave)
    setMotivo("")
    setError(null)
  }

  // La evidencia es del reclamo, no de la acción: pasar de aceptar a rechazar
  // el mismo reclamo la conserva (y el efecto de abajo no vuelve a correr).
  const reclamoId = pendiente?.reclamoId ?? null
  if (reclamoId !== evidenciaPara) {
    setEvidenciaPara(reclamoId)
    setEvidencia(null)
    setCargaEvidencia("cargando")
    setCausa(null)
    setCausaTocada(false)
    setResolucion(RESOLUCION_INICIAL)
    setResuelto(null)
  }

  const esVenta = evidencia?.garantia.origen === "VENTA"
  const { opciones, error: errorOpciones } = useOpcionesResolucion(esVenta && pendiente?.accion === "aceptar" ? reclamoId : null)

  useEffect(() => {
    if (!reclamoId) return
    let vivo = true
    fetch(`/api/garantias/reclamos/${encodeURIComponent(reclamoId)}/evidencia`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((data: unknown) => {
        if (!vivo) return
        if (!esEvidenciaReclamo(data)) throw new Error()
        setEvidencia(data)
        setCausa(data.reclamo.causa)
        setCargaEvidencia("ok")
      })
      .catch(() => {
        if (vivo) setCargaEvidencia("error")
      })
    return () => {
      vivo = false
    }
  }, [reclamoId])

  const cerrar = (abierto: boolean) => {
    if (!abierto && !enviando) onClose()
  }

  if (!pendiente) {
    return <ResponsiveDialog open={false} onOpenChange={cerrar} />
  }

  const { accion } = pendiente
  const rechazo = accion === "rechazar"
  const tipo: TipoResolucion = !rechazo && esVenta ? resolucion.tipo : "REINGRESO"
  const listo = rechazo ? motivo.trim().length > 0 : tipo === "REINGRESO" || resolucionLista(resolucion, opciones)
  const copy = tipo === "REINGRESO" ? COPY[accion] : BOTON_RESOLUCION[tipo]

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!listo || enviandoRef.current) return
    enviandoRef.current = true
    setEnviando(true)
    setError(null)
    try {
      const res = await fetch(`/api/garantias/reclamos/${encodeURIComponent(pendiente.reclamoId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accion,
          ...(rechazo ? { motivo: motivo.trim() } : {}),
          // La causa solo viaja si el ADMIN la cambió: un reclamo viejo se decide sin ella.
          ...(causaTocada && causa ? { causa } : {}),
          ...(tipo !== "REINGRESO" ? { resolucion: cuerpoResolucion(resolucion, opciones) } : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data?.error || "No pudimos guardar la decisión. Probá de nuevo.")
        return
      }
      onDecidido?.({ accion, orden: data?.orden ?? null })
      if (tipo !== "REINGRESO") {
        setResuelto({ tipo, aviso: data?.avisoCliente ?? null })
        return
      }
      onClose()
    } catch {
      setError("No pudimos guardar la decisión. Revisá tu conexión y probá de nuevo.")
    } finally {
      enviandoRef.current = false
      setEnviando(false)
    }
  }

  if (resuelto) {
    return (
      <ResponsiveDialog open onOpenChange={cerrar}>
        <ResponsiveDialogContent>
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>{BOTON_RESOLUCION[resuelto.tipo].listo}</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>El reclamo quedó resuelto.</ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          <div className="space-y-4">
            <StatusBanner tone="success" icon={CheckCircle}>
              {resuelto.tipo === "CAMBIO"
                ? "La unidad salió del stock y la garantía sigue con el mismo vencimiento."
                : "La devolución quedó registrada en la venta."}
            </StatusBanner>
            {resuelto.aviso ? (
              <div className="space-y-1">
                <p className="text-sm font-medium">Mensaje para el cliente</p>
                <p className="rounded-lg bg-muted p-3 text-sm">{resuelto.aviso.texto}</p>
              </div>
            ) : null}
          </div>
          <ResponsiveDialogFooter>
            <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
              Cerrar
            </Button>
            {resuelto.aviso?.whatsappUrl ? (
              <Button asChild className="min-h-11 gap-1.5">
                <a href={resuelto.aviso.whatsappUrl} target="_blank" rel="noopener noreferrer">
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  Avisarle por WhatsApp
                </a>
              </Button>
            ) : null}
          </ResponsiveDialogFooter>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
    )
  }

  return (
    <ResponsiveDialog open onOpenChange={cerrar}>
      <ResponsiveDialogContent className="sm:max-w-5xl">
        <form onSubmit={enviar} className="space-y-4">
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>{COPY[accion].titulo}</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>
              {rechazo
                ? "El motivo queda en el historial del reclamo."
                : esVenta
                  ? "Elegí cómo se resuelve: repararlo, cambiarlo por otro igual o devolverle la plata."
                  : "Se crea una orden de re-ingreso sin cargo, vinculada a la garantía. El reclamo se cierra solo cuando entregues esa orden."}
            </ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          <div className={cn("grid gap-6", evidencia?.ordenOriginal || evidencia?.venta ? "md:grid-cols-2" : "")}>
            <div className="space-y-4">
              <div className="rounded-lg bg-muted p-3 text-sm">
                {pendiente.detalle ? <p className="font-medium">{pendiente.detalle}</p> : null}
                <p className="text-muted-foreground">{pendiente.descripcion}</p>
              </div>
              {cargaEvidencia === "cargando" ? (
                <p className="text-sm text-muted-foreground">Cargando la evidencia…</p>
              ) : null}
              {cargaEvidencia === "error" ? (
                <p className="text-sm text-muted-foreground">
                  No pudimos cargar la evidencia del reclamo. Podés decidir igual.
                </p>
              ) : null}
              {evidencia ? (
                <>
                  <CausaReclamoSelector
                    idBase={`decidir-causa-${evidencia.reclamo.id}`}
                    titulo="Causa del reclamo"
                    valor={causa}
                    onChange={(c) => {
                      setCausa(c)
                      setCausaTocada(true)
                    }}
                    disabled={enviando}
                  />
                  <CoberturaResumen
                    alcance={evidencia.garantia.alcance}
                    exclusiones={evidencia.garantia.exclusiones}
                    origen={evidencia.garantia.origen}
                  />
                  <AvisosCobertura
                    avisos={avisosCobertura({
                      causa,
                      alcance: esAlcanceCubierto(evidencia.garantia.alcance) ? evidencia.garantia.alcance : null,
                    })}
                  />
                  <FotosReclamo fotos={evidencia.fotosReclamo} />
                </>
              ) : null}
            </div>
            {evidencia ? (
              <div className="min-w-0">
                <EvidenciaOriginal evidencia={evidencia} />
              </div>
            ) : null}
          </div>
          {!rechazo && esVenta ? (
            <ResolucionVentaCampos
              valor={resolucion}
              onChange={setResolucion}
              opciones={opciones}
              error={errorOpciones}
              disabled={enviando}
            />
          ) : null}
          {rechazo && (
            <div className="space-y-2">
              <Label htmlFor="reclamo-motivo-rechazo">Motivo del rechazo</Label>
              <Textarea
                id="reclamo-motivo-rechazo"
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder="Por ejemplo: el equipo tiene daño por humedad, que la garantía no cubre."
                rows={3}
                maxLength={1000}
                required
                disabled={enviando}
                aria-describedby="reclamo-motivo-rechazo-ayuda"
              />
              <p id="reclamo-motivo-rechazo-ayuda" className="text-xs text-muted-foreground">
                El cliente va a ver este motivo en el seguimiento de su orden.
              </p>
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
            <Button
              type="submit"
              className="min-h-11"
              variant={rechazo ? "destructive" : "default"}
              disabled={!listo || enviando}
            >
              {enviando ? copy.enviando : copy.boton}
            </Button>
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  )
}
