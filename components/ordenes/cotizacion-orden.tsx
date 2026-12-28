"use client"

/**
 * Multimoneda S6/S7: la cotización de una orden o de un presupuesto y "Cambiar cotización"
 * (REQ-4.5, REQ-5.3). Se muestra solo si el documento tiene líneas en divisa.
 */
import { useEffect, useState } from "react"
import { ArrowLeftRight } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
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
import { useCurrency } from "@/contexts/currency-context"
import { etiquetaFuente } from "@/lib/currency/catalogo"
import type { FuenteTipoCambio } from "@/lib/currency/config-moneda"
import { formatDivisa } from "@/lib/currency/formato-divisa"
import { normalizarNumeroAR } from "@/lib/currency/numero-ar"
import { AroCarga } from "@/components/ui/spinner"

interface VistaPrevia {
  moneda: "USD" | "EUR"
  tipoCambioAnterior: number | null
  tipoCambio: number
  fuente: string
  subtotalDivisaAnterior: number
  subtotalDivisaNuevo: number
  diferencia: number
  /** Solo en presupuestos: el total del documento, con descuentos e IVA. */
  totalAnterior?: number
  totalNuevo?: number
  lineas: Array<{ id: string; tabla?: string; nombre: string; cantidad: number; precioOrigen: number; precioLocal: number; precioLocalNuevo: number }>
}

interface CotizacionOrdenProps {
  ordenId: string
  tipoCambio: number | null
  fuente: string | null
  monedaExtranjera: "USD" | "EUR" | null
  /** La orden admite cambiar la cotización (no está cerrada ni cobrada por completo). */
  puedeCambiar: boolean
  onCambiada: () => void | Promise<void>
}

function nombreFuente(f: string | null): string {
  if (!f) return ""
  return etiquetaFuente(f as FuenteTipoCambio) ?? f
}

export function CotizacionOrden({ ordenId, tipoCambio, fuente, monedaExtranjera, puedeCambiar, onCambiada }: CotizacionOrdenProps) {
  const { formatPrice } = useCurrency()
  const [abierto, setAbierto] = useState(false)
  if (tipoCambio == null) return null

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
      <ArrowLeftRight className="h-4 w-4 shrink-0 text-muted-foreground" />
      <span className="text-muted-foreground">Cotización de la orden:</span>
      <span className="font-medium">
        {monedaExtranjera ?? "Divisa"} {formatPrice(tipoCambio)}
        {fuente ? ` · ${nombreFuente(fuente)}` : ""}
      </span>
      {puedeCambiar && (
        <Button size="sm" variant="outline" className="ml-auto" onClick={() => setAbierto(true)}>
          Cambiar cotización
        </Button>
      )}
      {abierto && (
        <CambiarCotizacionDialog
          url={`/api/ordenes/${ordenId}/cotizacion-cambio`}
          onClose={() => setAbierto(false)}
          onCambiada={async () => {
            setAbierto(false)
            await onCambiada()
          }}
        />
      )}
    </div>
  )
}

interface CambiarCotizacionDialogProps {
  /** Ruta "cotizacion-cambio" del documento. */
  url: string
  descripcion?: string
  onClose: () => void
  onCambiada: () => void | Promise<void>
}

export function CambiarCotizacionDialog({
  url,
  descripcion = "Se recalculan las líneas en divisa desde su precio original. Lo ya cobrado no cambia: cambia el saldo.",
  onClose,
  onCambiada,
}: CambiarCotizacionDialogProps) {
  const { formatPrice } = useCurrency()
  const [modo, setModo] = useState<"HOY" | "MANUAL">("HOY")
  const [manual, setManual] = useState("")
  const [motivo, setMotivo] = useState("")
  const [vista, setVista] = useState<VistaPrevia | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cargando, setCargando] = useState(false)
  const [guardando, setGuardando] = useState(false)

  const numero = Number(normalizarNumeroAR(manual))
  const valorManual = manual.trim() && Number.isFinite(numero) ? numero : null

  // Vista previa: se pide al abrir y cada vez que cambia el modo o el valor manual.
  useEffect(() => {
    if (modo === "MANUAL" && !(valorManual != null && valorManual > 0)) {
      setVista(null)
      setError(null)
      return
    }
    let vigente = true
    const t = setTimeout(async () => {
      setCargando(true)
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ modo, vistaPrevia: true, ...(modo === "MANUAL" ? { tipoCambio: valorManual } : {}) }),
        })
        const json = await res.json().catch(() => ({}))
        if (!vigente) return
        if (!res.ok) {
          setVista(null)
          setError(json.error || "No se pudo calcular la vista previa")
        } else {
          setVista(json)
          setError(null)
        }
      } finally {
        if (vigente) setCargando(false)
      }
    }, modo === "MANUAL" ? 350 : 0)
    return () => {
      vigente = false
      clearTimeout(t)
    }
  }, [url, modo, valorManual])

  const confirmar = async () => {
    if (!vista) return
    if (modo === "MANUAL" && !motivo.trim()) {
      setError("Indicá el motivo de la cotización manual.")
      return
    }
    setGuardando(true)
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modo,
          ...(modo === "MANUAL" ? { tipoCambio: vista.tipoCambio, motivo: motivo.trim() } : {}),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || "No se pudo cambiar la cotización")
        return
      }
      toast.success(`Cotización cambiada a ${formatPrice(vista.tipoCambio)}`)
      await onCambiada()
    } finally {
      setGuardando(false)
    }
  }

  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent className="sm:max-w-lg">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>Cambiar cotización</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>
            {descripcion}
          </ResponsiveDialogDescription>
        </ResponsiveDialogHeader>

        <div className="space-y-4">
          <div className="inline-flex rounded-lg border bg-muted p-0.5">
            {(["HOY", "MANUAL"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setModo(m)}
                className={`px-3 py-1.5 text-sm rounded-md transition-colors ${
                  modo === m ? "bg-background shadow-sm font-medium" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {m === "HOY" ? "La de hoy" : "Valor manual"}
              </button>
            ))}
          </div>

          {modo === "MANUAL" && (
            <div className="grid gap-3">
              <div>
                <Label htmlFor="cotizacion-manual" className="text-xs">Cotización</Label>
                <Input
                  id="cotizacion-manual"
                  inputMode="decimal"
                  placeholder="Ej: 1.750"
                  value={manual}
                  onChange={(e) => setManual(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="cotizacion-motivo" className="text-xs">Motivo</Label>
                <Textarea
                  id="cotizacion-motivo"
                  rows={2}
                  maxLength={300}
                  placeholder="Ej: precio pactado con el cliente"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                />
              </div>
            </div>
          )}

          {cargando && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <AroCarga className="h-4 w-4" /> Calculando…
            </p>
          )}

          {vista && !cargando && (
            <div className="space-y-2 rounded-lg border p-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Cotización</span>
                <span>
                  {vista.tipoCambioAnterior != null ? `${formatPrice(vista.tipoCambioAnterior)} → ` : ""}
                  <strong>{formatPrice(vista.tipoCambio)}</strong>
                </span>
              </div>
              <ul className="space-y-1">
                {vista.lineas.map((l) => (
                  <li key={`${l.tabla ?? "linea"}-${l.id}`} className="flex justify-between gap-3 text-xs">
                    <span className="truncate">
                      {l.cantidad} × {l.nombre} <span className="text-muted-foreground">({formatDivisa(l.precioOrigen, vista.moneda)})</span>
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {formatPrice(l.cantidad * l.precioLocal)} → {formatPrice(l.cantidad * l.precioLocalNuevo)}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="flex justify-between border-t pt-2 font-medium">
                <span>Líneas en divisa</span>
                <span className="tabular-nums">
                  {formatPrice(vista.subtotalDivisaAnterior)} → {formatPrice(vista.subtotalDivisaNuevo)}
                </span>
              </div>
              {vista.totalAnterior != null && vista.totalNuevo != null ? (
                <div className="flex justify-between font-medium">
                  <span>Total del presupuesto</span>
                  <span className="tabular-nums">
                    {formatPrice(vista.totalAnterior)} → {formatPrice(vista.totalNuevo)}
                  </span>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {vista.diferencia === 0
                    ? "El total no cambia."
                    : `El total de la orden ${vista.diferencia > 0 ? "sube" : "baja"} ${formatPrice(Math.abs(vista.diferencia))}, salvo que se haya fijado a mano.`}
                </p>
              )}
            </div>
          )}

          {error && (
            <p role="alert" className="text-sm text-destructive-text">
              {error}
            </p>
          )}
        </div>

        <ResponsiveDialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={guardando}>
            Cancelar
          </Button>
          <Button onClick={confirmar} disabled={!vista || cargando || guardando || (modo === "MANUAL" && !motivo.trim())}>
            {guardando && <AroCarga className="mr-2 h-4 w-4" />}
            Aplicar
          </Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  )
}
