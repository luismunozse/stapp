"use client"

import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, ArrowRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PrecioEnMoneda } from "@/components/moneda/precio-en-moneda"
import { useMoneda } from "@/hooks/use-moneda"
import { useModal } from "@/contexts/modal-context"
import { decimalesDe } from "@/lib/currency/convert"
import {
  calcularAjuste,
  PORCENTAJE_MAX,
  PORCENTAJE_MIN,
  REDONDEOS_AJUSTE,
  type RedondeoAjuste,
} from "@/lib/servicios/ajuste-precios"
import { quedanBajoCosto, type CampoPrecio } from "@/lib/inventario/ajuste-precios"
import { AroCarga } from "@/components/ui/spinner"

export interface ItemAjustable {
  id: string
  nombre: string
  codigo: string | null
  precioVenta: number
  /** null cuando el rol no ve costos. */
  precioCompra: number | null
  moneda: "USD" | "EUR" | null
}

interface AjustePreciosInventarioDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** "los 3 ítems seleccionados", "los 120 ítems del filtro actual". */
  alcance: string
  /** Trae los ítems a ajustar (los seleccionados, o todos los del filtro). */
  cargar: () => Promise<ItemAjustable[]>
  onAplicado: () => void
}

const ETIQUETA_REDONDEO: Record<RedondeoAjuste, string> = {
  0: "Sin redondear",
  1: "Al entero",
  10: "A múltiplos de 10",
  100: "A múltiplos de 100",
  1000: "A múltiplos de 1.000",
}

/** Filas de la vista previa: con cientos de ítems la lista no se lee. */
const FILAS_VISTA_PREVIA = 100

export function AjustePreciosInventarioDialog({
  open,
  onOpenChange,
  alcance,
  cargar,
  onAplicado,
}: AjustePreciosInventarioDialogProps) {
  const [aplicando, setAplicando] = useState(false)
  return (
    <Dialog open={open} onOpenChange={(o) => !aplicando && onOpenChange(o)}>
      <DialogContent className="sm:max-w-2xl">
        {/* Se desmonta al cerrar: cada apertura arranca sin el porcentaje anterior. */}
        {open && (
          <Contenido
            alcance={alcance}
            cargar={cargar}
            aplicando={aplicando}
            setAplicando={setAplicando}
            onCerrar={() => onOpenChange(false)}
            onAplicado={onAplicado}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

interface ContenidoProps extends Pick<AjustePreciosInventarioDialogProps, "alcance" | "cargar" | "onAplicado"> {
  aplicando: boolean
  setAplicando: (v: boolean) => void
  onCerrar: () => void
}

function Contenido({ alcance, cargar, aplicando, setAplicando, onCerrar, onAplicado }: ContenidoProps) {
  const { config: configMoneda } = useMoneda()
  const { showSuccess } = useModal()
  const redondeoOrg = configMoneda?.redondeoConversion ?? 0
  const [items, setItems] = useState<ItemAjustable[] | null>(null)
  const [errorCarga, setErrorCarga] = useState<string | null>(null)
  const [campo, setCampo] = useState<CampoPrecio>("precioVenta")
  const [porcentajeDraft, setPorcentajeDraft] = useState("")
  const [redondeo, setRedondeo] = useState<RedondeoAjuste>(
    (REDONDEOS_AJUSTE as readonly number[]).includes(redondeoOrg) ? (redondeoOrg as RedondeoAjuste) : 0
  )
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let vigente = true
    cargar()
      .then((lista) => { if (vigente) setItems(lista) })
      .catch((e) => { if (vigente) setErrorCarga(e instanceof Error ? e.message : "No se pudieron cargar los ítems") })
    return () => { vigente = false }
  }, [cargar])

  // Sin permiso de costos no se ofrece ajustar el costo.
  const veCostos = (items ?? []).some((i) => i.precioCompra !== null)
  const porcentaje = Number(porcentajeDraft.replace(",", "."))
  const porcentajeValido =
    porcentajeDraft.trim() !== "" &&
    Number.isFinite(porcentaje) &&
    porcentaje !== 0 &&
    porcentaje >= PORCENTAJE_MIN &&
    porcentaje <= PORCENTAJE_MAX

  const cambios = useMemo(() => {
    if (!porcentajeValido || !items) return []
    return calcularAjuste(
      items.map((i) => ({
        id: i.id,
        precio: (campo === "precioCompra" ? i.precioCompra : i.precioVenta) ?? 0,
        moneda: i.moneda,
      })),
      porcentaje,
      { redondeo, decimalesLocal: decimalesDe(configMoneda?.monedaLocal) }
    )
  }, [items, campo, porcentaje, porcentajeValido, redondeo, configMoneda?.monedaLocal])

  const porId = useMemo(() => new Map((items ?? []).map((i) => [i.id, i])), [items])
  const nuevos = useMemo(() => new Map(cambios.map((c) => [c.id, c.despues])), [cambios])
  const bajoCosto = items ? quedanBajoCosto(items, campo, nuevos) : 0
  const hayDivisa = (items ?? []).some((i) => i.moneda !== null)
  // "3 en ARS y 2 en USD": con monedas mezcladas el porcentaje se aplica en la de cada ítem.
  const mezcla = (() => {
    const cuenta = new Map<string, number>()
    const local = configMoneda?.monedaLocal ?? "moneda local"
    for (const i of items ?? []) cuenta.set(i.moneda ?? local, (cuenta.get(i.moneda ?? local) ?? 0) + 1)
    return cuenta.size < 2 ? null : Array.from(cuenta, ([codigo, n]) => `${n} en ${codigo}`).join(" y ")
  })()

  const aplicar = async () => {
    if (cambios.length === 0) return
    setAplicando(true)
    setError(null)
    try {
      const res = await fetch("/api/inventario/ajuste-precios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: cambios.map((c) => c.id), campo, porcentaje, redondeo }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || "No se pudieron ajustar los precios")
        setAplicando(false)
        return
      }
      setAplicando(false)
      onCerrar()
      onAplicado()
      await showSuccess(
        `${data.actualizados} ${data.actualizados === 1 ? "precio actualizado" : "precios actualizados"}`
      )
    } catch {
      setError("No se pudieron ajustar los precios")
      setAplicando(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Ajustar precios</DialogTitle>
        <DialogDescription>
          Se aplica a {alcance}. Usá un número negativo para bajar precios. Cada cambio queda en el historial de
          precios del ítem.
        </DialogDescription>
      </DialogHeader>

      {errorCarga ? (
        <p className="text-sm text-destructive-text">{errorCarga}</p>
      ) : !items ? (
        <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <AroCarga className="h-4 w-4" /> Cargando ítems…
        </div>
      ) : (
        <>
          <div className="grid min-w-0 gap-3 sm:grid-cols-3">
            <div className="min-w-0">
              <Label className="text-xs">Qué precio</Label>
              <Select value={campo} onValueChange={(v) => setCampo(v as CampoPrecio)}>
                <SelectTrigger aria-label="Qué precio">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="precioVenta">Precio de venta</SelectItem>
                  {veCostos && <SelectItem value="precioCompra">Costo</SelectItem>}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0">
              <Label htmlFor="ajuste-inv-porcentaje" className="text-xs">Porcentaje</Label>
              <div className="relative">
                <Input
                  id="ajuste-inv-porcentaje"
                  inputMode="decimal"
                  placeholder="Ej: 10 o -5"
                  value={porcentajeDraft}
                  onChange={(e) => setPorcentajeDraft(e.target.value)}
                  className="pr-7"
                  autoFocus
                />
                <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">%</span>
              </div>
            </div>
            <div className="min-w-0">
              <Label className="text-xs">Redondeo</Label>
              <Select value={String(redondeo)} onValueChange={(v) => setRedondeo(Number(v) as RedondeoAjuste)}>
                <SelectTrigger aria-label="Redondeo">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REDONDEOS_AJUSTE.map((r) => (
                    <SelectItem key={r} value={String(r)}>{ETIQUETA_REDONDEO[r]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {porcentajeDraft.trim() !== "" && !porcentajeValido && (
            <p className="text-xs text-destructive-text">
              Ingresá un porcentaje distinto de 0, entre {PORCENTAJE_MIN}% y {PORCENTAJE_MAX}%.
            </p>
          )}
          {hayDivisa && (
            <p className="text-xs text-muted-foreground">
              {mezcla ? `${mezcla}: el porcentaje se aplica en la moneda de cada uno. ` : ""}
              Los precios en {configMoneda?.monedaExtranjera ?? "divisa"} no se redondean: quedan con 2 decimales.
            </p>
          )}

          {porcentajeValido && (
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">
                {cambios.length === 0
                  ? "Ningún precio cambia con este ajuste."
                  : `Cambian ${cambios.length} ${cambios.length === 1 ? "precio" : "precios"}`}
              </p>
              {bajoCosto > 0 && (
                <p className="flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {bajoCosto} {bajoCosto === 1 ? "ítem quedaría" : "ítems quedarían"} con el precio de venta por
                  debajo del costo.
                </p>
              )}
              {cambios.length > 0 && (
                <div className="max-h-64 overflow-y-auto rounded-md border divide-y text-sm">
                  {cambios.slice(0, FILAS_VISTA_PREVIA).map((c) => {
                    const it = porId.get(c.id)
                    return (
                      <div key={c.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
                        <span className="min-w-0 truncate">{it?.nombre}</span>
                        <span className="flex items-center gap-1.5 whitespace-nowrap tabular-nums">
                          <span className="text-muted-foreground line-through">
                            <PrecioEnMoneda monto={c.antes} moneda={it?.moneda ?? null} />
                          </span>
                          <ArrowRight className="h-3 w-3 text-muted-foreground" />
                          <span className="font-medium">
                            <PrecioEnMoneda monto={c.despues} moneda={it?.moneda ?? null} />
                          </span>
                        </span>
                      </div>
                    )
                  })}
                  {cambios.length > FILAS_VISTA_PREVIA && (
                    <p className="px-3 py-1.5 text-xs text-muted-foreground">
                      Y {cambios.length - FILAS_VISTA_PREVIA} más.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {error && <p className="text-sm text-destructive-text">{error}</p>}

      <DialogFooter>
        <Button variant="ghost" onClick={onCerrar} disabled={aplicando}>Cancelar</Button>
        <Button onClick={aplicar} disabled={aplicando || cambios.length === 0}>
          {aplicando && <AroCarga className="mr-2 h-4 w-4" />}
          {aplicando ? "Aplicando…" : `Aplicar a ${cambios.length} ${cambios.length === 1 ? "ítem" : "ítems"}`}
        </Button>
      </DialogFooter>
    </>
  )
}
