"use client"

import { useState, useEffect, useMemo, useRef } from "react"
import { useSession } from "next-auth/react"
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/ui/responsive-dialog"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  CreditCard,
  Banknote,
  ArrowDownUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  RotateCcw,
  Clock,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { MoneyInput } from "@/components/ui/money-input"
import { useCurrency } from "@/contexts/currency-context"
import { useModal } from "@/contexts/modal-context"
import { AvisoFallo } from "@/components/ventas/aviso-fallo"
import { esFalla, useSaldoCuenta } from "@/components/ventas/use-saldo-cuenta"
import { leerApi } from "@/lib/pedir-api"
import { MultiPagoInput, createPagoLine, type PagoLineItem } from "@/components/pagos/multi-pago-input"
import type { PosCartItem, PosCliente, DescuentoConfig, FiscalConfig, CobroMostrador, ClaveCobro } from "./pos-types"
import { lineasIva } from "@/lib/ventas/lineas-iva"
import { cuantos } from "@/lib/ordenes/cuantos"
import { computeVentaTotals } from "./pos-types"
import {
  condicionDeCobro,
  conciliarPagos,
  metodoPagoCabecera,
  pagosCobrados,
  round2,
} from "@/lib/ventas/totales"
import { buildVentaPayload, firmaVenta } from "./pos-payload"
import { avisoLineasAhoraEnDivisa } from "./pos-divisa"
import { TotalRow } from "@/components/pos/total-row"
import { PosClientePendiente } from "./pos-cliente-pendiente"
import type { ResultadoTipoCambio } from "@/lib/currency/tipo-cambio"

interface PosCheckoutDialogProps {
  open: boolean
  onClose: () => void
  items: PosCartItem[]
  cliente: PosCliente
  /** `cobro` solo viene en efectivo puro con monto recibido que cubre el total. */
  onComplete: (ventaData: any, cobro?: CobroMostrador) => void
  descuentoGlobal?: DescuentoConfig | null
  descuentoMotivo?: string
  fiscal?: FiscalConfig | null
  /** Cotización con la que el carrito convirtió las líneas en divisa (viaja en el payload). */
  tipoCambio?: number | null
  /** 409 COTIZACION_CAMBIO: el terminal adopta la nueva (valor y resultado completo) y reconvierte el carrito. */
  onCotizacionCambiada?: (nueva: number, resultado: ResultadoTipoCambio) => void
  /** Pedido del catálogo que se cobra con esta venta (el servidor suelta su reserva). */
  cotizacionId?: string | null
  /** Cobro de este carrito que se mandó y quedó sin respuesta (por ejemplo, se recargó la página). */
  claveCobro?: ClaveCobro | null
  /** Avisa la clave antes de mandar la venta, para que sobreviva a una recarga. */
  onClaveCobro?: (clave: ClaveCobro) => void
  /**
   * Elegir o crear el cliente desde el cobro cuando la venta queda con saldo pendiente.
   * `descuentoPct`: % del cliente si es mayorista, igual que en el carrito.
   */
  onSetCliente?: (cliente: PosCliente, descuentoPct?: number) => void
}

export function PosCheckoutDialog({
  open,
  onClose,
  items,
  cliente,
  onComplete,
  descuentoGlobal = null,
  descuentoMotivo,
  fiscal = null,
  tipoCambio = null,
  onCotizacionCambiada,
  cotizacionId = null,
  claveCobro = null,
  onClaveCobro,
  onSetCliente,
}: PosCheckoutDialogProps) {
  const { formatPrice } = useCurrency()
  const { showError } = useModal()
  const { data: session } = useSession()
  const [loading, setLoading] = useState(false)
  const [pagosLines, setPagosLines] = useState<PagoLineItem[]>([createPagoLine(0)])
  const [observaciones, setObservaciones] = useState("")
  const { saldoCuenta, saldoFallo, reintentarSaldo } = useSaldoCuenta(cliente.id)
  const [pagoParcial, setPagoParcial] = useState(false)
  // Con saldo pendiente: si se muestra el input de la entrega a cuenta.
  const [mostrarEntrega, setMostrarEntrega] = useState(false)
  // Clave por lo que se cobra (firmaVenta) y no por apertura: si la venta se registró pero se
  // perdió la respuesta, cerrar y volver a cobrar el mismo carrito no la duplica.
  const clavesRef = useRef(new Map<string, string>())
  const [recargosMetodo, setRecargosMetodo] = useState<Record<string, number>>({})
  // Si los recargos no cargan no se cobra: el servidor siempre aplica el
  // recargo del método, así que un total calculado sin él o lo rechaza ("no
  // coincide") o, con pago parcial, deja la diferencia como deuda del cliente
  // sin que nadie la haya visto. Antes el error se tragaba y la venta con
  // tarjeta se cobraba a precio de contado.
  const [recargosEstado, setRecargosEstado] = useState<"cargando" | "ok" | "error">("cargando")
  const [recargosIntento, setRecargosIntento] = useState(0)
  const [vendedores, setVendedores] = useState<Array<{ id: string; nombre: string }>>([])
  const [vendedoresFallo, setVendedoresFallo] = useState(false)
  const [vendedoresIntento, setVendedoresIntento] = useState(0)
  const [vendedorId, setVendedorId] = useState<string>("")

  // Item 7: line items breakdown toggle
  const [showItems, setShowItems] = useState(false)

  // Cash change calculation. null = el cajero no ingresó cuánto le dieron.
  const [montoRecibido, setMontoRecibido] = useState<number | null>(null)

  const isCashOnly = pagosLines.length === 1 && pagosLines[0].metodo === "EFECTIVO"

  // Recargo del método y redondeo de efectivo con las mismas reglas y los
  // mismos datos que usa POST /api/ventas (lib/ventas/totales.ts): los pagos
  // que viajan en el payload, su metodoPago y si es a pagar después.
  const cobro = condicionDeCobro(pagosLines, metodoPagoCabecera(pagosLines, pagoParcial), pagoParcial, recargosMetodo)
  const metodoCondicionActual = cobro.metodo
  const porcentajeRecargo = cobro.porcentaje

  // Desglose y "Total contado" a precio de lista. El total a cobrar aplica el
  // recargo al precio de cada producto y a los descuentos en monto, igual que
  // el servidor: antes acá se multiplicaba el total ya descontado y, con un
  // descuento en monto, el servidor esperaba otro número y rechazaba la venta.
  const t = computeVentaTotals(items, descuentoGlobal, fiscal, cobro.efectivo)
  const total = t.total
  const totalEfectivo =
    cobro.factor === 1
      ? total
      : computeVentaTotals(items, descuentoGlobal, fiscal, cobro.efectivo, cobro.factor).total

  const vuelto = useMemo(() => {
    if (!isCashOnly || montoRecibido === null) return 0
    return Math.max(0, montoRecibido - totalEfectivo)
  }, [isCashOnly, montoRecibido, totalEfectivo])

  // Reset the form only when the dialog actually opens. Keying this on `total`
  // instead used to wipe `pagoParcial` whenever the total moved mid-checkout —
  // the fiscal config landing late, a global discount, or the cash-rounding flip
  // that follows switching payment method — so a sale the cashier had just marked
  // as fiado silently went out fully paid. Re-seeding the amount on a total change
  // is the next effect's job, and that one respects `pagoParcial`.
  const wasOpen = useRef(false)
  useEffect(() => {
    const justOpened = open && !wasOpen.current
    wasOpen.current = open
    if (!justOpened) return
    setPagosLines([createPagoLine(totalEfectivo)])
    setMontoRecibido(null)
    setRecargosEstado("cargando")
    setObservaciones("")
    setPagoParcial(false)
    setMostrarEntrega(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Re-seed the single payment line's monto when the effective total changes due to
  // a method switch — only for the common non-partial single-line case.
  // Avoids a "no coincide" error when the cashier changes method mid-checkout.
  useEffect(() => {
    if (!pagoParcial && pagosLines.length === 1 && totalEfectivo > 0) {
      setPagosLines((prev) => {
        if (prev.length !== 1) return prev
        const line = prev[0]
        if (line.monto === totalEfectivo) return prev
        return [{ ...line, monto: totalEfectivo }]
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [totalEfectivo])

  // Cargar mapa de recargos por método al abrir el diálogo (y al reintentar)
  useEffect(() => {
    if (!open) return
    let cancelado = false
    fetch("/api/configuracion/recargos-metodo")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      })
      .then((data) => {
        if (!Array.isArray(data?.recargos)) throw new Error("Respuesta sin recargos")
        const map: Record<string, number> = {}
        for (const { metodo, porcentaje } of data.recargos) {
          if (porcentaje > 0) map[metodo] = porcentaje
        }
        if (cancelado) return
        setRecargosMetodo(map)
        setRecargosEstado("ok")
      })
      .catch((err) => {
        console.error("[pos] No se pudieron cargar los recargos por método:", err)
        if (!cancelado) setRecargosEstado("error")
      })
    return () => {
      cancelado = true
    }
  }, [open, recargosIntento])

  // Cargar lista de vendedores y preseleccionar el usuario de sesión al abrir
  useEffect(() => {
    if (!open) return
    setVendedorId(session?.user?.id ?? "")
    leerApi("/api/operadores?rol=VENDEDOR")
      .then((data) => {
        setVendedores(Array.isArray(data) ? data : [])
        setVendedoresFallo(false)
      })
      .catch((err) => {
        setVendedores([])
        setVendedoresFallo(esFalla(err))
      })
  }, [open, session?.user?.id, vendedoresIntento])

  // Re-entrancy guard: un ref (no el state `loading`) porque el callback
  // puede volver a dispararse antes de que React repinte con `loading` en
  // true — leer el state acá adentro vería el valor stale del render
  // anterior. El `finally` único de abajo cubre TODOS los retornos
  // tempranos (validaciones, stock insuficiente, error de red) para
  // `submittingRef`, así que no hace falta repetir su liberación en cada
  // `return`. `loading` es otra historia: las validaciones puramente
  // sincrónicas de más abajo lo liberan ANTES de mostrar el error, para
  // no dejar el botón diciendo "Procesando..." mientras la
  // alerta, que no depende de nada async, sigue en pantalla. El guard de
  // reentrada sigue siendo `submittingRef`, no `loading`.
  const submittingRef = useRef(false)

  const handleSubmit = async () => {
    if (submittingRef.current || recargosEstado !== "ok") return
    submittingRef.current = true
    setLoading(true)
    try {
      // Validar contra el total efectivo, al centavo y con la misma regla que
      // el servidor (conciliarPagos).
      const cobrados = pagosCobrados(pagosLines)
      const totalPagosBase = round2(cobrados.reduce((sum, p) => sum + p.monto, 0))
      const conciliacion = conciliarPagos(cobrados, totalEfectivo, pagoParcial)

      // Sin pago parcial, los pagos deben coincidir con el total efectivo
      if (!pagoParcial && (conciliacion.error || (cobrados.length === 0 && totalEfectivo > 0))) {
        // Validación 100% sincrónica: no hay nada async en vuelo, así que se
        // libera `loading` ANTES de esperar a que el cajero cierre la alerta
        // (si no, el botón queda diciendo "Procesando..." mientras la propia
        // alerta dice que hubo un error — contradictorio). `submittingRef`
        // sigue en true hasta el `return`, así que un segundo click durante
        // la alerta no reentra.
        setLoading(false)
        await showError(
          `El total de pagos (${formatPrice(totalPagosBase)}) no coincide con el total a cobrar (${formatPrice(totalEfectivo)}). Elegí "Dejar pendiente" para dejar saldo a cuenta del cliente.`
        )
        return
      }
      // Con pago parcial, los pagos no pueden exceder el total efectivo
      if (pagoParcial && conciliacion.error) {
        setLoading(false)
        await showError("El total de pagos no puede exceder el total de la venta")
        return
      }

      // Una venta con saldo pendiente requiere un cliente registrado
      if (pagoParcial && conciliacion.saldoPendiente > 0 && !cliente.id) {
        setLoading(false)
        await showError("Seleccioná un cliente para dejar saldo pendiente / fiar")
        return
      }

      // Validate cuenta corriente
      const pagoCC = pagosLines.find((p) => p.metodo === "CUENTA_CORRIENTE")
      if (pagoCC && pagoCC.monto > saldoCuenta) {
        setLoading(false)
        await showError(`Saldo insuficiente en cuenta corriente (${formatPrice(saldoCuenta)})`)
        return
      }
      if (pagoCC && !cliente.id) {
        setLoading(false)
        await showError("Elegí un cliente registrado para usar cuenta corriente")
        return
      }

      // Validar selección de series para items serializados
      const itemSinSeries = items.find(
        (it) => it.trackeaSeries && it.serieIds.length !== it.cantidad
      )
      if (itemSinSeries) {
        setLoading(false)
        await showError(
          `Seleccioná ${itemSinSeries.cantidad} ${itemSinSeries.cantidad === 1 ? "número" : "números"} de serie para "${itemSinSeries.nombre}" antes de cobrar`
        )
        return
      }

      const firma = firmaVenta({ items, cliente, descuentoGlobal, cotizacionId })
      const claveAnterior =
        clavesRef.current.get(firma) ?? (claveCobro?.firma === firma ? claveCobro.clave : undefined)

      // Pre-checkout stock re-validation (fail-open: RPC is the real guard).
      // En un reintento no se frena por stock: si la venta anterior entró, el stock que falta
      // es el suyo y el servidor devuelve esa venta por la clave.
      const invItems = items.filter((i) => i.inventarioId)
      if (invItems.length > 0 && !claveAnterior) {
        const ids = invItems.map((i) => i.inventarioId!)
        try {
          // scope=venta: validate against the sucursal/deposito the sale will
          // actually draw from (same resolution as the ventas write path),
          // not the aggregate/"todas" view an ADMIN might be looking at.
          const stockRes = await fetch("/api/inventario/check-stock?scope=venta", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ids }),
          })
          if (stockRes.ok) {
            const stockData = await stockRes.json()
            const stock: Record<string, number> = stockData.stock ?? {}
            // Sum requested quantities per inventarioId
            const pedidoPorId: Record<string, number> = {}
            const nombrePorId: Record<string, string> = {}
            for (const item of invItems) {
              const id = item.inventarioId!
              pedidoPorId[id] = (pedidoPorId[id] ?? 0) + item.cantidad
              nombrePorId[id] = item.nombre
            }
            const conflicts: string[] = []
            for (const [id, pedido] of Object.entries(pedidoPorId)) {
              const disponible = stock[id] ?? 0
              if (pedido > disponible) {
                conflicts.push(`${nombrePorId[id]}: pedís ${pedido}, hay ${disponible}`)
              }
            }
            if (conflicts.length > 0) {
              // Igual que las seis validaciones sincrónicas de más arriba:
              // para cuando se llega acá, el `fetch` del pre-chequeo ya
              // resolvió y no queda nada async en vuelo, así que `loading` se
              // libera ANTES de esperar a que el cajero cierre la alerta. Sin
              // esto el botón seguía diciendo "Procesando..." con la alerta
              // de "Stock insuficiente" ya en pantalla — insuficiente stock al
              // cobrar es rutinario en este rubro, no un caso raro.
              setLoading(false)
              await showError(`Stock insuficiente:\n${conflicts.join("\n")}`)
              return
            }
          }
          // If !stockRes.ok → fail open, continue with sale
        } catch {
          // Network/fetch error → fail open, continue with sale
        }
      }

      const idempotencyKey = claveAnterior ?? crypto.randomUUID()
      clavesRef.current.set(firma, idempotencyKey)
      onClaveCobro?.({ firma, clave: idempotencyKey })

      const payload = buildVentaPayload({
        items,
        cliente,
        pagosLines,
        pagoParcial,
        observaciones,
        idempotencyKey,
        descuentoGlobal,
        ...(descuentoMotivo ? { descuentoMotivo } : {}),
        ...(vendedorId ? { vendedorId } : {}),
        tipoCambio,
        cotizacionId,
      })

      const res = await fetch("/api/ventas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })

      if (!res.ok) {
        const error = await res.json()
        // La cotización cambió en el servidor: el carrito se reconvierte con la nueva y el
        // diálogo queda abierto con el total recalculado (misma idempotencyKey) para confirmar.
        // El cobro que eligió el cajero no se toca: con pago parcial (fiado) quedan los pagos
        // cargados y la diferencia con el nuevo total pasa a ser deuda, que es lo que es una
        // venta a cuenta. Con una sola línea se vuelve a sembrar esa línea con su mismo método
        // (cuotas, referencia, recargo y costo financiero incluidos) por el total; sembrada con
        // el total de este render, cuando llegan los ítems reconvertidos el efecto de re-siembra
        // de una línea pone el nuevo. Con varias líneas se dejan como están y la conciliación
        // de más arriba frena el confirmar si ya no suman (el mensaje del 409 pide revisar).
        // El monto recibido solo se borra en efectivo, porque el vuelto cambia.
        // DIVISA_NO_DISPONIBLE solo se avisa: el cajero decide qué quitar.
        if (res.status === 409 && error?.code === "COTIZACION_CAMBIO" && error.nueva?.disponible === true && typeof error.nueva.valor === "number") {
          onCotizacionCambiada?.(error.nueva.valor, error.nueva as ResultadoTipoCambio)
          if (!pagoParcial && pagosLines.length === 1) {
            const primera = pagosLines[0]
            setPagosLines([
              {
                ...createPagoLine(totalEfectivo, primera.metodo),
                referencia: primera.referencia,
                cuotas: primera.cuotas,
                recargo: primera.recargo,
                costoFinanciero: primera.costoFinanciero,
              },
            ])
          }
          if (isCashOnly) setMontoRecibido(null)
        }
        // Una línea que se agregó como local y cuyo producto pasó a divisa vuelve a dar 409 en
        // cada confirmar: se avisa cuáles son para que el cajero las quite y las vuelva a agregar.
        const aviso = res.status === 409 ? avisoLineasAhoraEnDivisa(items, error?.inventarioIdsEnDivisa) : null
        const mensaje = error?.error || "Error al crear la venta"
        await showError(aviso ? `${mensaje}\n\n${aviso}` : mensaje)
        return
      }

      const ventaData = await res.json()
      clavesRef.current.delete(firma)
      const cobro: CobroMostrador | undefined =
        // Solo si la venta quedó cobrada entera en efectivo: con pago parcial
        // (fiado) el vuelto se calcula contra el total y no es el real.
        !pagoParcial &&
        isCashOnly &&
        pagosLines[0].monto === totalEfectivo &&
        montoRecibido !== null &&
        montoRecibido >= totalEfectivo
          ? { montoRecibido, vuelto }
          : undefined
      onComplete(ventaData, cobro)
    } catch (error) {
      console.error("Error creating venta:", error)
      await showError("Error al crear la venta")
    } finally {
      submittingRef.current = false
      setLoading(false)
    }
  }

  // Whether the confirm button should be blocked due to missing client for pending balance
  const pendienteRequiereCliente = useMemo(() => {
    if (!pagoParcial || cliente.id) return false
    return conciliarPagos(pagosCobrados(pagosLines), totalEfectivo, true).saldoPendiente > 0
  }, [pagoParcial, pagosLines, totalEfectivo, cliente.id])

  // Quick cash amounts
  const quickAmounts = useMemo(() => {
    if (!isCashOnly) return []
    const rounded = Math.ceil(totalEfectivo / 100) * 100
    const amounts = [totalEfectivo]
    if (rounded !== totalEfectivo) amounts.push(rounded)
    if (rounded + 500 <= totalEfectivo * 3) amounts.push(rounded + 500)
    if (rounded + 1000 <= totalEfectivo * 3) amounts.push(rounded + 1000)
    return [...new Set(amounts)]
  }, [totalEfectivo, isCashOnly])

  return (
    <ResponsiveDialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <ResponsiveDialogContent className="sm:max-w-lg">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle className="flex items-center gap-2">
            <CreditCard className="h-5 w-5" />
            Cobrar venta
          </ResponsiveDialogTitle>
        </ResponsiveDialogHeader>

        <div className="space-y-5">
          {/* Sale summary */}
          <div className="rounded-lg bg-muted/50 p-4">
            <div className="flex justify-between items-center mb-2">
              <span className="text-sm text-muted-foreground">
                {cuantos(items.reduce((s, i) => s + i.cantidad, 0), "producto", "productos")}
              </span>
              {cliente.nombre && (
                <Badge variant="outline" className="text-xs">
                  {cliente.nombre}
                </Badge>
              )}
            </div>
            {/* Item 7: Collapsible line items breakdown */}
            <div className="mt-2 mb-1">
              <button
                type="button"
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                onClick={() => setShowItems((v) => !v)}
              >
                {showItems ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                {showItems ? "Ocultar" : "Ver"} productos
              </button>
              {showItems && (
                <div className="mt-1.5 max-h-48 overflow-y-auto space-y-1 rounded border bg-background/60 p-2">
                  {items.map((item) => {
                    const gross = item.precioUnitario * item.cantidad
                    const lineDesc =
                      item.tipoDescuento === "PORCENTAJE"
                        ? gross * ((item.porcentajeDescuento || 0) / 100)
                        : Math.min(item.descuento || 0, gross)
                    const lineNet = gross - lineDesc
                    return (
                      <div key={item.lineId} className="flex items-center justify-between text-xs gap-2">
                        <span className="truncate text-muted-foreground flex-1">{item.nombre} × {item.cantidad}</span>
                        <span className="font-medium shrink-0">{formatPrice(lineNet)}</span>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
            {(t.descuentoTotal > 0 || t.iva > 0 || t.redondeo !== 0) && (
              <div className="space-y-1 mb-2">
                {t.descuentoTotal > 0 && (
                  <>
                    <TotalRow label="Subtotal" amount={formatPrice(t.subtotal)} />
                    <TotalRow label="Descuento" amount={`- ${formatPrice(t.descuentoTotal)}`} tone="success" />
                  </>
                )}
                {t.iva > 0 && (
                  <>
                    <TotalRow label="Neto" amount={formatPrice(t.neto)} />
                    {lineasIva(t.porTasa).map((f) => (
                      <TotalRow key={f.label} label={f.label} amount={formatPrice(f.monto)} />
                    ))}
                  </>
                )}
                {t.redondeo !== 0 && (
                  <TotalRow
                    label="Redondeo efectivo"
                    amount={(t.redondeo >= 0 ? "+" : "") + formatPrice(t.redondeo)}
                  />
                )}
              </div>
            )}
            <TotalRow label="Total contado" amount={formatPrice(total)} emphasis />
            {porcentajeRecargo > 0 && (
              <TotalRow
                label={`Total ${metodoCondicionActual.toLowerCase().replace("_", " ")} (+${porcentajeRecargo}%)`}
                amount={formatPrice(totalEfectivo)}
                emphasis
              />
            )}
          </div>

          {/* Primera decisión del cobro: ¿se cobra ahora o queda pendiente?
              Antes el cobro venía cargado con el total en efectivo y "fiar" era
              un botón chico al lado de un tilde "Pago parcial": quien confirmaba
              sin mirar registraba en caja plata que nunca entró. */}
          <div role="radiogroup" aria-label="Forma de cobro" className="grid grid-cols-2 gap-2">
            <button
              type="button"
              role="radio"
              aria-checked={!pagoParcial}
              className={cn(
                "flex flex-col items-start rounded-lg border-2 p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                !pagoParcial ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"
              )}
              onClick={() => {
                if (!pagoParcial) return
                setPagoParcial(false)
                setMostrarEntrega(false)
                // Volver a cobrar el total con el método (y cuotas, referencia,
                // costo) que ya estaba elegido. Línea nueva (id nuevo) para que
                // el input no muestre lo que se había tipeado como entrega.
                const primera = pagosLines[0]
                setPagosLines([
                  primera
                    ? {
                        ...createPagoLine(totalEfectivo, primera.metodo),
                        referencia: primera.referencia,
                        cuotas: primera.cuotas,
                        recargo: primera.recargo,
                        costoFinanciero: primera.costoFinanciero,
                      }
                    : createPagoLine(totalEfectivo),
                ])
              }}
            >
              <span className="flex items-center gap-1.5 text-sm font-semibold">
                <Banknote className="h-4 w-4" />
                Cobrar ahora
              </span>
              <span className="text-xs text-muted-foreground">El cliente paga en este momento</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={pagoParcial}
              className={cn(
                "flex flex-col items-start rounded-lg border-2 p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                pagoParcial ? "border-warning bg-warning-50" : "border-border hover:bg-muted/50"
              )}
              onClick={() => {
                if (pagoParcial) return
                setPagoParcial(true)
                setMostrarEntrega(false)
                // Sin cobro: la línea queda en cero (no cuenta como pago ni fija
                // recargo) pero conserva el método, por si se vuelve a "Cobrar ahora".
                const primera = pagosLines[0]
                setPagosLines([
                  primera
                    ? {
                        ...createPagoLine(0, primera.metodo),
                        referencia: primera.referencia,
                        cuotas: primera.cuotas,
                        recargo: primera.recargo,
                        costoFinanciero: primera.costoFinanciero,
                      }
                    : createPagoLine(0),
                ])
                setMontoRecibido(null)
              }}
            >
              <span className="flex items-center gap-1.5 text-sm font-semibold">
                <Clock className="h-4 w-4" />
                Dejar pendiente
              </span>
              <span className="text-xs text-muted-foreground">Fiar / cuenta corriente</span>
            </button>
          </div>

          {/* Saldo pendiente sin cliente registrado: se elige o se crea acá. */}
          {pagoParcial && !cliente.id && (
            onSetCliente ? (
              <PosClientePendiente cliente={cliente} onSelect={onSetCliente} />
            ) : (
              <p className="text-xs text-destructive-text">Seleccioná un cliente para fiar</p>
            )
          )}
          {pagoParcial && cliente.id && onSetCliente && (
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="text-muted-foreground">
                El saldo queda a cuenta de <span className="font-medium text-foreground">{cliente.nombre}</span>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-11 text-xs sm:h-7"
                onClick={() => onSetCliente({ id: null, nombre: "", telefono: "" })}
              >
                Cambiar
              </Button>
            </div>
          )}

          {!pagoParcial ? (
            <div className="space-y-3">
              <Label className="text-sm font-medium">Método de pago</Label>
              <MultiPagoInput
                montoPendiente={totalEfectivo}
                pagos={pagosLines}
                onChange={setPagosLines}
                saldoCuenta={saldoCuenta}
                showCuentaCorriente={!!cliente.id && saldoCuenta > 0}
              />
              {saldoFallo && (
                <AvisoFallo onReintentar={reintentarSaldo}>No pudimos consultar el saldo a favor del cliente.</AvisoFallo>
              )}
            </div>
          ) : !mostrarEntrega && pagosCobrados(pagosLines).length === 0 ? (
            <div className="rounded-lg bg-warning-50 border border-warning/30 p-4 text-center space-y-2">
              <p className="text-sm font-medium text-warning-text">
                Venta sin pago — el total queda pendiente
              </p>
              <p className="text-2xl font-bold text-destructive-text">{formatPrice(totalEfectivo)}</p>
              <p className="text-xs text-muted-foreground">
                No entra plata a la caja. El cobro se registra después desde el detalle de la venta.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-11 bg-background text-xs sm:h-9"
                onClick={() => setMostrarEntrega(true)}
              >
                El cliente deja una entrega a cuenta
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-medium">Entrega a cuenta</Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-11 text-xs sm:h-7"
                  onClick={() => {
                    setMostrarEntrega(false)
                    const primera = pagosLines[0]
                    setPagosLines([createPagoLine(0, primera?.metodo)])
                  }}
                >
                  Sin entrega
                </Button>
              </div>
              <MultiPagoInput
                montoPendiente={totalEfectivo}
                pagos={pagosLines}
                onChange={setPagosLines}
                saldoCuenta={saldoCuenta}
                showCuentaCorriente={!!cliente.id && saldoCuenta > 0}
              />
              {saldoFallo && (
                <AvisoFallo onReintentar={reintentarSaldo}>No pudimos consultar el saldo a favor del cliente.</AvisoFallo>
              )}
            </div>
          )}

          {/* Partial payment summary */}
          {pagoParcial && (() => {
            const totalPagosBase = round2(pagosLines.reduce((sum, p) => sum + (p.monto || 0), 0))
            const pendiente = round2(totalEfectivo - totalPagosBase)
            return (pendiente > 0.01 && totalPagosBase > 0) ? (
              <div className="rounded-lg bg-warning-50 border border-warning/30 p-3 space-y-1">
                <TotalRow label="Entrega:" amount={formatPrice(totalPagosBase)} tone="success" />
                <TotalRow label="Saldo pendiente:" amount={formatPrice(pendiente)} tone="danger" />
              </div>
            ) : null
          })()}

          {/* Cash change calculator */}
          {isCashOnly && !pagoParcial && (
            <div className="rounded-lg border border-info/20 bg-info-50 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Banknote className="h-4 w-4 text-info-text" />
                <Label className="text-sm font-medium text-info-text">
                  Cálculo de vuelto
                </Label>
              </div>

              {/* Quick amounts */}
              <div className="flex flex-wrap gap-1.5">
                {quickAmounts.map((amount) => (
                  <Button
                    key={amount}
                    type="button"
                    variant={montoRecibido === amount ? "default" : "outline"}
                    size="sm"
                    className="h-8 text-xs"
                    onClick={() => setMontoRecibido(amount)}
                  >
                    {formatPrice(amount)}
                  </Button>
                ))}
              </div>

              <div className="flex items-center gap-3">
                <div className="flex-1">
                  <MoneyInput
                    value={montoRecibido}
                    onValueChange={(v) => setMontoRecibido(v)}
                    placeholder="Monto recibido"
                    aria-label="Monto recibido"
                    className="h-10 text-lg font-medium"
                    autoFocus
                  />
                </div>
                <ArrowDownUp className="h-4 w-4 text-muted-foreground shrink-0" />
                <div className={cn(
                  "text-right min-w-[100px]",
                  vuelto > 0 ? "text-success-text" : "text-muted-foreground"
                )}>
                  <div className="text-xs text-muted-foreground">Vuelto</div>
                  <div className="text-xl font-bold">{formatPrice(vuelto)}</div>
                </div>
              </div>

              {montoRecibido !== null && montoRecibido < totalEfectivo && (
                <p className="text-xs text-destructive-text">
                  Faltan {formatPrice(totalEfectivo - montoRecibido)}
                </p>
              )}
            </div>
          )}

          {/* Vendedor */}
          {vendedoresFallo && (
            <AvisoFallo onReintentar={() => setVendedoresIntento((n) => n + 1)}>
              No pudimos cargar los vendedores: la venta queda a tu nombre.
            </AvisoFallo>
          )}
          {vendedores.length > 0 && (
            <div>
              <Label htmlFor="vendedorId" className="text-xs">Vendedor</Label>
              <Select
                value={vendedorId || "NONE"}
                onValueChange={(v) => setVendedorId(v === "NONE" ? "" : v)}
              >
                <SelectTrigger id="vendedorId" className="mt-1">
                  <SelectValue placeholder="Seleccionar vendedor" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="NONE">Sin asignar</SelectItem>
                  {vendedores.map((v) => (
                    <SelectItem key={v.id} value={v.id}>{v.nombre}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Observaciones */}
          <div>
            <Label htmlFor="checkout-observaciones" className="text-xs">Observaciones (opcional)</Label>
            <Textarea
              id="checkout-observaciones"
              value={observaciones}
              onChange={(e) => setObservaciones(e.target.value)}
              placeholder="Notas de la venta..."
              rows={2}
              className="mt-1"
            />
          </div>

          {/* Submit */}
          {recargosEstado === "error" && (
            <div
              role="alert"
              className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm dark:bg-destructive/15 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="flex items-start gap-2 text-destructive-text">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                No se pudieron cargar los recargos por método de pago. Para no cobrar un total equivocado, reintentá antes de confirmar.
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => {
                  setRecargosEstado("cargando")
                  setRecargosIntento((n) => n + 1)
                }}
              >
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                Reintentar
              </Button>
            </div>
          )}
          {pendienteRequiereCliente && (
            <p className="text-xs text-destructive-text text-center">
              Seleccioná un cliente para dejar saldo pendiente / fiar
            </p>
          )}
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={onClose} disabled={loading}>
              Cancelar
            </Button>
            <Button
              className="flex-1 h-12 text-base font-semibold"
              onClick={handleSubmit}
              disabled={pendienteRequiereCliente || recargosEstado === "error"}
              loading={loading || recargosEstado === "cargando"}
            >
              <CheckCircle2 className="mr-2 h-5 w-5" />
              {pagoParcial ? "Confirmar venta con saldo" : "Confirmar venta"}
            </Button>
          </div>
        </div>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  )
}
