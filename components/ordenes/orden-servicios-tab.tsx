"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { MoneyInput } from "@/components/ui/money-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Plus, Trash2 } from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { sumaLineasOrden, cotizacionesVigentes, type CotizacionDeOrden } from "@/lib/servicios/suma-lineas-orden"
import { MarcaIncluidoEnPresupuesto, PreguntaIncluidoEnPresupuesto } from "./incluido-en-presupuesto"
import { AplicarAlTotalAviso } from "./aplicar-al-total-aviso"
import { AvisoNoCargo } from "./aviso-no-cargo"
import { pedirApi } from "@/lib/pedir-api"
import { useModal } from "@/contexts/modal-context"
import { AvisoConversion, DetalleLineaDivisa, motivoBloqueoDivisa, useCotizacionLineaNueva } from "./divisa-orden"
import { SelectorVariante } from "@/components/servicios/selector-variante"
import { leerVariantes, varianteParaEquipo, type VarianteServicio } from "@/lib/servicios/variantes"
import { AvisoPrecioMayorista } from "./precio-mayorista"
import { aplicarDescuento } from "@/lib/precios"

interface ServicioOrdenLinea {
  id: string
  servicioId?: string | null
  nombre: string
  cantidad: number
  precioUnitario: number
  incluidoEnPresupuesto?: boolean
  /** Multimoneda S6: foto de origen de una línea en divisa. */
  monedaOrigen?: "USD" | "EUR" | null
  precioOrigen?: number | null
  tipoCambio?: number | null
}

interface OrdenServiciosTabProps {
  ordenId: string
  servicios: ServicioOrdenLinea[]
  /** costo_final actual de la orden (puede ser null). Se compara contra el
   *  subtotal de las lineas para decidir si hace falta ofrecer "Aplicar al
   *  total" — ver lib/servicios/sincronizar-costo-final.ts, que no actualiza
   *  costo_final en silencio si la orden ya tiene cobros o si el costo fue
   *  editado a mano. */
  costoFinal: number | null
  /** presupuesto actual de la orden. Antes de APROBADO es el monto VIVO: es lo
   *  que las lineas de servicio alimentan y contra lo que se compara el
   *  subtotal — ver calcularMontoSincronizado. */
  presupuesto: number | null
  /** Decide cual de los dos montos esta vivo. En estados terminales no hay
   *  ninguno y la tab no ofrece sincronizar nada. */
  estado: string
  /** total_cobrado de la orden. Se muestra en el banner de "Aplicar al total"
   *  y en su confirmación: el backend (PUT /api/ordenes/[id]) rechaza bajar
   *  costo_final por debajo de este monto, así que el operador tiene que ver
   *  el número antes de disparar el pedido. */
  totalCobrado: number
  /** Repuestos de la orden: suman al monto igual que los servicios (migración
   *  420), así que el aviso "Aplicar al total" compara contra los dos. */
  repuestos?: Array<{ cantidad: number; precioVentaUnitario?: number | null; precioUnitario?: number | null; incluidoEnPresupuesto?: boolean }>
  /** Cotizaciones de la orden. Con alguna vigente, cada línea dice si ya está
   *  dentro del presupuesto o suma aparte al cobro (migración 421). */
  cotizaciones?: CotizacionDeOrden[]
  /** Puede devolver una promesa: el llamador espera a que el refetch del
   *  padre termine antes de reactivar los controles, para evitar la ventana
   *  en la que el panel muestra "sin servicios" mientras el padre aun no
   *  refrescó (lo que invitaba a reintentar y crear un servicio duplicado). */
  onServiciosChanged: () => void | Promise<void>
  /** Multimoneda S6: cotización única de la orden y si ya tiene líneas en divisa. */
  tipoCambioOrden?: number | null
  hayLineasDivisa?: boolean
  /** Equipo de la orden ("Apple iPhone 12"): elige solo la variante de precio que coincide (448). */
  equipo?: string | null
  /** % del cliente mayorista: los servicios del catálogo entran con ese descuento. */
  descuentoClientePct?: number
}

export function OrdenServiciosTab({ ordenId, servicios, costoFinal, presupuesto, estado, totalCobrado, repuestos = [], cotizaciones = [], onServiciosChanged, tipoCambioOrden = null, hayLineasDivisa = false, equipo = null, descuentoClientePct = 0 }: OrdenServiciosTabProps) {
  const { formatPrice } = useCurrency()
  const cotizacionNueva = useCotizacionLineaNueva(tipoCambioOrden, hayLineasDivisa)
  // Divisa del servicio manual (null = moneda local).
  const [monedaManual, setMonedaManual] = useState<"USD" | "EUR" | null>(null)
  const { confirm, alert } = useModal()
  const [showAddServicio, setShowAddServicio] = useState(false)
  const [tipoServicio, setTipoServicio] = useState<"catalogo" | "manual">("catalogo")
  const [catalogo, setCatalogo] = useState<any[]>([])
  const [catalogoLoaded, setCatalogoLoaded] = useState(false)
  const [errorCatalogo, setErrorCatalogo] = useState(false)
  const [intentoCatalogo, setIntentoCatalogo] = useState(0)
  const [updating, setUpdating] = useState(false)
  // Recuerda si la ultima alta/baja en esta sesion volvio con
  // costoFinalActualizado:false (ver requiereAplicarAlTotal mas abajo).
  const [montoNoSincronizado, setMontoNoSincronizado] = useState(false)
  const [nuevoServicio, setNuevoServicio] = useState({
    servicioId: "",
    cantidad: 1,
    nombre: "",
    guardarEnCatalogo: false,
  })
  // Texto de la cantidad: se puede ver vacío mientras en nuevoServicio queda un número válido.
  const [cantidadDraft, setCantidadDraft] = useState("1")
  // null = sin completar. Un texto que no es un monto también queda en null, y se marca aparte.
  const [precio, setPrecio] = useState<number | null>(null)
  const [precioInvalido, setPrecioInvalido] = useState(false)
  // Variante de precio elegida del servicio del catálogo (448); null = precio general.
  const [variante, setVariante] = useState<{ nombre: string; auto: boolean } | null>(null)
  // null = todavía no respondió si ya está en el presupuesto (solo se pregunta
  // si la orden tiene cotización vigente).
  const [incluido, setIncluido] = useState<boolean | null>(null)
  const vigentes = cotizacionesVigentes(cotizaciones)
  const hayPresupuesto = vigentes.length > 0
  const numerosPresupuesto = vigentes.map((c) => c.numero_cotizacion).filter(Boolean).join(", ") || "presupuesto"

  // Lazy load catalogo only when add form is opened
  useEffect(() => {
    if (showAddServicio && !catalogoLoaded) {
      pedirApi("/api/servicios", { cache: "no-store" }, "No pudimos cargar los servicios.")
        .then((res) => res.json())
        .then((data) => {
          setCatalogo(data.servicios ?? [])
          setErrorCatalogo(false)
          setCatalogoLoaded(true)
        })
        .catch(() => setErrorCatalogo(true))
    }
  }, [showAddServicio, catalogoLoaded, intentoCatalogo])

  const servicioCatalogo = catalogo.find((c) => c.id === nuevoServicio.servicioId) ?? null
  const variantesCatalogo: VarianteServicio[] = leerVariantes(servicioCatalogo?.variantes)
  const monedaLinea: "USD" | "EUR" | null =
    tipoServicio === "catalogo" ? (servicioCatalogo?.moneda ?? null) : monedaManual
  const bloqueoDivisa = motivoBloqueoDivisa(monedaLinea, cotizacionNueva)

  const cambiarPrecio = (monto: number | null) => {
    setPrecio(monto)
    setPrecioInvalido(false)
  }

  /** Precio del catálogo para este cliente: con su descuento si es mayorista. */
  const precioDeCatalogo = (lista: number) =>
    descuentoClientePct > 0 ? aplicarDescuento(lista, descuentoClientePct) : lista
  const precioDeLista = servicioCatalogo
    ? (variantesCatalogo.find((v) => v.nombre === variante?.nombre)?.precio ?? Number(servicioCatalogo.precio))
    : null

  const handleAddServicio = async () => {
    if (tipoServicio === "catalogo") {
      if (!nuevoServicio.servicioId || nuevoServicio.cantidad < 1) {
        await alert({
          title: "Datos incompletos",
          description: "Seleccioná un servicio y cantidad",
          variant: "warning",
        })
        return
      }
    } else {
      if (!nuevoServicio.nombre.trim() || nuevoServicio.cantidad < 1) {
        await alert({
          title: "Datos incompletos",
          description: "Completá nombre, cantidad y precio",
          variant: "warning",
        })
        return
      }
    }
    if (precioInvalido) {
      await alert({
        title: "Revisá el precio",
        description: "No entendemos ese precio. Escribilo así: 15.000 o 15.000,50.",
        variant: "warning",
      })
      return
    }
    if (hayPresupuesto && incluido === null) {
      await alert({
        title: "Falta un dato",
        description: "Indicá si este servicio ya está incluido en el presupuesto o si suma al cobro.",
        variant: "warning",
      })
      return
    }

    setUpdating(true)
    try {
      const payload = tipoServicio === "catalogo"
        ? {
            tipo: "catalogo",
            servicioId: nuevoServicio.servicioId,
            ...(variante ? { variante: variante.nombre } : {}),
            cantidad: nuevoServicio.cantidad,
            // El precio del catalogo es un default: lo que haya quedado en el
            // input (editado o no) es lo que se manda. En divisa, va en esa divisa.
            ...(monedaLinea
              ? { precioOrigen: precio ?? 0 }
              : { precioUnitario: precio ?? 0 }),
            incluidoEnPresupuesto: hayPresupuesto && incluido === true,
          }
        : {
            tipo: "manual",
            nombre: nuevoServicio.nombre.trim(),
            cantidad: nuevoServicio.cantidad,
            precioUnitario: precio ?? 0,
            guardarEnCatalogo: nuevoServicio.guardarEnCatalogo,
            incluidoEnPresupuesto: hayPresupuesto && incluido === true,
            ...(monedaManual ? { moneda: monedaManual } : {}),
          }

      const res = await fetch(`/api/ordenes/${ordenId}/servicios`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })

      if (res.ok) {
        const data = await res.json()
        // Si el backend no pudo sincronizar costo_final (cobros o edicion a
        // mano de por medio), lo recordamos para esta sesion.
        setMontoNoSincronizado(data.montoActualizado === false)
        // Esperamos el refetch del padre antes de cerrar el formulario: si no,
        // el panel muestra brevemente "no hay servicios agregados" sin ningun
        // indicador de carga, lo que invita a reintentar y duplicar el alta.
        await onServiciosChanged?.()
        setNuevoServicio({ servicioId: "", cantidad: 1, nombre: "", guardarEnCatalogo: false })
        setVariante(null)
        setMonedaManual(null)
        setCantidadDraft("1")
        cambiarPrecio(null)
        setShowAddServicio(false)
        setIncluido(null)
        setCatalogoLoaded(false) // Por si se guardó un servicio nuevo en el catalogo
      } else {
        const error = await res.json()
        await alert({
          title: "Error",
          description: error.error || "Error al agregar servicio",
          variant: "error",
        })
      }
    } catch (error) {
      console.error("Error adding servicio:", error)
      await alert({ title: "Error", description: "No pudimos agregar el servicio. Probá de nuevo.", variant: "error" })
    } finally {
      setUpdating(false)
    }
  }

  const handleRemoveServicio = async (servicioOrdenId: string) => {
    const confirmed = await confirm({
      title: "Eliminar servicio",
      description: "¿Estás seguro de eliminar este servicio de la orden?",
      confirmText: "Eliminar",
      variant: "danger",
    })
    if (!confirmed) return

    setUpdating(true)
    try {
      const res = await fetch(
        `/api/ordenes/${ordenId}/servicios?servicioOrdenId=${servicioOrdenId}`,
        { method: "DELETE" }
      )
      if (res.ok) {
        const data = await res.json()
        // Idem alta: si el backend no pudo sincronizar costo_final, lo
        // recordamos para esta sesion (ver requiereAplicarAlTotal).
        setMontoNoSincronizado(data.montoActualizado === false)
        // Mismo tratamiento que al agregar: esperar el refetch antes de
        // reactivar los controles evita la ventana de estado enganoso.
        await onServiciosChanged?.()
      } else {
        const error = await res.json()
        await alert({ title: "Error", description: error.error || "Error al eliminar servicio", variant: "error" })
      }
    } catch (error) {
      console.error("Error removing servicio:", error)
      await alert({ title: "Error", description: "Error al eliminar servicio", variant: "error" })
    } finally {
      setUpdating(false)
    }
  }

  const subtotalServicios = servicios?.reduce(
    (sum, s) => sum + s.cantidad * s.precioUnitario,
    0
  ) || 0
  const sumaLineas = sumaLineasOrden({ servicios, repuestos, cotizaciones })

  const handleToggleIncluido = async (servicio: ServicioOrdenLinea) => {
    setUpdating(true)
    try {
      const res = await fetch(`/api/ordenes/${ordenId}/servicios`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ servicioOrdenId: servicio.id, incluidoEnPresupuesto: !servicio.incluidoEnPresupuesto }),
      })
      if (res.ok) {
        const data = await res.json()
        setMontoNoSincronizado(data.montoActualizado === false)
        await onServiciosChanged?.()
      } else {
        const error = await res.json().catch(() => ({}))
        await alert({ title: "Error", description: error.error || "No se pudo cambiar el servicio", variant: "error" })
      }
    } finally {
      setUpdating(false)
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base">Servicios realizados</CardTitle>
          {!showAddServicio && (
            <Button size="sm" variant="outline" onClick={() => setShowAddServicio(true)}>
              <Plus className="h-4 w-4 mr-1" />
              Agregar
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        <AplicarAlTotalAviso
          ordenId={ordenId}
          estado={estado}
          presupuesto={presupuesto}
          costoFinal={costoFinal}
          totalCobrado={totalCobrado}
          sumaLineas={sumaLineas}
          cantidadLineas={(servicios?.length ?? 0) + repuestos.length}
          forzar={montoNoSincronizado}
          onAplicado={async () => {
            setMontoNoSincronizado(false)
            await onServiciosChanged?.()
          }}
        />

        {showAddServicio && (
          <div className="mb-4 p-3 border rounded-lg space-y-3 bg-muted/30">
            <div className="flex gap-1 p-1 bg-muted rounded-lg w-fit">
              <button
                type="button"
                onClick={() => {
                  setTipoServicio("catalogo")
                  setPrecioInvalido(false)
                }}
                className={`px-3 py-1.5 text-sm rounded-md transition-colors ${
                  tipoServicio === "catalogo"
                    ? "bg-background shadow-sm font-medium"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Del catálogo
              </button>
              <button
                type="button"
                onClick={() => {
                  setTipoServicio("manual")
                  setPrecioInvalido(false)
                }}
                className={`px-3 py-1.5 text-sm rounded-md transition-colors ${
                  tipoServicio === "manual"
                    ? "bg-background shadow-sm font-medium"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Manual
              </button>
            </div>

            {tipoServicio === "catalogo" && errorCatalogo ? (
              <AvisoNoCargo que="los servicios" onReintentar={() => setIntentoCatalogo((n) => n + 1)}>
                También podés cargarlo a mano.
              </AvisoNoCargo>
            ) : tipoServicio === "catalogo" ? (
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-3">
                  <Label htmlFor="servicio-catalogo" className="text-xs">Servicio</Label>
                  <Select
                    value={nuevoServicio.servicioId || "none"}
                    onValueChange={(value) => {
                      setVariante(null)
                      if (value === "none") {
                        setNuevoServicio({ ...nuevoServicio, servicioId: "" })
                        return
                      }
                      const servicio = catalogo.find((s) => s.id === value)
                      // Si el servicio tiene precios por modelo y uno coincide con el
                      // equipo de la orden, arranca con ese.
                      const auto = servicio ? varianteParaEquipo(leerVariantes(servicio.variantes), equipo) : null
                      if (auto) setVariante({ nombre: auto.nombre, auto: true })
                      setNuevoServicio({ ...nuevoServicio, servicioId: value })
                      if (servicio) cambiarPrecio(precioDeCatalogo(auto ? auto.precio : Number(servicio.precio)))
                    }}
                  >
                    <SelectTrigger id="servicio-catalogo">
                      <SelectValue placeholder="Seleccionar..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Seleccionar...</SelectItem>
                      {catalogo.map((servicio) => (
                        <SelectItem key={servicio.id} value={servicio.id}>
                          {servicio.nombre}
                          {servicio.moneda ? ` (${servicio.moneda})` : ""}
                          {leerVariantes(servicio.variantes).length > 0 ? " · por modelo" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {variantesCatalogo.length > 0 && (
                  <div className="sm:col-span-3">
                    <Label className="text-xs">Modelo</Label>
                    <SelectorVariante
                      key={nuevoServicio.servicioId}
                      variantes={variantesCatalogo}
                      value={variante?.nombre ?? null}
                      autoelegida={variante?.auto}
                      moneda={monedaLinea}
                      onChange={(v) => {
                        setVariante(v ? { nombre: v.nombre, auto: false } : null)
                        cambiarPrecio(precioDeCatalogo(v ? v.precio : Number(servicioCatalogo?.precio ?? 0)))
                      }}
                    />
                  </div>
                )}
                <div>
                  <Label htmlFor="servicio-cantidad" className="text-xs">Cantidad</Label>
                  <Input
                    id="servicio-cantidad"
                    type="number"
                    min="1"
                    value={cantidadDraft}
                    onChange={(e) => {
                      setCantidadDraft(e.target.value)
                      setNuevoServicio({ ...nuevoServicio, cantidad: parseInt(e.target.value, 10) || 1 })
                    }}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="servicio-catalogo-precio" className="text-xs">Precio{monedaLinea ? ` (${monedaLinea})` : ""}</Label>
                  <MoneyInput
                    key="precio-catalogo"
                    id="servicio-catalogo-precio"
                    value={precio}
                    onValueChange={(monto, { invalido }) => {
                      setPrecio(monto)
                      setPrecioInvalido(invalido)
                    }}
                  />
                  <AvisoPrecioMayorista pct={descuentoClientePct} lista={precioDeLista} precio={precio} moneda={monedaLinea} />
                </div>
                {monedaLinea && servicioCatalogo && (
                  <div className="sm:col-span-3">
                    <AvisoConversion
                      moneda={monedaLinea}
                      precioOrigen={precio ?? 0}
                      nombre={servicioCatalogo.nombre}
                      cotizacion={cotizacionNueva}
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-3">
                  <Label htmlFor="servicio-manual-nombre" className="text-xs">Nombre del servicio</Label>
                  <Input
                    id="servicio-manual-nombre"
                    placeholder="Ej: Diagnóstico a domicilio"
                    value={nuevoServicio.nombre}
                    onChange={(e) => setNuevoServicio({ ...nuevoServicio, nombre: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="servicio-cantidad" className="text-xs">Cantidad</Label>
                  <Input
                    id="servicio-cantidad"
                    type="number"
                    min="1"
                    value={cantidadDraft}
                    onChange={(e) => {
                      setCantidadDraft(e.target.value)
                      setNuevoServicio({ ...nuevoServicio, cantidad: parseInt(e.target.value, 10) || 1 })
                    }}
                  />
                </div>
                {cotizacionNueva.habilitada && cotizacionNueva.monedaExtranjera && (
                  <div className="sm:col-span-3">
                    <Label className="text-xs">Moneda del precio</Label>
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
                <div className="sm:col-span-2">
                  <Label htmlFor="servicio-manual-precio" className="text-xs">Precio{monedaManual ? ` (${monedaManual})` : ""}</Label>
                  <MoneyInput
                    key="precio-manual"
                    id="servicio-manual-precio"
                    value={precio}
                    onValueChange={(monto, { invalido }) => {
                      setPrecio(monto)
                      setPrecioInvalido(invalido)
                    }}
                  />
                </div>
                <label className="sm:col-span-3 flex items-center gap-2 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={nuevoServicio.guardarEnCatalogo}
                    onChange={(e) => setNuevoServicio({ ...nuevoServicio, guardarEnCatalogo: e.target.checked })}
                    className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
                  />
                  <span className="text-xs text-muted-foreground">Guardar en servicios</span>
                </label>
                {monedaManual && (
                  <div className="sm:col-span-3">
                    <AvisoConversion
                      moneda={monedaManual}
                      precioOrigen={precio}
                      nombre={nuevoServicio.nombre.trim() || "El servicio"}
                      cotizacion={cotizacionNueva}
                    />
                  </div>
                )}
              </div>
            )}

            {hayPresupuesto && (
              <PreguntaIncluidoEnPresupuesto
                idPrefix={`servicio-${ordenId}`}
                presupuestos={numerosPresupuesto}
                value={incluido}
                onChange={setIncluido}
              />
            )}

            <div className="flex gap-2">
              <Button size="sm" onClick={handleAddServicio} disabled={updating || bloqueoDivisa !== null}>
                Agregar
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setShowAddServicio(false)
                  setTipoServicio("catalogo")
                  setNuevoServicio({ servicioId: "", cantidad: 1, nombre: "", guardarEnCatalogo: false })
                  setVariante(null)
                  setMonedaManual(null)
                  setCantidadDraft("1")
                  cambiarPrecio(null)
                  setIncluido(null)
                }}
              >
                Cancelar
              </Button>
            </div>
          </div>
        )}

        {servicios && servicios.length > 0 ? (
          <div className="space-y-2">
            {servicios.map((servicio) => (
              <div
                key={servicio.id}
                className="flex items-center justify-between p-3 border rounded-lg"
              >
                <div>
                  <div className="font-medium flex items-center gap-2">
                    {servicio.nombre}
                    {!servicio.servicioId && (
                      <span className="text-xs bg-muted px-1.5 py-0.5 rounded text-muted-foreground">
                        Manual
                      </span>
                    )}
                    {hayPresupuesto && (
                      <MarcaIncluidoEnPresupuesto
                        incluido={!!servicio.incluidoEnPresupuesto}
                        disabled={updating}
                        onToggle={() => handleToggleIncluido(servicio)}
                      />
                    )}
                  </div>
                  <div className="text-sm text-muted-foreground">
                    {servicio.cantidad} × {formatPrice(servicio.precioUnitario)}
                    {servicio.monedaOrigen && (
                      <span className="ml-2">
                        <DetalleLineaDivisa moneda={servicio.monedaOrigen} precioOrigen={servicio.precioOrigen} tipoCambio={servicio.tipoCambio} />
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-semibold">
                    {formatPrice(servicio.cantidad * servicio.precioUnitario)}
                  </span>
                  <IconButton label="Quitar servicio" variant="ghost" className="h-8 w-8" disabled={updating} onClick={() => handleRemoveServicio(servicio.id)}>
                    <Trash2 className="h-4 w-4 text-destructive-text" />
                  </IconButton>
                </div>
              </div>
            ))}
            <div className="flex justify-between pt-3 border-t font-semibold">
              <span>Subtotal servicios</span>
              <span>{formatPrice(subtotalServicios)}</span>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground text-center py-4">
            No hay servicios agregados
          </p>
        )}
      </CardContent>
    </Card>
  )
}
