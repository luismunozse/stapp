"use client"

import { useEffect, useState } from "react"
import { AlertTriangle } from "lucide-react"
import { Label } from "@/components/ui/label"
import { StatusBanner } from "@/components/ui/status-banner"
import { useCurrency } from "@/contexts/currency-context"
import {
  METODOS_REINTEGRO,
  METODO_REINTEGRO_LABELS,
  RESOLUCION_INFO,
  TIPOS_RESOLUCION,
  type MetodoReintegro,
  type OpcionesResolucion,
  type TipoResolucion,
} from "@/lib/garantias/resolucion"
import { cn } from "@/lib/utils"
import { SerieSelect } from "./serie-select"

export interface ValorResolucion {
  tipo: TipoResolucion
  serieFalladaId: string
  serieReemplazoId: string
  metodoReembolso: MetodoReintegro | ""
}

export const RESOLUCION_INICIAL: ValorResolucion = {
  tipo: "REINGRESO",
  serieFalladaId: "",
  serieReemplazoId: "",
  metodoReembolso: "",
}

function esOpciones(v: unknown): v is OpcionesResolucion {
  const o = v as Partial<OpcionesResolucion> | null
  return !!o && typeof o === "object" && !!o.unidad && !!o.cambio && !!o.reintegro && Array.isArray(o.seriesVendidas)
}

/** Las opciones de un reclamo de venta. null mientras carga o si falló. */
export function useOpcionesResolucion(reclamoId: string | null): { opciones: OpcionesResolucion | null; error: boolean } {
  const [estado, setEstado] = useState<{ id: string | null; opciones: OpcionesResolucion | null; error: boolean }>({
    id: null,
    opciones: null,
    error: false,
  })
  useEffect(() => {
    if (!reclamoId) return
    let vivo = true
    fetch(`/api/garantias/reclamos/${encodeURIComponent(reclamoId)}/opciones`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((data: unknown) => {
        if (!esOpciones(data)) throw new Error()
        if (vivo) setEstado({ id: reclamoId, opciones: data, error: false })
      })
      .catch(() => {
        if (vivo) setEstado({ id: reclamoId, opciones: null, error: true })
      })
    return () => {
      vivo = false
    }
  }, [reclamoId])
  // Lo que quedó de otro reclamo no cuenta.
  return estado.id === reclamoId ? estado : { opciones: null, error: false }
}

const pideSerieFallada = (o: OpcionesResolucion) => !o.unidad.serieId && o.seriesVendidas.length > 0

/** ¿Está todo elegido para confirmar? El servidor lo vuelve a validar. */
export function resolucionLista(v: ValorResolucion, o: OpcionesResolucion | null): boolean {
  if (v.tipo === "REINGRESO") return true
  if (!o || o.bloqueo) return false
  if (pideSerieFallada(o) && !v.serieFalladaId) return false
  if (v.tipo === "CAMBIO") return !o.cambio.motivo && (!o.cambio.llevaSerie || v.serieReemplazoId !== "")
  return o.reintegro.reembolso <= 0 || v.metodoReembolso !== ""
}

/** Lo que viaja en el PUT. */
export function cuerpoResolucion(v: ValorResolucion, o: OpcionesResolucion | null) {
  if (v.tipo === "REINGRESO" || !o) return undefined
  return {
    tipo: v.tipo,
    ...(pideSerieFallada(o) ? { serieFalladaId: v.serieFalladaId } : {}),
    ...(v.tipo === "CAMBIO" && o.cambio.llevaSerie ? { serieReemplazoId: v.serieReemplazoId } : {}),
    ...(v.tipo === "REINTEGRO" && o.reintegro.reembolso > 0 && v.metodoReembolso
      ? { metodoReembolso: v.metodoReembolso }
      : {}),
  }
}

interface Props {
  valor: ValorResolucion
  onChange: (v: ValorResolucion) => void
  opciones: OpcionesResolucion | null
  error: boolean
  disabled?: boolean
}

/** Cómo se resuelve un reclamo de venta: re-ingreso, cambio por otro igual o reintegro (445). */
export function ResolucionVentaCampos({ valor, onChange, opciones, error, disabled }: Props) {
  const { formatPrice } = useCurrency()
  const unidades = opciones?.unidad.cantidad ?? 1

  const motivoNo = (t: TipoResolucion): string | null => {
    if (t === "REINGRESO") return null
    if (error) return "No pudimos cargar esta opción."
    if (!opciones) return "Cargando…"
    return opciones.bloqueo ?? (t === "CAMBIO" ? opciones.cambio.motivo : null)
  }

  return (
    <div className="space-y-4">
      <fieldset className="space-y-2" disabled={disabled}>
        <legend className="text-sm font-medium">¿Cómo lo resolvés?</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {TIPOS_RESOLUCION.map((t) => {
            const no = motivoNo(t)
            const elegida = valor.tipo === t
            return (
              <label
                key={t}
                htmlFor={`resolucion-${t}`}
                className={cn(
                  "flex min-h-11 items-start gap-2 rounded-lg border p-3 text-sm",
                  elegida ? "border-primary bg-primary/5" : "border-border",
                  no ? "cursor-not-allowed text-muted-foreground" : "cursor-pointer"
                )}
              >
                <input
                  id={`resolucion-${t}`}
                  type="radio"
                  name="reclamo-resolucion"
                  value={t}
                  checked={elegida}
                  disabled={no !== null}
                  onChange={() => onChange({ ...valor, tipo: t })}
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-medium">{RESOLUCION_INFO[t].label}</span>
                  <span className="block text-xs text-muted-foreground">{no ?? RESOLUCION_INFO[t].ayuda}</span>
                </span>
              </label>
            )
          })}
        </div>
      </fieldset>

      {opciones && valor.tipo !== "REINGRESO" ? (
        <div className="space-y-4 rounded-lg border p-3">
          {pideSerieFallada(opciones) ? (
            <SerieSelect
              id="resolucion-serie-fallada"
              label="Unidad que falló"
              series={opciones.seriesVendidas}
              valor={valor.serieFalladaId}
              onChange={(id) => onChange({ ...valor, serieFalladaId: id })}
              disabled={disabled}
            />
          ) : (
            <p className="text-sm">
              <span className="text-muted-foreground">Unidad que falló: </span>
              {opciones.unidad.numeroSerie
                ? `serie ${opciones.unidad.numeroSerie}`
                : unidades === 1
                  ? "1 unidad"
                  : `${unidades} unidades`}
            </p>
          )}

          {valor.tipo === "CAMBIO" ? (
            <>
              {opciones.cambio.llevaSerie ? (
                <SerieSelect
                  id="resolucion-serie-reemplazo"
                  label="Unidad que entregás"
                  series={opciones.cambio.series}
                  valor={valor.serieReemplazoId}
                  onChange={(id) => onChange({ ...valor, serieReemplazoId: id })}
                  disabled={disabled}
                />
              ) : null}
              <p className="text-sm text-muted-foreground">
                {unidades === 1 ? "Sale 1 unidad" : `Salen ${unidades} unidades`} del stock (hay {opciones.cambio.disponible}). No
                cuenta como venta ni pasa por la caja.
              </p>
            </>
          ) : (
            <>
              <dl className="space-y-1 text-sm">
                {opciones.reintegro.aplicadoDeuda > 0 ? (
                  <>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">Valor de lo devuelto</dt>
                      <dd>{formatPrice(opciones.reintegro.valor)}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">Se descuenta del saldo pendiente</dt>
                      <dd>-{formatPrice(opciones.reintegro.aplicadoDeuda)}</dd>
                    </div>
                  </>
                ) : null}
                <div className="flex justify-between gap-3 font-semibold">
                  <dt>Le devolvés</dt>
                  <dd>{formatPrice(opciones.reintegro.reembolso)}</dd>
                </div>
              </dl>
              {opciones.reintegro.reembolso > 0 ? (
                <div className="space-y-2">
                  <Label htmlFor="resolucion-metodo">¿Cómo se la devolvés?</Label>
                  <select
                    id="resolucion-metodo"
                    value={valor.metodoReembolso}
                    onChange={(e) => onChange({ ...valor, metodoReembolso: e.target.value as MetodoReintegro | "" })}
                    disabled={disabled}
                    required
                    className="flex min-h-11 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
                  >
                    <option value="">Elegí un medio</option>
                    {METODOS_REINTEGRO.filter((m) => m !== "CUENTA_CORRIENTE" || opciones.reintegro.tieneCliente).map((m) => (
                      <option key={m} value={m}>
                        {METODO_REINTEGRO_LABELS[m]}
                      </option>
                    ))}
                  </select>
                  {valor.metodoReembolso === "EFECTIVO" ? (
                    <p className="text-xs text-muted-foreground">Se registra como egreso en la caja.</p>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
          <StatusBanner tone="warning" icon={AlertTriangle}>
            Se resuelve en el acto y no se puede deshacer desde acá.
          </StatusBanner>
        </div>
      ) : null}
    </div>
  )
}
