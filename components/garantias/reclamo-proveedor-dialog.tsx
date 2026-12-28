"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Pencil, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DatePicker } from "@/components/ui/date-picker"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { MoneyInput } from "@/components/ui/money-input"
import { Textarea } from "@/components/ui/textarea"
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/ui/responsive-dialog"
import { useCurrency } from "@/contexts/currency-context"
import {
  ESTADOS_RMA,
  ESTADO_RMA_INFO,
  recuperaMonto,
  rmaRespondido,
  type EstadoRma,
  type RespuestaRma,
  type RmaApi,
} from "@/lib/garantias/rma"

const SELECT =
  "flex min-h-11 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
const A_MANO = "a-mano"

const diaCorto = (d: string) => d.split("-").reverse().join("/")

interface Formulario {
  /** null = uno nuevo. */
  id: string | null
  clave: string
  sugerencia: string
  descripcion: string
  proveedorId: string
  estado: EstadoRma
  montoReclamado: number | null
  montoRecuperado: number | null
  fechaEnvio: string
  fechaRespuesta: string
  notas: string
}

const nuevo = (): Formulario => ({
  id: null,
  clave: crypto.randomUUID(),
  sugerencia: "",
  descripcion: "",
  proveedorId: "",
  estado: "PENDIENTE",
  montoReclamado: null,
  montoRecuperado: null,
  fechaEnvio: "",
  fechaRespuesta: "",
  notas: "",
})

const desdeRma = (r: RmaApi): Formulario => ({
  id: r.id,
  clave: "",
  sugerencia: A_MANO,
  descripcion: r.descripcion,
  proveedorId: r.proveedorId ?? "",
  estado: r.estado,
  montoReclamado: r.montoReclamado,
  montoRecuperado: recuperaMonto(r.estado) ? r.montoRecuperado : null,
  fechaEnvio: r.fechaEnvio ?? "",
  fechaRespuesta: r.fechaRespuesta ?? "",
  notas: r.notas ?? "",
})

export interface ReclamoProveedorDialogProps {
  reclamoId: string
  /** De qué se trata: equipo, orden o venta. */
  detalle?: string
  onClose: () => void
  onGuardado?: () => void
}

/** Lo que se le reclama al proveedor por una pieza que falló en garantía (446, solo ADMIN). */
export function ReclamoProveedorDialog({ reclamoId, detalle, onClose, onGuardado }: ReclamoProveedorDialogProps) {
  const { formatPrice } = useCurrency()
  const [datos, setDatos] = useState<RespuestaRma | null>(null)
  const [errorCarga, setErrorCarga] = useState(false)
  const [form, setForm] = useState<Formulario | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)
  const guardandoRef = useRef(false)
  const base = `/api/garantias/reclamos/${encodeURIComponent(reclamoId)}/proveedor`

  const cargar = useCallback(async () => {
    try {
      const res = await fetch(base)
      if (!res.ok) throw new Error()
      const data = (await res.json()) as RespuestaRma
      setDatos(data)
      setErrorCarga(false)
      return data
    } catch {
      setErrorCarga(true)
      return null
    }
  }, [base])

  useEffect(() => {
    let vivo = true
    void cargar().then((d) => {
      // Sin ninguno cargado, se va directo al formulario.
      if (vivo && d && d.reclamos.length === 0) setForm(nuevo())
    })
    return () => {
      vivo = false
    }
  }, [cargar])

  const cambiar = (c: Partial<Formulario>) => setForm((f) => (f ? { ...f, ...c } : f))

  const elegirSugerencia = (clave: string) => {
    const s = datos?.sugerencias.find((x) => x.clave === clave)
    cambiar(
      s
        ? { sugerencia: clave, descripcion: s.descripcion, proveedorId: s.proveedorId ?? "", montoReclamado: s.costo }
        : { sugerencia: clave, descripcion: "", montoReclamado: null }
    )
  }

  // "Lo reemplazó" vale, en principio, lo que costó la pieza.
  const elegirEstado = (estado: EstadoRma) =>
    setForm((f) =>
      f
        ? {
            ...f,
            estado,
            montoRecuperado: estado === "REEMPLAZADO" && f.montoRecuperado === null ? f.montoReclamado : f.montoRecuperado,
          }
        : f
    )

  const listo =
    !!form && form.descripcion.trim() !== "" && form.proveedorId !== "" && (!recuperaMonto(form.estado) || form.montoRecuperado !== null)

  async function guardar() {
    if (!form || !listo || guardandoRef.current) return
    guardandoRef.current = true
    setGuardando(true)
    setError(null)
    try {
      const s = datos?.sugerencias.find((x) => x.clave === form.sugerencia)
      const res = await fetch(form.id ? `${base}/${encodeURIComponent(form.id)}` : base, {
        method: form.id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proveedorId: form.proveedorId,
          descripcion: form.descripcion.trim(),
          estado: form.estado,
          montoReclamado: form.montoReclamado,
          montoRecuperado: recuperaMonto(form.estado) ? form.montoRecuperado : null,
          fechaEnvio: form.estado === "PENDIENTE" ? null : form.fechaEnvio || null,
          fechaRespuesta: rmaRespondido(form.estado) ? form.fechaRespuesta || null : null,
          notas: form.notas.trim() || null,
          ...(form.id ? {} : { clave: form.clave, inventarioId: s?.inventarioId ?? null, serieId: s?.serieId ?? null }),
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || "No pudimos guardar el reclamo al proveedor.")
      toast.success("Reclamo al proveedor guardado")
      setForm(null)
      onGuardado?.()
      await cargar()
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos guardar el reclamo al proveedor.")
    } finally {
      guardandoRef.current = false
      setGuardando(false)
    }
  }

  async function borrar(r: RmaApi) {
    if (guardandoRef.current) return
    guardandoRef.current = true
    setGuardando(true)
    try {
      const res = await fetch(`${base}/${encodeURIComponent(r.id)}`, { method: "DELETE" })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || "No pudimos borrarlo.")
      onGuardado?.()
      await cargar()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No pudimos borrarlo.")
    } finally {
      guardandoRef.current = false
      setGuardando(false)
    }
  }

  const reclamos = datos?.reclamos ?? []

  return (
    <ResponsiveDialog open onOpenChange={(abierto) => !abierto && !guardando && onClose()}>
      <ResponsiveDialogContent className="sm:max-w-xl">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>Reclamo al proveedor</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>
            {detalle ? `${detalle}. ` : ""}Anotá qué le reclamaste y qué te devolvió. No mueve el stock ni la cuenta del proveedor.
          </ResponsiveDialogDescription>
        </ResponsiveDialogHeader>

        {errorCarga && !datos ? (
          <div className="space-y-2 text-sm">
            <p role="alert" className="text-destructive-text">No pudimos cargar los reclamos al proveedor.</p>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => void cargar()}>
              Reintentar
            </Button>
          </div>
        ) : !datos ? (
          <p role="status" className="text-sm text-muted-foreground">Cargando…</p>
        ) : form ? (
          <div className="space-y-4">
            {form.id ? null : (
              <div className="space-y-2">
                <Label htmlFor="rma-pieza">¿Qué le reclamás?</Label>
                <select
                  id="rma-pieza"
                  value={form.sugerencia}
                  onChange={(e) => elegirSugerencia(e.target.value)}
                  disabled={guardando}
                  className={SELECT}
                >
                  <option value="">Elegí una pieza</option>
                  {datos.sugerencias.map((s) => (
                    <option key={s.clave} value={s.clave}>
                      {s.descripcion}
                    </option>
                  ))}
                  <option value={A_MANO}>Otra, la escribo yo</option>
                </select>
              </div>
            )}
            {form.sugerencia === A_MANO ? (
              <div className="space-y-2">
                <Label htmlFor="rma-descripcion">Pieza o producto</Label>
                <Input
                  id="rma-descripcion"
                  value={form.descripcion}
                  maxLength={300}
                  onChange={(e) => cambiar({ descripcion: e.target.value })}
                  disabled={guardando}
                />
              </div>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="rma-proveedor">Proveedor</Label>
                <select
                  id="rma-proveedor"
                  value={form.proveedorId}
                  onChange={(e) => cambiar({ proveedorId: e.target.value })}
                  disabled={guardando}
                  className={SELECT}
                >
                  <option value="">Elegí un proveedor</option>
                  {/* Uno archivado no está en la lista, pero el reclamo sigue siendo suyo. */}
                  {form.id && form.proveedorId && !datos.proveedores.some((p) => p.id === form.proveedorId) ? (
                    <option value={form.proveedorId}>{reclamos.find((r) => r.id === form.id)?.proveedor}</option>
                  ) : null}
                  {datos.proveedores.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nombre}
                    </option>
                  ))}
                </select>
                {datos.proveedores.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Todavía no cargaste proveedores. Agregalos en Proveedores.</p>
                ) : null}
              </div>
              <div className="space-y-2">
                <Label htmlFor="rma-reclamado">Costo de la pieza</Label>
                <MoneyInput
                  id="rma-reclamado"
                  value={form.montoReclamado}
                  onValueChange={(v) => cambiar({ montoReclamado: v })}
                  disabled={guardando}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="rma-estado">Estado</Label>
                <select
                  id="rma-estado"
                  value={form.estado}
                  onChange={(e) => elegirEstado(e.target.value as EstadoRma)}
                  disabled={guardando}
                  className={SELECT}
                >
                  {ESTADOS_RMA.map((e) => (
                    <option key={e} value={e}>
                      {ESTADO_RMA_INFO[e].label}
                    </option>
                  ))}
                </select>
              </div>
              {recuperaMonto(form.estado) ? (
                <div className="space-y-2">
                  <Label htmlFor="rma-recuperado">Monto recuperado</Label>
                  <MoneyInput
                    id="rma-recuperado"
                    value={form.montoRecuperado}
                    onValueChange={(v) => cambiar({ montoRecuperado: v })}
                    disabled={guardando}
                  />
                </div>
              ) : null}
              {form.estado !== "PENDIENTE" ? (
                <div className="space-y-2">
                  <Label htmlFor="rma-envio">Fecha de envío</Label>
                  <DatePicker id="rma-envio" value={form.fechaEnvio} onChange={(d) => cambiar({ fechaEnvio: d || "" })} placeholder="Hoy" />
                </div>
              ) : null}
              {rmaRespondido(form.estado) ? (
                <div className="space-y-2">
                  <Label htmlFor="rma-respuesta">Fecha de respuesta</Label>
                  <DatePicker
                    id="rma-respuesta"
                    value={form.fechaRespuesta}
                    min={form.fechaEnvio || undefined}
                    onChange={(d) => cambiar({ fechaRespuesta: d || "" })}
                    placeholder="Hoy"
                  />
                </div>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor="rma-notas">Notas (opcional)</Label>
              <Textarea
                id="rma-notas"
                rows={2}
                maxLength={1000}
                value={form.notas}
                onChange={(e) => cambiar({ notas: e.target.value })}
                disabled={guardando}
              />
            </div>
            {error ? <p role="alert" className="text-sm text-destructive-text">{error}</p> : null}
          </div>
        ) : (
          <div className="space-y-3">
            <ul className="space-y-3">
              {reclamos.map((r) => (
                <li key={r.id} className="space-y-1 rounded-lg border p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{r.descripcion}</span>
                    <Badge variant={ESTADO_RMA_INFO[r.estado].badge}>{ESTADO_RMA_INFO[r.estado].label}</Badge>
                  </div>
                  <p className="text-muted-foreground">
                    {r.proveedor}
                    {r.montoReclamado !== null ? ` · Costo ${formatPrice(r.montoReclamado)}` : ""}
                    {recuperaMonto(r.estado) ? ` · Recuperado ${formatPrice(r.montoRecuperado)}` : ""}
                  </p>
                  {r.fechaEnvio ? (
                    <p className="text-xs text-muted-foreground">
                      Enviado el {diaCorto(r.fechaEnvio)}
                      {r.fechaRespuesta ? ` · Respondió el ${diaCorto(r.fechaRespuesta)}` : ""}
                    </p>
                  ) : null}
                  {r.notas ? <p className="text-xs text-muted-foreground">{r.notas}</p> : null}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="min-h-11 gap-1.5"
                      disabled={guardando}
                      onClick={() => {
                        setError(null)
                        setForm(desdeRma(r))
                      }}
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                      Actualizar
                    </Button>
                    {r.estado === "PENDIENTE" ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="min-h-11 gap-1.5 text-destructive-text"
                        disabled={guardando}
                        onClick={() => void borrar(r)}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        Borrar
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 gap-1.5"
              disabled={guardando}
              onClick={() => {
                setError(null)
                setForm(nuevo())
              }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Reclamar otra pieza
            </Button>
          </div>
        )}

        <ResponsiveDialogFooter>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={guardando}
            onClick={() => (form && reclamos.length > 0 ? setForm(null) : onClose())}
          >
            {form && reclamos.length > 0 ? "Volver" : form ? "Cancelar" : "Cerrar"}
          </Button>
          {form ? (
            <Button type="button" className="min-h-11" disabled={!listo || guardando} onClick={() => void guardar()}>
              {guardando ? "Guardando…" : "Guardar"}
            </Button>
          ) : null}
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  )
}
