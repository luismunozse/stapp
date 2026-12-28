"use client"

import { useState, useEffect, useRef } from "react"
import Link from "next/link"
import { Input } from "@/components/ui/input"
import { MoneyInput } from "@/components/ui/money-input"
import { parseMoneyInput, parseCantidad } from "@/lib/parse-money"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { AlertTriangle, ArrowLeftRight, Trash2, Percent, DollarSign, Package, X } from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { useModal } from "@/contexts/modal-context"
import { motivoBloqueoDivisa, type CotizacionLineaNueva } from "@/components/ordenes/divisa-orden"
import { convertirALocal, type MonedaExtranjera } from "@/lib/currency/convert"
import { formatDivisa } from "@/lib/currency/formato-divisa"
import { mensajeNoVendible } from "@/lib/currency/venta-divisa"
import { claseDeRenglon } from "@/lib/reportes/clasificacion-ingresos"
import { coincideBusqueda, leerVariantes, nombreConVariante } from "@/lib/servicios/variantes"
import { cn } from "@/lib/utils"
import type { CampoFaltante } from "./items-incompletos"

const UNIDADES = [
  { value: "Unidad", label: "Unidad" },
  { value: "Hora", label: "Hora" },
  { value: "Servicio", label: "Servicio" },
  { value: "Pieza", label: "Pieza" },
  { value: "Kit", label: "Kit" },
  { value: "Metro", label: "Metro" },
]

interface ItemRowProps {
  item: {
    descripcion: string
    cantidad: number
    precioUnitario: number
    costoUnitario?: number | null
    unidad?: string
    descuentoTipo?: string
    descuentoValor?: number
    inventarioId?: string | null
    servicioId?: string | null
    tipoRepuesto?: string
    clase?: string | null
    precioCompra?: number | null
    /** Línea en divisa: se edita precioOrigen; precioUnitario ya viene convertido a moneda local. */
    moneda?: MonedaExtranjera | null
    precioOrigen?: number | null
  }
  index: number
  onUpdate: (index: number, field: string, value: string | number | null) => void
  onRemove: (index: number) => void
  disabled?: boolean
  showTipoRepuesto?: boolean
  /** Cost/margin data is ADMIN-only. Defaults to hidden (fail-closed). */
  mostrarCostos?: boolean
  /** Cotización con la que se convierten las líneas en divisa del presupuesto. */
  cotizacion?: CotizacionLineaNueva
  /** Qué falta completar, después de intentar guardar. */
  faltantes?: CampoFaltante[]
  /** Id del aviso que lo explica. */
  avisoId?: string
}

const CLASE_RESULTADO =
  "w-full text-left px-3 py-2 text-sm hover:bg-accent disabled:cursor-not-allowed disabled:opacity-70 disabled:hover:bg-transparent"

const SIN_COTIZACION: CotizacionLineaNueva = {
  habilitada: false,
  monedaExtranjera: null,
  tipoCambio: null,
  deLaOrden: false,
  unidad: 0,
}

const TIPO_REPUESTO_OPTIONS = [
  { value: "NO_APLICA", label: "No aplica" },
  { value: "ORIGINAL", label: "Original" },
  { value: "ALTERNATIVO", label: "Alternativo" },
  { value: "RECICLADO", label: "Reciclado" },
]

/** Costo de compra de un resultado de inventario, o null si el producto no
 *  tiene uno cargado (o el rol no puede verlo: la búsqueda lo devuelve nulo). */
function costoDeInventario(inv: { precioCompra?: number | string | null }): number | null {
  if (inv.precioCompra === null || inv.precioCompra === undefined || inv.precioCompra === "") return null
  const costo = Number(inv.precioCompra)
  return Number.isFinite(costo) ? costo : null
}

export function calcItemNeto(item: { cantidad: number; precioUnitario: number; descuentoTipo?: string; descuentoValor?: number }) {
  const bruto = item.cantidad * item.precioUnitario
  const dv = item.descuentoValor || 0
  if (dv <= 0) return bruto
  if (item.descuentoTipo === "fijo") return Math.max(0, bruto - dv)
  return Math.max(0, bruto * (1 - dv / 100))
}

export function ItemRow({ item, index, onUpdate, onRemove, disabled, showTipoRepuesto, mostrarCostos, cotizacion = SIN_COTIZACION, faltantes, avisoId }: ItemRowProps) {
  const { formatPrice, ingresosSoloServicios } = useCurrency()
  const { confirm } = useModal()
  const falta = (campo: CampoFaltante) =>
    faltantes?.includes(campo) ? { "aria-invalid": true, "aria-describedby": avisoId } : {}
  const bordeFalta = (campo: CampoFaltante) => (faltantes?.includes(campo) ? "border-destructive" : undefined)
  const bruto = item.cantidad * item.precioUnitario
  const neto = calcItemNeto(item)
  const [invSearch, setInvSearch] = useState("")
  const [invResults, setInvResults] = useState<any[]>([])
  const [showInvSearch, setShowInvSearch] = useState(false)
  /** Por qué la lista está vacía: sin esto, una falla y "no hay nada" se veían igual. */
  const [avisoBusqueda, setAvisoBusqueda] = useState<string | null>(null)
  const searchRef = useRef<HTMLDivElement>(null)

  // Local string state for numeric fields so the user can clear & retype freely.
  // The numeric value pushed to onUpdate (and thus to totals) is unchanged.
  const [cantidadStr, setCantidadStr] = useState(item.cantidad ? String(item.cantidad) : "")
  // En una línea en divisa el precio que se escribe es el de la divisa.
  const precioEditable = item.moneda ? item.precioOrigen ?? 0 : item.precioUnitario
  const [precioStr, setPrecioStr] = useState(precioEditable ? String(precioEditable) : "")
  const [descuentoStr, setDescuentoStr] = useState(item.descuentoValor ? String(item.descuentoValor) : "")

  // Sync local strings when the prop changes from outside (e.g. selecting an
  // inventory item sets precioUnitario, or applying a template). Avoid clobbering
  // an in-progress edit when the parsed number already matches the prop.
  useEffect(() => {
    if ((parseCantidad(cantidadStr) ?? 0) !== (item.cantidad || 0)) {
      setCantidadStr(item.cantidad ? String(item.cantidad) : "")
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.cantidad])
  useEffect(() => {
    if ((parseMoneyInput(precioStr) || 0) !== (precioEditable || 0)) {
      setPrecioStr(precioEditable ? String(precioEditable) : "")
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [precioEditable])
  useEffect(() => {
    if ((parseMoneyInput(descuentoStr) || 0) !== (item.descuentoValor || 0)) {
      setDescuentoStr(item.descuentoValor ? String(item.descuentoValor) : "")
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.descuentoValor])

  useEffect(() => {
    setAvisoBusqueda(null)
    if (!invSearch || invSearch.length < 2) { setInvResults([]); return }
    let vigente = true
    const t = setTimeout(async () => {
      const q = encodeURIComponent(invSearch)
      // Los dos catalogos de lo que el taller vende: productos y servicios.
      // Fallan por separado: que el inventario no responda no debe esconder los servicios.
      const [productos, servicios] = await Promise.all([
        fetch(`/api/inventario/search?q=${q}&limit=5&includeZeroStock=true`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch(`/api/servicios?buscar=${q}`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ])
      if (!vigente) return
      const encontrados = [
        ...(Array.isArray(productos) ? productos : []).map((p: any) => ({ ...p, tipo: "PRODUCTO" })),
        ...resultadosDeServicios((servicios?.servicios ?? []) as any[], invSearch),
      ]
      setInvResults(encontrados)
      if (encontrados.length === 0) {
        setAvisoBusqueda(
          productos === null || servicios === null
            ? "No pudimos buscar. Probá de nuevo o escribí el ítem a mano."
            : `Nada coincide con "${invSearch}".`,
        )
      }
    }, 300)
    return () => { vigente = false; clearTimeout(t) }
  }, [invSearch])

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setShowInvSearch(false)
      }
    }
    document.addEventListener("mousedown", handleClick)
    return () => document.removeEventListener("mousedown", handleClick)
  }, [])

  // Motivo por el que la línea en divisa no se puede convertir (función apagada, otra divisa, sin cotización).
  const motivoLinea = motivoBloqueoDivisa(item.moneda, cotizacion)

  const cambiarPrecio = (texto: string) => {
    setPrecioStr(texto)
    onUpdate(index, item.moneda ? "precioOrigen" : "precioUnitario", parseMoneyInput(texto) || 0)
  }

  /** Línea sin vínculo: el número cargado era de la otra moneda, así que se vuelve a escribir. */
  const cambiarMoneda = (moneda: MonedaExtranjera | null) => {
    if ((item.moneda ?? null) === moneda) return
    setPrecioStr("")
    onUpdate(index, "moneda", moneda)
    onUpdate(index, "precioOrigen", moneda ? 0 : null)
    onUpdate(index, "precioUnitario", 0)
  }

  /** Moneda y precio de lo elegido en el buscador. En moneda local no agrega nada a lo de siempre. */
  const fijarPrecioDeCatalogo = (precio: number, moneda: MonedaExtranjera | null | undefined) => {
    if (moneda) {
      onUpdate(index, "moneda", moneda)
      onUpdate(index, "precioOrigen", precio)
      return
    }
    onUpdate(index, "precioUnitario", precio)
    if (item.moneda !== undefined) {
      onUpdate(index, "moneda", null)
      onUpdate(index, "precioOrigen", null)
    }
  }

  const precioDe = (monto: number, moneda: MonedaExtranjera | null | undefined) =>
    moneda ? formatDivisa(monto, moneda) : formatPrice(monto)

  const bloqueoDe = (r: any): string | null => {
    const motivo = motivoBloqueoDivisa(r.moneda, cotizacion)
    return motivo ? mensajeNoVendible(motivo, r.nombre, r.moneda) : null
  }

  const selectInvItem = async (inv: any) => {
    const disponible = (Number(inv.stock) || 0) - (Number(inv.stockReservado) || 0)
    if (disponible <= 0) {
      const ok = await confirm({
        title: "Producto sin stock",
        description: `"${inv.nombre}" no tiene stock disponible. El presupuesto no reserva stock hasta que se aprueba. ¿Querés presupuestarlo igual?`,
        confirmText: "Presupuestar igual",
        cancelText: "Cancelar",
        variant: "warning",
      })
      if (!ok) return
    }
    onUpdate(index, "descripcion", inv.nombre)
    fijarPrecioDeCatalogo(Number(inv.precioVenta), inv.moneda)
    onUpdate(index, "inventarioId", inv.id)
    if (item.clase) onUpdate(index, "clase", null) // era la marca de lo que había antes
    // El precio de compra de un producto en divisa se muestra convertido; el que se guarda lo
    // calcula el servidor con la cotización del presupuesto.
    const costo = costoDeInventario(inv)
    const costoLocal =
      costo !== null && inv.moneda
        ? cotizacion.tipoCambio ? convertirALocal(costo, cotizacion.tipoCambio, cotizacion.unidad) : null
        : costo
    onUpdate(index, "precioCompra", costoLocal ?? 0)
    // El costo del producto anterior no aplica al nuevo. El servidor solo
    // re-deriva el costo cuando el rol NO ve costos; al ADMIN le confía el
    // costoUnitario del payload, y el input manual está oculto mientras el item
    // está vinculado — así que sin esto queda guardado el costo (y el margen)
    // del producto viejo, sin forma de verlo ni corregirlo.
    // null, no 0, cuando el producto no tiene precio_compra: mismo criterio que
    // la re-derivación del servidor (un 0 se lee como "sale gratis").
    onUpdate(index, "costoUnitario", costoLocal)
    setShowInvSearch(false)
    setInvSearch("")
    setInvResults([])
  }

  // Un servicio no tiene stock que chequear ni precio de compra que arrastrar:
  // el margen de la linea queda sin costo conocido, no con costo cero.
  const selectServicio = (srv: any) => {
    onUpdate(index, "descripcion", srv.nombre)
    fijarPrecioDeCatalogo(Number(srv.precio) || 0, srv.moneda)
    onUpdate(index, "unidad", "Servicio")
    onUpdate(index, "servicioId", srv.id)
    if (item.clase) onUpdate(index, "clase", null)
    setShowInvSearch(false)
    setInvSearch("")
    setInvResults([])
  }

  const clearLink = () => {
    if (item.servicioId) {
      onUpdate(index, "servicioId", null)
      return
    }
    onUpdate(index, "inventarioId", null)
    onUpdate(index, "precioCompra", null)
    // Desvincular también descarta el costo: era el del producto que se quitó.
    onUpdate(index, "costoUnitario", null)
  }

  const vinculado = !!item.inventarioId || !!item.servicioId
  const hasDiscount = (item.descuentoValor || 0) > 0
  const costoUnit = Number(item.precioCompra) || 0
  const costoTotal = costoUnit * (item.cantidad || 0)
  const margenPct = item.precioUnitario > 0 && costoUnit > 0
    ? Math.round(((item.precioUnitario - costoUnit) / item.precioUnitario) * 100)
    : null
  const opcionesMoneda = cotizacion.habilitada && cotizacion.monedaExtranjera && !vinculado
    ? ([null, cotizacion.monedaExtranjera] as const)
    : null

  // Moneda de la línea y su conversión. Nada si la línea es local y la función está apagada.
  const divisaDeLinea = (opcionesMoneda || item.moneda) && (
    <div className="mt-1 space-y-1">
      {opcionesMoneda && (
        <div role="group" aria-label="Moneda del precio" className="inline-flex rounded-md border bg-muted p-0.5">
          {opcionesMoneda.map((m) => (
            <button
              key={m ?? "local"}
              type="button"
              disabled={disabled}
              aria-pressed={(item.moneda ?? null) === m}
              onClick={() => cambiarMoneda(m)}
              className={`rounded px-2 py-0.5 text-xs transition-colors ${
                (item.moneda ?? null) === m ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {m ?? "Moneda local"}
            </button>
          ))}
        </div>
      )}
      {item.moneda && (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <ArrowLeftRight className="mt-0.5 h-3 w-3 shrink-0" />
          <span>
            {formatDivisa(item.precioOrigen ?? 0, item.moneda)} →{" "}
            <strong className="text-foreground">{formatPrice(item.precioUnitario)}</strong>
            {cotizacion.tipoCambio && !motivoLinea
              ? ` · cotización ${cotizacion.deLaOrden ? "del presupuesto" : "de hoy"} ${formatPrice(cotizacion.tipoCambio)}`
              : ""}
          </span>
        </p>
      )}
      {item.moneda && motivoLinea && (
        <p role="alert" className="flex items-start gap-1.5 text-xs text-warning-text">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
          <span>
            {mensajeNoVendible(motivoLinea, item.descripcion || "La línea", item.moneda)}{" "}
            <Link href="/configuracion?tab=moneda" className="underline underline-offset-2">
              Ir a Configuración
            </Link>
          </span>
        </p>
      )}
    </div>
  )
  // Servicio o repuesto: solo en las organizaciones que cuentan como ingreso los
  // servicios (migración 457). Sin marca, muestra lo que el reporte va a deducir.
  const clase = claseDeRenglon({
    clase: item.clase,
    descripcion: item.descripcion,
    inventario_id: item.inventarioId,
    servicio_id: item.servicioId,
    tipo_repuesto: item.tipoRepuesto,
  })
  const selectorClase = ingresosSoloServicios && (
    <div className="mt-1 flex flex-wrap items-center gap-2">
      <div role="group" aria-label="Servicio o repuesto" className="inline-flex rounded-md border bg-muted p-0.5">
        {([["SERVICIO", "Servicio"], ["REPUESTO", "Repuesto"]] as const).map(([valor, etiqueta]) => (
          <button
            key={valor}
            type="button"
            disabled={disabled}
            aria-pressed={clase === valor}
            onClick={() => onUpdate(index, "clase", valor)}
            className={`rounded px-2 py-0.5 text-xs transition-colors ${
              clase === valor ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {etiqueta}
          </button>
        ))}
      </div>
      {!clase && !!item.descripcion.trim() && (
        <span className="text-xs text-muted-foreground">Sin marcar, cuenta como servicio en los ingresos</span>
      )}
    </div>
  )
  const showCostInfo = !!mostrarCostos && !!item.inventarioId && costoUnit > 0

  return (
    <>
      {/* Mobile Layout */}
      <div className="sm:hidden space-y-2 py-3 border-b">
        <div className="flex justify-between items-start gap-2">
          <div className="flex-1 relative" ref={showInvSearch ? searchRef : undefined}>
            {showInvSearch ? (
              <div>
                <Input
                  placeholder="Buscar producto o servicio..."
                aria-label="Buscar producto o servicio"
                  value={invSearch}
                  onChange={(e) => setInvSearch(e.target.value)}
                  autoFocus
                />
                {avisoBusqueda && (
                  <p role="status" className="mt-1 text-xs text-muted-foreground">{avisoBusqueda}</p>
                )}
                {invResults.length > 0 && (
                  <div className="absolute z-50 w-full mt-1 bg-popover border rounded-md shadow-md max-h-48 overflow-y-auto">
                    {invResults.map((inv) => {
                      if (inv.tipo === "SERVICIO") {
                        return (
                          <button key={`srv-${inv.id}-${inv.variante ?? ""}`} type="button" className={CLASE_RESULTADO} disabled={!!bloqueoDe(inv)} onClick={() => selectServicio(inv)}>
                            <div className="font-medium">{inv.nombre}</div>
                            <div className="text-xs text-muted-foreground">Servicio{inv.categoria ? ` · ${inv.categoria}` : ""}</div>
                            <div className="text-xs text-muted-foreground mt-0.5">Precio: {precioDe(Number(inv.precio) || 0, inv.moneda)}</div>
                            {bloqueoDe(inv) && <div className="text-xs text-warning-text mt-0.5">{bloqueoDe(inv)}</div>}
                          </button>
                        )
                      }
                      const pc = Number(inv.precioCompra) || 0
                      const pv = Number(inv.precioVenta) || 0
                      const mPct = pv > 0 && pc > 0 ? Math.round(((pv - pc) / pv) * 100) : null
                      const disp = (Number(inv.stock) || 0) - (Number(inv.stockReservado) || 0)
                      return (
                        <button key={inv.id} type="button" className={CLASE_RESULTADO} disabled={!!bloqueoDe(inv)} onClick={() => selectInvItem(inv)}>
                          <div className="font-medium">{inv.nombre}</div>
                          <div className="text-xs text-muted-foreground">
                            {disp <= 0 ? (
                              <span className="text-destructive-text font-medium">Sin stock</span>
                            ) : (
                              <>Stock: {inv.stock}{inv.stockReservado > 0 ? ` (disp. ${disp})` : ""}</>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground mt-0.5">
                            {mostrarCostos
                              ? <>Costo: {precioDe(pc, inv.moneda)} · Venta: {precioDe(pv, inv.moneda)}{mPct !== null ? ` · ${mPct}%` : ""}</>
                              : <>Venta: {precioDe(pv, inv.moneda)}</>}
                          </div>
                          {bloqueoDe(inv) && <div className="text-xs text-warning-text mt-0.5">{bloqueoDe(inv)}</div>}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            ) : (
              <Input
                placeholder="Descripción del ítem"
                aria-label="Descripción del ítem"
                value={item.descripcion}
                onChange={(e) => onUpdate(index, "descripcion", e.target.value)}
                disabled={disabled}
                className={bordeFalta("descripcion")}
                {...falta("descripcion")}
              />
            )}
          </div>
          <Button type="button" variant={vinculado ? "secondary" : "outline"} size="icon" className="h-8 w-8 shrink-0" onClick={() => vinculado ? clearLink() : setShowInvSearch(!showInvSearch)} disabled={disabled} title={vinculado ? "Desvincular del catálogo" : "Buscar producto o servicio"} aria-label={vinculado ? "Desvincular del catálogo" : "Buscar producto o servicio"}>
            {vinculado ? <X className="h-3.5 w-3.5" /> : <Package className="h-3.5 w-3.5" />}
          </Button>
          <IconButton
            label="Quitar ítem"
            type="button"
            variant="ghost"
            onClick={() => onRemove(index)}
            disabled={disabled}
            className="h-8 w-8 text-destructive-text hover:text-destructive-text shrink-0"
          >
            <Trash2 className="h-4 w-4" />
          </IconButton>
        </div>
        {selectorClase}
        {showTipoRepuesto && (
          <div>
            <label className="text-xs text-muted-foreground">Tipo de repuesto</label>
            <Select
              value={item.tipoRepuesto || "NO_APLICA"}
              onValueChange={(v) => onUpdate(index, "tipoRepuesto", v)}
              disabled={disabled}
            >
              <SelectTrigger className="h-9" aria-label="Tipo de repuesto">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TIPO_REPUESTO_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label htmlFor={`item-cantidad-${index}`} className="text-xs text-muted-foreground">Cantidad</label>
            <Input
              id={`item-cantidad-${index}`}
              type="text"
              inputMode="numeric"
              min="1"
              placeholder="Cant."
              value={cantidadStr}
              onChange={(e) => { setCantidadStr(e.target.value); onUpdate(index, "cantidad", parseCantidad(e.target.value) ?? 0) }}
              disabled={disabled}
              className={bordeFalta("cantidad")}
              {...falta("cantidad")}
            />
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Unidad</label>
            <Select
              value={item.unidad || "Unidad"}
              onValueChange={(v) => onUpdate(index, "unidad", v)}
              disabled={disabled}
            >
              <SelectTrigger className="h-10" aria-label="Unidad">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {UNIDADES.map((u) => (
                  <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label htmlFor={`item-precio-${index}`} className="text-xs text-muted-foreground">Precio{item.moneda ? ` (${item.moneda})` : ""}</label>
            <Input
              id={`item-precio-${index}`}
              type="text"
              inputMode="decimal"
              min="0"
              step="0.01"
              placeholder="Precio"
              value={precioStr}
              onChange={(e) => cambiarPrecio(e.target.value)}
              disabled={disabled || !!motivoLinea}
              className={bordeFalta("precio")}
              {...falta("precio")}
            />
          </div>
        </div>
        {divisaDeLinea}
        {mostrarCostos && !item.inventarioId && (
          <div>
            <label htmlFor={`item-costo-${index}`} className="text-xs text-muted-foreground">Costo unitario (opcional, para margen){item.moneda ? " en moneda local" : ""}</label>
            <MoneyInput
              id={`item-costo-${index}`}
              value={item.costoUnitario ?? null}
              onValueChange={(v) => onUpdate(index, "costoUnitario", v)}
              disabled={disabled}
              className="h-9"
            />
          </div>
        )}
        <div className="flex items-center gap-2">
          <label htmlFor={`item-descuento-${index}`} className="text-xs text-muted-foreground shrink-0">Desc.</label>
          <Input
            id={`item-descuento-${index}`}
            type="text"
            inputMode="decimal"
            min="0"
            step="0.01"
            placeholder="0"
            value={descuentoStr}
            onChange={(e) => { setDescuentoStr(e.target.value); onUpdate(index, "descuentoValor", parseMoneyInput(e.target.value) || 0) }}
            disabled={disabled}
            className="w-20"
          />
          <Button
            aria-label={item.descuentoTipo === "fijo" ? "Monto fijo en pesos (tocá para pasar a porcentaje)" : "Porcentaje (tocá para pasar a monto fijo)"}
            type="button"
            variant={item.descuentoTipo === "fijo" ? "default" : "outline"}
            size="icon"
            className="h-8 w-8 shrink-0"
            onClick={() => onUpdate(index, "descuentoTipo", item.descuentoTipo === "fijo" ? "porcentaje" : "fijo")}
            disabled={disabled}
          >
            {item.descuentoTipo === "fijo" ? <DollarSign className="h-3 w-3" /> : <Percent className="h-3 w-3" />}
          </Button>
          <div className="flex-1 text-right">
            <span className="text-xs text-muted-foreground">Neto</span>
            <div className="font-medium text-sm">
              {hasDiscount && <span className="line-through text-muted-foreground text-xs mr-1">{formatPrice(bruto)}</span>}
              {formatPrice(neto)}
            </div>
          </div>
        </div>
        {showCostInfo && (
          <div className="text-xs text-muted-foreground flex justify-between">
            <span>Costo: {formatPrice(costoUnit)} · Total: {formatPrice(costoTotal)}</span>
            {margenPct !== null && <span className="text-success-text">margen {margenPct}%</span>}
          </div>
        )}
      </div>

      {/* Desktop Layout */}
      <div className="hidden sm:grid grid-cols-16 gap-2 items-center py-2 border-b" style={{ gridTemplateColumns: "4fr 1fr 1.5fr 1.5fr 1.5fr 2fr 0.5fr" }}>
        <div className="relative" ref={!showInvSearch ? undefined : searchRef}>
          <div className="flex gap-1">
            {showInvSearch ? (
              <Input
                placeholder="Buscar producto o servicio..."
                aria-label="Buscar producto o servicio"
                value={invSearch}
                onChange={(e) => setInvSearch(e.target.value)}
                autoFocus
                className="flex-1"
              />
            ) : (
              <Input
                placeholder="Descripción del ítem"
                aria-label="Descripción del ítem"
                value={item.descripcion}
                onChange={(e) => onUpdate(index, "descripcion", e.target.value)}
                disabled={disabled}
                className={cn("flex-1", bordeFalta("descripcion"))}
                {...falta("descripcion")}
              />
            )}
            <Button type="button" variant={vinculado ? "secondary" : "ghost"} size="icon" className="h-10 w-8 shrink-0" onClick={() => vinculado ? clearLink() : setShowInvSearch(!showInvSearch)} disabled={disabled} title={vinculado ? "Desvincular del catálogo" : "Buscar producto o servicio"} aria-label={vinculado ? "Desvincular del catálogo" : "Buscar producto o servicio"}>
              {vinculado ? <X className="h-3.5 w-3.5" /> : <Package className="h-3.5 w-3.5" />}
            </Button>
          </div>
          {showInvSearch && avisoBusqueda && (
            <p role="status" className="mt-1 text-xs text-muted-foreground">{avisoBusqueda}</p>
          )}
          {showInvSearch && invResults.length > 0 && (
            <div className="absolute z-50 w-full mt-1 bg-popover border rounded-md shadow-md max-h-56 overflow-y-auto">
              {invResults.map((inv) => {
                if (inv.tipo === "SERVICIO") {
                  return (
                    <button key={`srv-${inv.id}-${inv.variante ?? ""}`} type="button" className={CLASE_RESULTADO} disabled={!!bloqueoDe(inv)} onClick={() => selectServicio(inv)}>
                      <div className="flex justify-between gap-2">
                        <div>
                          <span className="font-medium">{inv.nombre}</span>
                          <span className="ml-2 text-xs text-muted-foreground">{inv.codigo}</span>
                        </div>
                        <span className="text-xs text-muted-foreground shrink-0">Servicio</span>
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        Precio: {precioDe(Number(inv.precio) || 0, inv.moneda)}{inv.categoria ? ` · ${inv.categoria}` : ""}
                      </div>
                      {bloqueoDe(inv) && <div className="text-xs text-warning-text mt-0.5">{bloqueoDe(inv)}</div>}
                    </button>
                  )
                }
                const pc = Number(inv.precioCompra) || 0
                const pv = Number(inv.precioVenta) || 0
                const mPct = pv > 0 && pc > 0 ? Math.round(((pv - pc) / pv) * 100) : null
                const disp = (Number(inv.stock) || 0) - (Number(inv.stockReservado) || 0)
                return (
                  <button key={inv.id} type="button" className={CLASE_RESULTADO} disabled={!!bloqueoDe(inv)} onClick={() => selectInvItem(inv)}>
                    <div className="flex justify-between gap-2">
                      <div>
                        <span className="font-medium">{inv.nombre}</span>
                        <span className="ml-2 text-xs text-muted-foreground">{inv.codigo}</span>
                      </div>
                      <span className="text-xs shrink-0">
                        {disp <= 0 ? (
                          <span className="text-destructive-text font-medium">Sin stock</span>
                        ) : (
                          <span className="text-muted-foreground">Stock: {inv.stock}{inv.stockReservado > 0 ? ` (disp. ${disp})` : ""}</span>
                        )}
                      </span>
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      {mostrarCostos
                        ? <>Costo: {precioDe(pc, inv.moneda)} · Venta: {precioDe(pv, inv.moneda)}{mPct !== null ? ` · margen ${mPct}%` : ""}</>
                        : <>Venta: {precioDe(pv, inv.moneda)}</>}
                    </div>
                    {bloqueoDe(inv) && <div className="text-xs text-warning-text mt-0.5">{bloqueoDe(inv)}</div>}
                  </button>
                )
              })}
            </div>
          )}
          {divisaDeLinea}
          {selectorClase}
          {showCostInfo && (
            <div className="text-xs text-muted-foreground mt-1 flex justify-between gap-2">
              <span>Costo {formatPrice(costoUnit)} · Total {formatPrice(costoTotal)}</span>
              {margenPct !== null && <span className="text-success-text">margen {margenPct}%</span>}
            </div>
          )}
          {mostrarCostos && !item.inventarioId && (
            <div className="mt-1 flex items-center gap-1">
              <span className="text-xs text-muted-foreground shrink-0">{item.moneda ? "Costo (moneda local):" : "Costo:"}</span>
              <MoneyInput
                aria-label="Costo unitario del ítem"
                placeholder="opcional"
                value={item.costoUnitario ?? null}
                onValueChange={(v) => onUpdate(index, "costoUnitario", v)}
                disabled={disabled}
                className="h-7 text-xs"
              />
            </div>
          )}
          {showTipoRepuesto && (
            <Select
              value={item.tipoRepuesto || "NO_APLICA"}
              onValueChange={(v) => onUpdate(index, "tipoRepuesto", v)}
              disabled={disabled}
            >
              <SelectTrigger className="h-7 mt-1 text-xs" aria-label="Tipo de repuesto">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TIPO_REPUESTO_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
        <div>
          <Select
            value={item.unidad || "Unidad"}
            onValueChange={(v) => onUpdate(index, "unidad", v)}
            disabled={disabled}
          >
            <SelectTrigger className="h-10" aria-label="Unidad">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {UNIDADES.map((u) => (
                <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Input
            type="text"
            inputMode="numeric"
            min="1"
            placeholder="Cant."
            aria-label="Cantidad del ítem"
            value={cantidadStr}
            onChange={(e) => { setCantidadStr(e.target.value); onUpdate(index, "cantidad", parseCantidad(e.target.value) ?? 0) }}
            disabled={disabled}
            className={bordeFalta("cantidad")}
            {...falta("cantidad")}
          />
        </div>
        <div>
          <Input
            type="text"
            inputMode="decimal"
            min="0"
            step="0.01"
            placeholder="Precio"
            value={precioStr}
            onChange={(e) => cambiarPrecio(e.target.value)}
            disabled={disabled || !!motivoLinea}
            aria-label={item.moneda ? `Precio en ${item.moneda}` : "Precio unitario"}
            className={bordeFalta("precio")}
            {...falta("precio")}
          />
        </div>
        <div className="flex items-center gap-1">
          <Input
            type="text"
            inputMode="decimal"
            min="0"
            step="0.01"
            placeholder="0"
            aria-label="Descuento del ítem"
            value={descuentoStr}
            onChange={(e) => { setDescuentoStr(e.target.value); onUpdate(index, "descuentoValor", parseMoneyInput(e.target.value) || 0) }}
            disabled={disabled}
            className="w-full"
          />
          <Button
            aria-label={item.descuentoTipo === "fijo" ? "Monto fijo en pesos (tocá para pasar a porcentaje)" : "Porcentaje (tocá para pasar a monto fijo)"}
            type="button"
            variant={item.descuentoTipo === "fijo" ? "default" : "outline"}
            size="icon"
            className="h-8 w-8 shrink-0"
            onClick={() => onUpdate(index, "descuentoTipo", item.descuentoTipo === "fijo" ? "porcentaje" : "fijo")}
            disabled={disabled}
          >
            {item.descuentoTipo === "fijo" ? <DollarSign className="h-3 w-3" /> : <Percent className="h-3 w-3" />}
          </Button>
        </div>
        <div className="text-right font-medium">
          {hasDiscount && <span className="line-through text-muted-foreground text-xs mr-1">{formatPrice(bruto)}</span>}
          {formatPrice(neto)}
        </div>
        <div className="text-right">
          <IconButton
            label="Quitar ítem"
            type="button"
            variant="ghost"
            onClick={() => onRemove(index)}
            disabled={disabled}
            className="h-8 w-8 text-destructive-text hover:text-destructive-text"
          >
            <Trash2 className="h-4 w-4" />
          </IconButton>
        </div>
      </div>
    </>
  )
}

/**
 * Resultados de servicios para el buscador de items. Un servicio con precios
 * por modelo (448) aparece una vez por cada modelo que coincide con la búsqueda
 * ("pantalla 12" → "Cambio de pantalla – iPhone 12"), con el precio de ese
 * modelo; el servicio solo, con su precio general, aparece si su nombre coincide.
 */
function resultadosDeServicios(servicios: any[], busqueda: string): any[] {
  const out: any[] = []
  for (const sv of servicios) {
    const variantes = leerVariantes(sv.variantes)
    if (variantes.length === 0 || coincideBusqueda(sv.nombre, busqueda)) out.push({ ...sv, tipo: "SERVICIO" })
    for (const v of variantes) {
      if (!coincideBusqueda(`${sv.nombre} ${v.nombre}`, busqueda)) continue
      out.push({ ...sv, tipo: "SERVICIO", nombre: nombreConVariante(sv.nombre, v.nombre), precio: v.precio, variante: v.nombre })
    }
  }
  return out.slice(0, 8)
}
