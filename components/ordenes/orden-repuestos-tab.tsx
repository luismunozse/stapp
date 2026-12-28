"use client"

import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { MoneyInput } from "@/components/ui/money-input"
import { AlertTriangle, Check, Minus, Pencil, Plus, Trash2 } from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { ejemplosTextos } from "@/lib/rubros/ejemplos-textos"
import { useModal } from "@/contexts/modal-context"
import { ESTADOS_ENTREGA } from "@/lib/orden-state-machine"
import { precioVentaRepuesto } from "@/lib/db-utils"
import type { EstadoOrden } from "@/types"
import {
  InventarioSearchCombobox,
  disponibleDe,
  type InventarioOption,
} from "./inventario-search-combobox"
import { AplicarAlTotalAviso } from "./aplicar-al-total-aviso"
import { sumaLineasOrden, cotizacionesVigentes, type CotizacionDeOrden } from "@/lib/servicios/suma-lineas-orden"
import { MarcaIncluidoEnPresupuesto, PreguntaIncluidoEnPresupuesto } from "./incluido-en-presupuesto"
import { AvisoConversion, DetalleLineaDivisa, motivoBloqueoDivisa, useCotizacionLineaNueva } from "./divisa-orden"
import { PrecioVentaRepuesto } from "./precio-venta-repuesto"
import { convertirALocal } from "@/lib/currency/convert"
import { cuantos } from "@/lib/ordenes/cuantos"
import { AvisoPrecioMayorista } from "./precio-mayorista"
import { aplicarDescuento } from "@/lib/precios"

interface Repuesto {
  id: string
  inventarioId?: string | null
  inventario?: { id: string; nombre: string; stock: number } | null
  nombre?: string
  cantidad: number
  /** COSTO unitario: lo que pagó el taller. Lo usan los reportes de rentabilidad.
   *  El servidor lo devuelve en NULL a los roles sin acceso a inventario. */
  precioUnitario: number | null
  /** Precio de VENTA unitario: lo que se le cobra al cliente.
   *  NULL en repuestos cargados antes de la migración 286. */
  precioVentaUnitario?: number | null
  /** Ya está dentro de la cotización de la orden: no suma aparte (421). */
  incluidoEnPresupuesto?: boolean
  /** Multimoneda S6: foto de origen de una línea en divisa. */
  monedaOrigen?: "USD" | "EUR" | null
  precioOrigen?: number | null
  tipoCambio?: number | null
}

interface OrdenRepuestosTabProps {
  ordenId: string
  repuestos: Repuesto[]
  /** Costo y margen son datos sensibles: solo se muestran cuando el
   *  llamador lo habilita explicitamente (rol ADMIN). */
  mostrarCostos?: boolean
  /** Cambiar el precio de venta de un repuesto es solo de ADMIN (el servidor
   *  responde 403 a los demás). Cargar uno manual con su precio sigue abierto. */
  puedeCambiarPrecio?: boolean
  /** % del cliente mayorista: los productos del inventario entran con ese descuento (lo aplica el servidor). */
  descuentoClientePct?: number
  /** Estado de la orden. En una orden cerrada la reserva de stock ya se
   *  consumió (entregada) o se liberó (cancelada), así que la cantidad no se
   *  puede reajustar: el servidor rechaza el PATCH con 409. */
  ordenEstado?: EstadoOrden | string | null
  /** Puede devolver una promesa: el llamador espera a que el refetch del
   *  padre termine antes de reactivar los controles, para evitar la ventana
   *  en la que el panel muestra "sin repuestos" mientras el padre aun no
   *  refrescó (lo que invitaba a reintentar y crear un repuesto duplicado). */
  onRepuestosChanged: () => void | Promise<void>
  /** Cotizaciones de la orden. Con alguna vigente, cada repuesto dice si ya
   *  está dentro del presupuesto o suma aparte al cobro (migración 421). */
  cotizaciones?: CotizacionDeOrden[]
  /** Multimoneda S6: cotización única de la orden (la fija la primera línea en divisa). */
  tipoCambioOrden?: number | null
  /** La orden tiene alguna línea en divisa (repuesto o servicio): si no, va la cotización de hoy. */
  hayLineasDivisa?: boolean
  /** Montos de la orden para el aviso "Aplicar al total": los repuestos suman
   *  al monto igual que los servicios (migración 420). Sin ellos el aviso no
   *  se muestra. Solo tiene sentido junto con mostrarCostos. */
  montos?: {
    presupuesto: number | null
    costoFinal: number | null
    totalCobrado: number
    servicios: Array<{ cantidad: number; precioUnitario: number; incluidoEnPresupuesto?: boolean }>
  }
}

const ESTADOS_CERRADOS: string[] = [...ESTADOS_ENTREGA, "CANCELADO"]

export function OrdenRepuestosTab({ ordenId, repuestos, mostrarCostos = false, puedeCambiarPrecio = false, descuentoClientePct = 0, ordenEstado, onRepuestosChanged, montos, cotizaciones = [], tipoCambioOrden = null, hayLineasDivisa = false }: OrdenRepuestosTabProps) {
  const { formatPrice, rubro } = useCurrency()
  const { confirm, alert } = useModal()
  const ordenCerrada = !!ordenEstado && ESTADOS_CERRADOS.includes(ordenEstado)
  const [showAddRepuesto, setShowAddRepuesto] = useState(false)
  const [tipoRepuesto, setTipoRepuesto] = useState<"inventario" | "manual">("inventario")
  const [itemSeleccionado, setItemSeleccionado] = useState<InventarioOption | null>(null)
  // Bump para que el combobox vuelva a consultar el stock tras alta/baja.
  const [inventarioRefreshKey, setInventarioRefreshKey] = useState(0)
  const [updating, setUpdating] = useState(false)
  const [nuevoRepuesto, setNuevoRepuesto] = useState({ cantidad: 1, nombre: "" })
  // Divisa del repuesto manual (null = moneda local).
  const [monedaManual, setMonedaManual] = useState<"USD" | "EUR" | null>(null)
  const cotizacionNueva = useCotizacionLineaNueva(tipoCambioOrden, hayLineasDivisa)
  // Texto de la cantidad: se puede ver vacío mientras en nuevoRepuesto queda un número válido.
  const [cantidadDraft, setCantidadDraft] = useState("1")
  // null = sin completar. Un texto que no es un monto también queda en null, y se marca aparte.
  const [costoNuevo, setCostoNuevo] = useState<number | null>(null)
  const [ventaNueva, setVentaNueva] = useState<number | null>(null)
  const [montoInvalido, setMontoInvalido] = useState({ costo: false, venta: false })
  // Al limpiar el formulario se remonta el par precio/ganancia: guarda el porcentaje elegido.
  const [formVersion, setFormVersion] = useState(0)
  // Línea a la que se le está cambiando el precio de venta.
  const [editandoPrecio, setEditandoPrecio] = useState<{ id: string; venta: number | null } | null>(null)
  // null = todavía no respondió si ya está en el presupuesto (solo se pregunta
  // si la orden tiene cotización vigente).
  const [incluido, setIncluido] = useState<boolean | null>(null)
  const vigentes = cotizacionesVigentes(cotizaciones)
  const hayPresupuesto = vigentes.length > 0
  const numerosPresupuesto = vigentes.map((c) => c.numero_cotizacion).filter(Boolean).join(", ") || "presupuesto"
  // Carga en lote: tras agregar, el form queda abierto y el foco vuelve al buscador.
  const [focusSignal, setFocusSignal] = useState(0)
  const [ultimoAgregado, setUltimoAgregado] = useState<string | null>(null)
  // Cantidades optimistas por repuesto mientras el PATCH viaja.
  const [cantidadPendiente, setCantidadPendiente] = useState<Record<string, number>>({})
  const [ajustando, setAjustando] = useState<string | null>(null)
  const patchTimers = useRef<Record<string, number>>({})

  // Limpiar timers pendientes al desmontar para no patchear sobre un componente muerto.
  useEffect(() => {
    const timers = patchTimers.current
    return () => {
      Object.values(timers).forEach((t) => window.clearTimeout(t))
    }
  }, [])

  // El aviso de "agregado" se desvanece solo: es confirmacion, no un estado.
  useEffect(() => {
    if (!ultimoAgregado) return
    const t = window.setTimeout(() => setUltimoAgregado(null), 2500)
    return () => window.clearTimeout(t)
  }, [ultimoAgregado])

  const disponibleSeleccionado = itemSeleccionado ? disponibleDe(itemSeleccionado) : 0
  // Mismo criterio que el RPC add_repuesto_inventario (stock - reservado):
  // avisamos antes de mandar el POST en vez de esperar el 400 del servidor.
  const excedeStock =
    tipoRepuesto === "inventario" &&
    !!itemSeleccionado &&
    nuevoRepuesto.cantidad > disponibleSeleccionado

  // Margen del repuesto manual: solo se muestra si el operador cargó ambos
  // números, para no gritar "margen negativo" mientras todavía está tipeando.
  const margenManual =
    tipoRepuesto === "manual" && costoNuevo !== null && ventaNueva !== null ? ventaNueva - costoNuevo : null

  const resetForm = () => {
    setItemSeleccionado(null)
    setNuevoRepuesto({ cantidad: 1, nombre: "" })
    setCantidadDraft("1")
    setCostoNuevo(null)
    setVentaNueva(null)
    setMontoInvalido({ costo: false, venta: false })
    setIncluido(null)
    setMonedaManual(null)
    setFormVersion((v) => v + 1)
  }

  /** Precio con el que el servidor carga un producto en esta orden: el del inventario, con el
   *  descuento del cliente si es mayorista. */
  const precioParaElCliente = ({ precioVenta }: InventarioOption): number | null =>
    precioVenta != null && descuentoClientePct > 0 ? aplicarDescuento(precioVenta, descuentoClientePct) : (precioVenta ?? null)

  /** Al elegir un producto arranca con ese precio; cambiarlo vale solo para esta orden. */
  const elegirItem = (item: InventarioOption | null) => {
    setItemSeleccionado(item)
    setVentaNueva(item ? precioParaElCliente(item) : null)
    setMontoInvalido({ costo: false, venta: false })
  }

  /** Precio propio de la orden, o null si quedó el que le pone el servidor. */
  const precioDeEstaOrden = itemSeleccionado && ventaNueva !== precioParaElCliente(itemSeleccionado) ? ventaNueva : null

  // Un ítem o un precio en divisa sin cotización (o con la función apagada) no se puede cargar.
  const bloqueoDivisa = motivoBloqueoDivisa(
    tipoRepuesto === "inventario" ? itemSeleccionado?.moneda : monedaManual,
    cotizacionNueva
  )

  const handleAddRepuesto = async () => {
    if (tipoRepuesto === "inventario") {
      if (!itemSeleccionado || nuevoRepuesto.cantidad < 1) {
        await alert({
          title: "Datos incompletos",
          description: "Buscá y seleccioná un repuesto del inventario, e indicá la cantidad.",
          variant: "warning",
        })
        return
      }
      if (excedeStock) {
        await alert({
          title: "Stock insuficiente",
          description: `Solo hay ${cuantos(disponibleSeleccionado, "unidad disponible", "unidades disponibles")} de ${itemSeleccionado.nombre}.`,
          variant: "warning",
        })
        return
      }
    } else {
      if (!nuevoRepuesto.nombre.trim() || nuevoRepuesto.cantidad < 1) {
        await alert({
          title: "Datos incompletos",
          description: "Completá nombre, cantidad y precio",
          variant: "warning",
        })
        return
      }
    }
    if (montoInvalido.costo || montoInvalido.venta) {
      await alert({
        title: "Revisá el precio",
        description: "Hay un precio que no entendemos. Escribilo así: 15.000 o 15.000,50.",
        variant: "warning",
      })
      return
    }
    if (hayPresupuesto && incluido === null) {
      await alert({
        title: "Falta un dato",
        description: "Indicá si este repuesto ya está incluido en el presupuesto o si suma al cobro.",
        variant: "warning",
      })
      return
    }

    setUpdating(true)
    try {
      const payload = tipoRepuesto === "inventario"
        ? {
            tipo: "inventario",
            inventarioId: itemSeleccionado!.id,
            cantidad: nuevoRepuesto.cantidad,
            ...(precioDeEstaOrden !== null ? { precioVentaUnitario: precioDeEstaOrden } : {}),
            incluidoEnPresupuesto: hayPresupuesto && incluido === true,
          }
        : {
            tipo: "manual",
            nombre: nuevoRepuesto.nombre.trim(),
            cantidad: nuevoRepuesto.cantidad,
            precioUnitario: costoNuevo ?? 0,
            // Si no se completó, el servidor usa el costo como precio de venta.
            ...(ventaNueva !== null ? { precioVentaUnitario: ventaNueva } : {}),
            incluidoEnPresupuesto: hayPresupuesto && incluido === true,
            ...(monedaManual ? { moneda: monedaManual } : {}),
          }

      const res = await fetch(`/api/ordenes/${ordenId}/repuestos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })

      if (res.ok) {
        const nombreAgregado = tipoRepuesto === "inventario"
          ? itemSeleccionado!.nombre
          : nuevoRepuesto.nombre.trim()
        // Esperamos el refetch del padre antes de limpiar el formulario: si no,
        // el panel muestra brevemente "no hay repuestos agregados" sin ningun
        // indicador de carga, lo que invita a reintentar y duplicar el alta.
        await onRepuestosChanged?.()
        resetForm()
        // Carga en lote: el formulario NO se cierra. Una reparacion tipica lleva
        // varios repuestos y cerrar el panel obligaba a reabrirlo cada vez.
        setInventarioRefreshKey((k) => k + 1) // Refresh inventory stock on next open
        setUltimoAgregado(nombreAgregado)
        if (tipoRepuesto === "inventario") setFocusSignal((k) => k + 1)
      } else {
        const error = await res.json()
        await alert({
          title: "Error",
          description: error.error || "Error al agregar repuesto",
          variant: "error",
        })
      }
    } catch (error) {
      console.error("Error adding repuesto:", error)
      await alert({ title: "Error", description: "Se cortó la conexión. Fijate si el repuesto quedó en la lista antes de agregarlo de nuevo.", variant: "error" })
    } finally {
      setUpdating(false)
    }
  }

  const handleRemoveRepuesto = async (repuestoId: string) => {
    const confirmed = await confirm({
      title: "Eliminar repuesto",
      description: "¿Estás seguro de eliminar este repuesto de la orden?",
      confirmText: "Eliminar",
      variant: "danger",
    })
    if (!confirmed) return

    setUpdating(true)
    try {
      const res = await fetch(
        `/api/ordenes/${ordenId}/repuestos?repuestoId=${repuestoId}`,
        { method: "DELETE" }
      )
      if (res.ok) {
        // Mismo tratamiento que al agregar: esperar el refetch antes de
        // reactivar los controles evita la ventana de estado enganoso.
        await onRepuestosChanged?.()
        setInventarioRefreshKey((k) => k + 1) // Refresh inventory stock on next open
      } else {
        const error = await res.json()
        await alert({ title: "Error", description: error.error || "Error al eliminar repuesto", variant: "error" })
      }
    } catch (error) {
      console.error("Error removing repuesto:", error)
      await alert({ title: "Error", description: "Error al eliminar repuesto", variant: "error" })
    } finally {
      setUpdating(false)
    }
  }

  const handleToggleIncluido = async (repuesto: Repuesto) => {
    setUpdating(true)
    try {
      const res = await fetch(`/api/ordenes/${ordenId}/repuestos?repuestoId=${repuesto.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ incluidoEnPresupuesto: !repuesto.incluidoEnPresupuesto }),
      })
      if (!res.ok) {
        const error = await res.json().catch(() => ({}))
        await alert({ title: "Error", description: error.error || "No se pudo cambiar el repuesto", variant: "error" })
      }
      await onRepuestosChanged?.()
    } finally {
      setUpdating(false)
    }
  }

  const handleGuardarPrecio = async () => {
    if (!editandoPrecio) return
    const precio = editandoPrecio.venta
    if (precio === null) {
      await alert({ title: "Datos incompletos", description: "Escribí el precio de venta.", variant: "warning" })
      return
    }
    setUpdating(true)
    try {
      const res = await fetch(`/api/ordenes/${ordenId}/repuestos?repuestoId=${editandoPrecio.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ precioVentaUnitario: precio }),
      })
      if (!res.ok) {
        const error = await res.json().catch(() => ({}))
        await alert({ title: "Error", description: error.error || "No se pudo cambiar el precio", variant: "error" })
        return
      }
      await onRepuestosChanged?.()
      setEditandoPrecio(null)
    } catch (error) {
      console.error("Error updating repuesto precio:", error)
      await alert({ title: "Error", description: "No se pudo cambiar el precio", variant: "error" })
    } finally {
      setUpdating(false)
    }
  }

  /** Costo de una línea en la moneda en que se edita su precio. null si el rol no ve costos. */
  const costoParaEditar = (repuesto: Repuesto) => {
    if (!mostrarCostos || !repuesto.precioUnitario) return null
    const costo = Number(repuesto.precioUnitario)
    if (!repuesto.monedaOrigen) return costo
    return repuesto.tipoCambio ? costo / Number(repuesto.tipoCambio) : null
  }

  /** Cantidad a mostrar: la optimista si hay un PATCH en vuelo, si no la del servidor. */
  const cantidadDe = (repuesto: Repuesto) =>
    cantidadPendiente[repuesto.id] ?? repuesto.cantidad

  /**
   * Stepper de cantidad. Pinta el cambio al instante y agrupa los clicks
   * rapidos en un solo PATCH: tocar "+" cuatro veces manda una peticion con 5,
   * no cuatro peticiones que compiten por la misma reserva de stock.
   */
  const handleCantidadChange = (repuesto: Repuesto, nuevaCantidad: number) => {
    if (nuevaCantidad < 1 || ordenCerrada) return

    setCantidadPendiente((prev) => ({ ...prev, [repuesto.id]: nuevaCantidad }))

    if (patchTimers.current[repuesto.id]) {
      window.clearTimeout(patchTimers.current[repuesto.id])
    }

    patchTimers.current[repuesto.id] = window.setTimeout(async () => {
      delete patchTimers.current[repuesto.id]
      setAjustando(repuesto.id)
      try {
        const res = await fetch(
          `/api/ordenes/${ordenId}/repuestos?repuestoId=${repuesto.id}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ cantidad: nuevaCantidad }),
          }
        )

        if (!res.ok) {
          const error = await res.json().catch(() => ({}))
          await alert({
            title: "No se pudo cambiar la cantidad",
            description: error.error || "Error al actualizar la cantidad",
            variant: "error",
          })
        }
        // Tanto en exito como en error refrescamos: el servidor es la verdad y
        // asi la cantidad optimista no queda pegada si el PATCH fue rechazado.
        await onRepuestosChanged?.()
        setInventarioRefreshKey((k) => k + 1)
      } catch (error) {
        console.error("Error updating repuesto cantidad:", error)
        await onRepuestosChanged?.()
      } finally {
        setAjustando(null)
        setCantidadPendiente((prev) => {
          const next = { ...prev }
          delete next[repuesto.id]
          return next
        })
      }
    }, 500)
  }

  // Los importes que se muestran son los de VENTA: son los que se le cobran al
  // cliente y los que se suman al total en la entrega. El costo se muestra
  // aparte, como referencia de margen.
  //
  // Una fila anterior a la migración 286 no tiene precio de venta y cae al
  // costo, que el servidor oculta a los roles sin acceso a inventario. Cuando
  // eso pasa no hay precio que mostrar: el subtotal se oculta en vez de
  // publicar un número que le falta un sumando.
  const preciosDeVenta = (repuestos || []).map((r) => precioVentaRepuesto(r))
  const subtotalCompleto = preciosDeVenta.every((p) => p !== null)
  const subtotalRepuestos = (repuestos || []).reduce(
    (sum, r, i) => sum + cantidadDe(r) * (preciosDeVenta[i] ?? 0),
    0
  )
  const subtotalCosto = repuestos?.reduce(
    (sum, r) => sum + cantidadDe(r) * Number(r.precioUnitario ?? 0),
    0
  ) || 0

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base">Repuestos utilizados</CardTitle>
          {!showAddRepuesto && (
            <Button size="sm" variant="outline" onClick={() => setShowAddRepuesto(true)}>
              <Plus className="h-4 w-4 mr-1" />
              Agregar
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {mostrarCostos && montos && ordenEstado && (
          <AplicarAlTotalAviso
            ordenId={ordenId}
            estado={ordenEstado}
            presupuesto={montos.presupuesto}
            costoFinal={montos.costoFinal}
            totalCobrado={montos.totalCobrado}
            sumaLineas={sumaLineasOrden({ servicios: montos.servicios, repuestos, cotizaciones })}
            cantidadLineas={montos.servicios.length + (repuestos?.length ?? 0)}
            onAplicado={onRepuestosChanged}
          />
        )}
        {showAddRepuesto && (
          <div className="mb-4 p-3 border rounded-lg space-y-3 bg-muted/30">
            <div className="flex gap-1 p-1 bg-muted rounded-lg w-fit">
              <button
                type="button"
                onClick={() => {
                  if (tipoRepuesto === "inventario") return
                  setTipoRepuesto("inventario")
                  elegirItem(itemSeleccionado)
                }}
                className={`px-3 py-1.5 text-sm rounded-md transition-colors ${
                  tipoRepuesto === "inventario"
                    ? "bg-background shadow-sm font-medium"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Del inventario
              </button>
              <button
                type="button"
                onClick={() => {
                  if (tipoRepuesto === "manual") return
                  setTipoRepuesto("manual")
                  setVentaNueva(null)
                  setMontoInvalido({ costo: false, venta: false })
                }}
                className={`px-3 py-1.5 text-sm rounded-md transition-colors ${
                  tipoRepuesto === "manual"
                    ? "bg-background shadow-sm font-medium"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Manual
              </button>
            </div>

            {tipoRepuesto === "inventario" ? (
              <div className="space-y-3">
                <div>
                  <Label className="text-xs">Repuesto</Label>
                  <InventarioSearchCombobox
                    value={itemSeleccionado}
                    onChange={elegirItem}
                    disabled={updating}
                    refreshKey={inventarioRefreshKey}
                    focusSignal={focusSignal}
                  />
                </div>
                {itemSeleccionado && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="repuesto-inventario-cantidad" className="text-xs">Cantidad</Label>
                      <Input
                        id="repuesto-inventario-cantidad"
                        type="number"
                        min="1"
                        max={disponibleSeleccionado}
                        aria-invalid={excedeStock}
                        value={cantidadDraft}
                        onChange={(e) => {
                          setCantidadDraft(e.target.value)
                          setNuevoRepuesto({ ...nuevoRepuesto, cantidad: parseInt(e.target.value, 10) || 1 })
                        }}
                      />
                    </div>
                    {mostrarCostos && itemSeleccionado.precioCompra !== null && (
                      <div>
                        <Label className="text-xs">Costo total</Label>
                        <div className="flex h-10 items-center rounded-md border border-dashed px-3 text-sm font-medium">
                          {itemSeleccionado.moneda
                            ? cotizacionNueva.tipoCambio != null
                              ? formatPrice(convertirALocal(itemSeleccionado.precioCompra, cotizacionNueva.tipoCambio, cotizacionNueva.unidad) * nuevoRepuesto.cantidad)
                              : "—"
                            : formatPrice(itemSeleccionado.precioCompra * nuevoRepuesto.cantidad)}
                        </div>
                      </div>
                    )}
                    <PrecioVentaRepuesto
                      key={`${itemSeleccionado.id}-${formVersion}`}
                      id="repuesto-inventario-venta"
                      etiqueta={`Precio de venta${itemSeleccionado.moneda ? ` (${itemSeleccionado.moneda})` : ""}`}
                      ayuda={puedeCambiarPrecio ? "Solo para esta orden: el inventario no cambia" : "Solo un administrador puede cambiarlo"}
                      venta={ventaNueva}
                      onVentaChange={(venta, invalido) => {
                        setVentaNueva(venta)
                        setMontoInvalido((prev) => ({ ...prev, venta: invalido }))
                      }}
                      costo={mostrarCostos ? itemSeleccionado.precioCompra : null}
                      disabled={!puedeCambiarPrecio}
                    />
                  </div>
                )}
                {itemSeleccionado && (
                  <AvisoPrecioMayorista
                    pct={descuentoClientePct}
                    lista={itemSeleccionado.precioVenta ?? null}
                    precio={ventaNueva}
                    moneda={itemSeleccionado.moneda}
                  />
                )}
                {itemSeleccionado?.moneda && (
                  <AvisoConversion
                    moneda={itemSeleccionado.moneda}
                    precioOrigen={precioDeEstaOrden ?? precioParaElCliente(itemSeleccionado)}
                    nombre={itemSeleccionado.nombre}
                    cotizacion={cotizacionNueva}
                  />
                )}
                {excedeStock && (
                  <p className="flex items-center gap-1.5 text-xs text-destructive-text">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    Solo hay {cuantos(disponibleSeleccionado, "disponible", "disponibles")} de este repuesto.
                  </p>
                )}
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-3">
                  <Label htmlFor="repuesto-manual-nombre" className="text-xs">Nombre del repuesto</Label>
                  <Input
                    id="repuesto-manual-nombre"
                    placeholder={ejemplosTextos(rubro).repuesto}
                    value={nuevoRepuesto.nombre}
                    onChange={(e) => setNuevoRepuesto({ ...nuevoRepuesto, nombre: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="repuesto-manual-cantidad" className="text-xs">Cantidad</Label>
                  <Input
                    id="repuesto-manual-cantidad"
                    type="number"
                    min="1"
                    value={cantidadDraft}
                    onChange={(e) => {
                      setCantidadDraft(e.target.value)
                      setNuevoRepuesto({ ...nuevoRepuesto, cantidad: parseInt(e.target.value, 10) || 1 })
                    }}
                  />
                </div>
                {cotizacionNueva.habilitada && cotizacionNueva.monedaExtranjera && (
                  <div className="sm:col-span-3">
                    <Label className="text-xs">Moneda de los precios</Label>
                    <div className="mt-1 inline-flex rounded-lg border bg-muted p-0.5">
                      {([null, cotizacionNueva.monedaExtranjera] as const).map((m) => (
                        <button
                          key={m ?? "local"}
                          type="button"
                          onClick={() => setMonedaManual(m)}
                          className={`px-3 py-1 text-sm rounded-md transition-colors ${
                            monedaManual === m ? "bg-background shadow-sm font-medium" : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {m ?? "Moneda local"}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div>
                  <Label htmlFor="repuesto-manual-costo" className="text-xs">Costo unitario{monedaManual ? ` (${monedaManual})` : ""}</Label>
                  <MoneyInput
                    id="repuesto-manual-costo"
                    value={costoNuevo}
                    onValueChange={(costo, { invalido }) => {
                      setCostoNuevo(costo)
                      setMontoInvalido((prev) => ({ ...prev, costo: invalido }))
                    }}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">Lo que pagaste</p>
                </div>
                <PrecioVentaRepuesto
                  key={`manual-${formVersion}`}
                  id="repuesto-manual-venta"
                  etiqueta={`Precio de venta${monedaManual ? ` (${monedaManual})` : ""}`}
                  ayuda="Lo que le cobrás"
                  venta={ventaNueva}
                  onVentaChange={(venta, invalido) => {
                    setVentaNueva(venta)
                    setMontoInvalido((prev) => ({ ...prev, venta: invalido }))
                  }}
                  costo={costoNuevo}
                />
                {monedaManual && (
                  <div className="sm:col-span-3">
                    <AvisoConversion
                      moneda={monedaManual}
                      precioOrigen={ventaNueva ?? costoNuevo}
                      nombre={nuevoRepuesto.nombre.trim() || "El repuesto"}
                      cotizacion={cotizacionNueva}
                    />
                  </div>
                )}
                {margenManual !== null && !monedaManual && (
                  <div className="sm:col-span-3">
                    <p className="text-xs text-muted-foreground">
                      Margen por unidad:{" "}
                      <span className={margenManual < 0 ? "text-destructive-text font-medium" : "font-medium"}>
                        {formatPrice(margenManual)}
                      </span>
                      {margenManual < 0 && " — estarías vendiendo por debajo del costo"}
                    </p>
                  </div>
                )}
              </div>
            )}

            {hayPresupuesto && (
              <PreguntaIncluidoEnPresupuesto
                idPrefix={`repuesto-${ordenId}`}
                presupuestos={numerosPresupuesto}
                value={incluido}
                onChange={setIncluido}
              />
            )}

            <div className="flex items-center gap-2">
              <Button size="sm" onClick={handleAddRepuesto} disabled={updating || excedeStock || bloqueoDivisa !== null}>
                Agregar
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setShowAddRepuesto(false)
                  setTipoRepuesto("inventario")
                  setUltimoAgregado(null)
                  resetForm()
                }}
              >
                Listo
              </Button>
              {ultimoAgregado && (
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Check className="h-3.5 w-3.5 text-success-text" />
                  Agregado: {ultimoAgregado}
                </span>
              )}
            </div>
          </div>
        )}

        {repuestos && repuestos.length > 0 ? (
          <div className="space-y-2">
            {repuestos.map((repuesto) => {
              const precioVenta = precioVentaRepuesto(repuesto)
              return (
              <div key={repuesto.id} className="border rounded-lg">
              <div className="flex items-center justify-between p-3">
                <div className="min-w-0">
                  <div className="font-medium flex items-center gap-2">
                    <span className="truncate">{repuesto.inventario?.nombre || repuesto.nombre}</span>
                    {!repuesto.inventario && (
                      <span className="text-xs bg-muted px-1.5 py-0.5 rounded text-muted-foreground shrink-0">
                        Manual
                      </span>
                    )}
                    {hayPresupuesto && (
                      <MarcaIncluidoEnPresupuesto
                        incluido={!!repuesto.incluidoEnPresupuesto}
                        disabled={updating}
                        onToggle={() => handleToggleIncluido(repuesto)}
                      />
                    )}
                  </div>
                  <div className="text-sm text-muted-foreground">
                    {cantidadDe(repuesto)} × {precioVenta === null ? "Sin precio" : formatPrice(precioVenta)}
                    {mostrarCostos && (
                      <span className="ml-2 text-xs">
                        (costo {formatPrice(Number(repuesto.precioUnitario ?? 0))})
                      </span>
                    )}
                    {repuesto.monedaOrigen && (
                      <span className="ml-2">
                        <DetalleLineaDivisa moneda={repuesto.monedaOrigen} precioOrigen={repuesto.precioOrigen} tipoCambio={repuesto.tipoCambio} />
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {!ordenCerrada && (
                    <div className="flex items-center rounded-md border">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 rounded-r-none"
                        aria-label={`Quitar una unidad de ${repuesto.inventario?.nombre || repuesto.nombre}`}
                        disabled={updating || cantidadDe(repuesto) <= 1}
                        onClick={() => handleCantidadChange(repuesto, cantidadDe(repuesto) - 1)}
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </Button>
                      <span
                        aria-live="polite"
                        className={`min-w-8 text-center text-sm tabular-nums ${
                          ajustando === repuesto.id ? "text-muted-foreground" : ""
                        }`}
                      >
                        {cantidadDe(repuesto)}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 rounded-l-none"
                        aria-label={`Agregar una unidad de ${repuesto.inventario?.nombre || repuesto.nombre}`}
                        disabled={updating}
                        onClick={() => handleCantidadChange(repuesto, cantidadDe(repuesto) + 1)}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                  <span className="font-semibold">
                    {precioVenta === null
                      ? "Sin precio"
                      : formatPrice(cantidadDe(repuesto) * precioVenta)}
                  </span>
                  {puedeCambiarPrecio && !ordenCerrada && (
                    <IconButton
                      label="Cambiar precio de venta"
                      variant="ghost"
                      className="h-8 w-8"
                      disabled={updating}
                      onClick={() => {
                        const actual = repuesto.monedaOrigen ? repuesto.precioOrigen : precioVenta
                        setEditandoPrecio(
                          editandoPrecio?.id === repuesto.id ? null : { id: repuesto.id, venta: actual != null ? Number(actual) : null }
                        )
                      }}
                    >
                      <Pencil className="h-4 w-4" />
                    </IconButton>
                  )}
                  <IconButton label="Quitar repuesto" variant="ghost" className="h-8 w-8" disabled={updating} onClick={() => handleRemoveRepuesto(repuesto.id)}>
                    <Trash2 className="h-4 w-4 text-destructive-text" />
                  </IconButton>
                </div>
              </div>
              {editandoPrecio?.id === repuesto.id && !ordenCerrada && (
                <div className="space-y-3 border-t p-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <PrecioVentaRepuesto
                      id={`repuesto-precio-${repuesto.id}`}
                      etiqueta={`Precio de venta por unidad${repuesto.monedaOrigen ? ` (${repuesto.monedaOrigen})` : ""}`}
                      ayuda={repuesto.inventario ? "Solo para esta orden: el inventario no cambia" : undefined}
                      venta={editandoPrecio.venta}
                      onVentaChange={(venta) => setEditandoPrecio({ id: repuesto.id, venta })}
                      costo={costoParaEditar(repuesto)}
                      disabled={updating}
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={handleGuardarPrecio} disabled={updating}>Guardar precio</Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditandoPrecio(null)} disabled={updating}>Cancelar</Button>
                  </div>
                </div>
              )}
              </div>
              )
            })}
            <div className="pt-3 border-t space-y-1">
              {subtotalCompleto && (
                <div className="flex justify-between font-semibold">
                  <span>Subtotal repuestos</span>
                  <span>{formatPrice(subtotalRepuestos)}</span>
                </div>
              )}
              {mostrarCostos && (
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Costo · margen</span>
                  <span>
                    {formatPrice(subtotalCosto)} ·{" "}
                    <span className={subtotalRepuestos - subtotalCosto < 0 ? "text-destructive-text" : ""}>
                      {formatPrice(subtotalRepuestos - subtotalCosto)}
                    </span>
                  </span>
                </div>
              )}
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground text-center py-4">
            No hay repuestos agregados
          </p>
        )}
      </CardContent>
    </Card>
  )
}
