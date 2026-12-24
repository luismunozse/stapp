"use client"

import { useState, useEffect, useRef } from "react"
import { addDaysInTimeZone, todayInTimeZone } from "@/lib/timezone"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { DatePicker } from "@/components/ui/date-picker"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { FormActionBar } from "@/components/ui/form-action-bar"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { X, Plus, FileText, Calculator, BookOpen, Smartphone, Wrench } from "lucide-react"
import { CollapsibleSection } from "@/components/ui/collapsible-section"
import { Switch } from "@/components/ui/switch"
import { etiquetaCasillaSinRevisar } from "@/lib/cotizacion-sin-revisar"
import { useCurrency, useTerminologia } from "@/contexts/currency-context"
import { ejemplosEquipo } from "@/lib/rubros/ejemplos-equipo"
import { getCountryConfig } from "@/lib/countries"
import { useModal } from "@/contexts/modal-context"
import { useMoneda } from "@/hooks/use-moneda"
import { useCotizacionLineaNueva } from "@/components/ordenes/divisa-orden"
import type { MonedaExtranjera } from "@/lib/currency/convert"
import { precioLocalDeLinea } from "@/lib/currency/presupuesto-divisa"
import { toast } from "sonner"
import { ItemRow, calcItemNeto } from "./item-row"
import { ImporteOPorcentaje, leerImporteOPorcentaje } from "./importe-o-porcentaje"
import { avisoDeFaltantes, faltantesDeItem, itemVacio } from "./items-incompletos"
import { MoneyInput } from "@/components/ui/money-input"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi, mensajeDeError } from "@/lib/pedir-api"
import { PedidoClienteNota } from "./pedido-cliente-nota"
import { ClienteSelector } from "./cliente-selector"
import { descuentoAlCambiarCliente, descuentoClientePct, type ClientePricing } from "@/lib/precios"
import { VehiculoSelector } from "@/components/vehiculos/vehiculo-selector"
import type { Vehiculo } from "@/lib/vehiculos/vehiculo"
import { OrdenSelector, type OrdenLite } from "./orden-selector"
import { ChecklistPicker, type ChecklistPickerValue } from "./checklist-picker"
import { tipoUnico } from "@/lib/tipo-unico"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"
import { marcarCambios } from "@/lib/cambios-sin-guardar"

interface CotizacionItem {
  // Present on items loaded from an existing cotización (GET). Sent back on
  // PUT so the server can match existing items and preserve cost data that a
  // non-ADMIN editor never receives (see item-based cost preservation on PUT).
  id?: string
  descripcion: string
  cantidad: number
  precioUnitario: number
  // Costo de compra (cost). Para items linkeados se snapshot al ACEPTAR via trigger.
  // Para manuales, admin lo carga acá. NULL = costo desconocido.
  costoUnitario?: number | null
  unidad?: string
  descuentoTipo?: string
  descuentoValor?: number
  inventarioId?: string | null
  servicioId?: string | null
  tipoRepuesto?: "ORIGINAL" | "ALTERNATIVO" | "RECICLADO" | "NO_APLICA"
  // Servicio o repuesto, si alguien lo marcó (migración 457).
  clase?: "SERVICIO" | "REPUESTO" | null
  // Repuesto de la orden del que salió la línea ("Desde repuestos"): al crear,
  // el servidor lo marca como incluido para no sumarlo dos veces.
  repuestoOrdenId?: string
  // Solo runtime: capturado al seleccionar del inventario para mostrar margen.
  precioCompra?: number | null
  // Solo lectura, de pedidos del catálogo público: el servidor los conserva
  // al guardar, no viajan en el payload.
  comentarioCliente?: string | null
  adjuntos?: string[]
  // Multimoneda S7. undefined = la línea nunca tuvo divisa; null = se pasó a moneda local.
  moneda?: MonedaExtranjera | null
  precioOrigen?: number | null
  // Solo runtime: importes con los que se cargó la línea en divisa.
  guardada?: { precioOrigen: number; precioUnitario: number }
  // Como los devuelve la API en una línea en divisa.
  monedaOrigen?: MonedaExtranjera | null
  tipoCambio?: number | null
}

/** Línea guardada en divisa → línea del formulario. Las locales quedan como vinieron. */
function lineaDelFormulario(item: CotizacionItem): CotizacionItem {
  if (!item.monedaOrigen || item.precioOrigen == null) return item
  return {
    ...item,
    moneda: item.monedaOrigen,
    guardada: { precioOrigen: item.precioOrigen, precioUnitario: Number(item.precioUnitario) },
  }
}

/**
 * Traduce un item del formulario al payload de la API.
 *
 * `precioCompra` es solo de runtime: se captura al elegir un producto del
 * inventario para poder mostrar el margen en pantalla, y viaja al servidor como
 * `costoUnitario`. Un servicio no tiene costo conocido, asi que queda en null:
 * null significa "no se sabe", que no es lo mismo que "el costo es cero".
 */
export function toItemPayload(item: CotizacionItem) {
  return {
    // Solo en items que ya existen. El PUT lo necesita para reconocer la linea
    // y conservar el costo que un editor sin permiso de costos no recibe; sin
    // id, findStoredItem corta y una linea manual pierde el costo cargado.
    ...(item.id ? { id: item.id } : {}),
    descripcion: item.descripcion,
    cantidad: item.cantidad,
    precioUnitario: item.precioUnitario,
    costoUnitario: item.costoUnitario ?? item.precioCompra ?? null,
    unidad: item.unidad || "Unidad",
    descuentoTipo: item.descuentoTipo || "porcentaje",
    descuentoValor: item.descuentoValor || 0,
    inventarioId: item.inventarioId || null,
    servicioId: item.servicioId || null,
    tipoRepuesto: item.tipoRepuesto || "NO_APLICA",
    ...(item.clase !== undefined ? { clase: item.clase } : {}),
    ...(item.repuestoOrdenId ? { repuestoOrdenId: item.repuestoOrdenId } : {}),
    // Solo si la línea tiene o tuvo divisa: un presupuesto local manda lo mismo que siempre.
    ...(item.moneda !== undefined
      ? { moneda: item.moneda, precioOrigen: item.moneda ? item.precioOrigen ?? null : null }
      : {}),
  }
}

interface CondicionesTecnicas {
  diagnostico: string | null
  plazoEstimadoDias: number | null
  anticipoTipo: "porcentaje" | "fijo"
  anticipoValor: number
  garantiaDias: number
  garantiaAlcance: "REPUESTO" | "MANO_OBRA" | "AMBOS" | "NINGUNA"
  politicaAbandonoDias: number | null
}

interface EquipoData {
  dispositivo: string
  tipoDispositivoId?: string | null
  tipoDispositivo?: string | null
  marca?: string | null
  modelo?: string | null
  color?: string | null
  imei?: string | null
  numeroSerie?: string | null
  /** El equipo no ingresó al taller: presupuesto sin revisar. */
  sinRevisar?: boolean
  problemaReportado: string
  condiciones?: CondicionesTecnicas | null
}

interface CotizacionFormProps {
  tipo?: "ORDEN" | "PRESUPUESTO"
  ordenId?: string
  initialClienteId?: string
  onClose: () => void
  /** Recibe la cotización guardada tal como la devuelve la API (null si no se pudo leer). */
  onSuccess: (cotizacion?: any) => void
  /** Cost/margin data is ADMIN-only. Defaults to hidden (fail-closed). */
  mostrarCostos?: boolean
  /** Cliente de la orden (`ordenId`): si es mayorista, el presupuesto nuevo arranca con su descuento. */
  clienteDeLaOrden?: ClientePricing | null
  initialData?: {
    id: string
    items: CotizacionItem[]
    notas?: string | null
    fechaVencimiento?: string | null
    terminos?: string | null
    descuentoGlobalTipo?: string
    descuentoGlobalValor?: number
    ivaPorcentaje?: number
    clienteId?: string | null
    sectorId?: string | null
    equipo?: EquipoData | null
    checklist?: ChecklistPickerValue | null
  }
  /**
   * La cotización que se edita ya fue aceptada por el cliente. Al guardar hay
   * que elegir si sigue aceptada con su firma o si el cliente la firma de nuevo
   * (el PUT exige `modoAceptada`).
   */
  aceptada?: boolean
  /** Avisa si hay algo escrito sin guardar, para que el padre pregunte antes de reemplazar el formulario. */
  onCambiosSinGuardar?: (hay: boolean) => void
}

/** La pregunta antes de perder lo escrito, igual desde el formulario que desde la lista. */
export const CONFIRMAR_CERRAR_PRESUPUESTO = {
  title: "¿Cerrar sin guardar?",
  description: "Se pierde lo que cargaste en este presupuesto.",
  confirmText: "Cerrar sin guardar",
  cancelText: "Seguir editando",
  variant: "danger" as const,
}

type ModoAceptada = "MANTENER" | "PEDIR_FIRMA"

export function CotizacionForm({
  tipo = "ORDEN",
  ordenId,
  initialClienteId,
  onClose,
  onSuccess,
  mostrarCostos,
  clienteDeLaOrden,
  initialData,
  aceptada,
  onCambiosSinGuardar,
}: CotizacionFormProps) {
  const isPresupuesto = tipo === "PRESUPUESTO"
  const [loading, setLoading] = useState(false)
  const { formatPrice, pais, timezone, rubro } = useCurrency()
  const t = useTerminologia()
  const te = useTextosEquipo()
  const { confirm, showError, showWarning } = useModal()
  const [lineas, setItems] = useState<CotizacionItem[]>(
    initialData?.items?.map(lineaDelFormulario) || [{ descripcion: "", cantidad: 1, precioUnitario: 0, unidad: "Unidad", descuentoTipo: "porcentaje", descuentoValor: 0, tipoRepuesto: "NO_APLICA" }]
  )
  // Multimoneda S7: una sola cotización por presupuesto. Si ya tiene líneas en divisa, la suya; si
  // no, la de hoy. El importe local de esas líneas se deriva acá; el que vale lo calcula el servidor.
  const { config: configMoneda } = useMoneda()
  const multimoneda = configMoneda?.habilitada === true
  const tipoCambioGuardado = initialData?.items?.find((i) => i.monedaOrigen)?.tipoCambio
  const cotizacion = useCotizacionLineaNueva(
    tipoCambioGuardado == null ? null : Number(tipoCambioGuardado),
    tipoCambioGuardado != null
  )
  const items = lineas.map((l) =>
    l.moneda ? { ...l, precioUnitario: precioLocalDeLinea(l, cotizacion.tipoCambio, cotizacion.unidad) } : l
  )
  const [notas, setNotas] = useState(initialData?.notas || "")
  const [fechaVencimiento, setFechaVencimiento] = useState(
    initialData?.fechaVencimiento?.split("T")[0] || ""
  )
  const [terminos, setTerminos] = useState(initialData?.terminos || "")
  // Un presupuesto nuevo para un cliente mayorista arranca con su descuento. Con repuestos ya
  // cargados en la orden no: entraron a la orden con ese descuento y se aplicaría dos veces.
  const isEditing = !!initialData?.id
  const conRepuestosDeLaOrden = !!initialData?.items?.some((i) => i.repuestoOrdenId)
  const pctInicial = !isEditing && !conRepuestosDeLaOrden ? descuentoClientePct(clienteDeLaOrden) : 0
  // El descuento global lo puso el cliente y nadie lo cambió: se va o se reemplaza con él.
  const [descuentoDelCliente, setDescuentoDelCliente] = useState(pctInicial > 0)
  const [descuentoGlobalTipo, setDescuentoGlobalTipo] = useState(initialData?.descuentoGlobalTipo || "porcentaje")
  // Raw string for free typing; numeric value (used in totals/submit) is parsed below.
  const [descuentoGlobalValorStr, setDescuentoGlobalValorStr] = useState(
    initialData?.descuentoGlobalValor ? String(initialData.descuentoGlobalValor) : pctInicial > 0 ? String(pctInicial) : ""
  )
  const descuentoGlobalValor = leerImporteOPorcentaje(descuentoGlobalValorStr, descuentoGlobalTipo)
  /** El cliente mayorista trae su descuento global; el que se cargó a mano no se toca. */
  const aplicarDescuentoDelCliente = (cliente: ClientePricing | null | undefined) => {
    if (isEditing) return
    const pct = descuentoClientePct(cliente)
    const accion = descuentoAlCambiarCliente({
      pct,
      hayDescuento: descuentoGlobalValorStr.trim() !== "",
      esDelCliente: descuentoDelCliente,
    })
    if (accion === "dejar") return
    setDescuentoGlobalTipo("porcentaje")
    setDescuentoGlobalValorStr(accion === "poner" ? String(pct) : "")
    setDescuentoDelCliente(accion === "poner")
  }
  const [ivaPorcentaje, setIvaPorcentaje] = useState(initialData?.ivaPorcentaje ?? 0)
  // Las alicuotas disponibles dependen del pais de la org (AR: 0/10.5/21/27,
  // CL: 0/19, ...). El valor guardado se suma a la lista aunque no pertenezca
  // al pais actual: sin un SelectItem que lo matchee, Radix deja el trigger
  // vacio y el primer cambio de foco borraria el IVA de la cotizacion.
  const ivaOptions = Array.from(
    new Set([...getCountryConfig(pais).ivaOptions, ivaPorcentaje])
  ).sort((a, b) => a - b)
  const [tipoCambio, setTipoCambio] = useState<number | null>((initialData as any)?.tipoCambio || null)
  const [clienteId, setClienteId] = useState<string | null>(initialData?.clienteId || initialClienteId || null)
  const [clienteObj, setClienteObj] = useState<{ tipoCliente?: string | null; razonSocial?: string | null } | null>(null)
  const [selectedSectorId, setSelectedSectorId] = useState<string>(initialData?.sectorId || "")
  // Sector que llegó junto con un cliente (ver el efecto que carga los sectores).
  const sectorDelClienteRef = useRef<{ clienteId: string; sectorId: string } | null>(
    initialData?.sectorId && (initialData?.clienteId || initialClienteId)
      ? { clienteId: (initialData.clienteId || initialClienteId) as string, sectorId: initialData.sectorId }
      : null
  )
  const [sectoresCliente, setSectoresCliente] = useState<Array<{ id: string; nombre: string }>>([])
  const [nuevoSectorNombre, setNuevoSectorNombre] = useState("")
  const [crearSectorLoading, setCrearSectorLoading] = useState(false)
  const [errorSectores, setErrorSectores] = useState(false)
  const [configLoaded, setConfigLoaded] = useState(false)
  const [errorConfig, setErrorConfig] = useState<unknown>(null)
  const [templates, setTemplates] = useState<any[]>([])
  const [templatesLoaded, setTemplatesLoaded] = useState(false)
  const [errorTemplates, setErrorTemplates] = useState<string | null>(null)
  const [showTemplates, setShowTemplates] = useState(false)

  // Estado para PRESUPUESTO: datos del equipo + checklist
  const [equipo, setEquipo] = useState<EquipoData>({
    dispositivo: initialData?.equipo?.dispositivo || "",
    tipoDispositivoId: initialData?.equipo?.tipoDispositivoId || null,
    tipoDispositivo: initialData?.equipo?.tipoDispositivo || null,
    marca: initialData?.equipo?.marca || null,
    modelo: initialData?.equipo?.modelo || null,
    color: initialData?.equipo?.color || null,
    imei: initialData?.equipo?.imei || null,
    numeroSerie: initialData?.equipo?.numeroSerie || null,
    sinRevisar: initialData?.equipo?.sinRevisar === true,
    problemaReportado: initialData?.equipo?.problemaReportado || "",
  })
  const [condiciones, setCondiciones] = useState<CondicionesTecnicas>({
    diagnostico: initialData?.equipo?.condiciones?.diagnostico ?? null,
    plazoEstimadoDias: initialData?.equipo?.condiciones?.plazoEstimadoDias ?? null,
    anticipoTipo: initialData?.equipo?.condiciones?.anticipoTipo ?? "porcentaje",
    anticipoValor: initialData?.equipo?.condiciones?.anticipoValor ?? 0,
    garantiaDias: initialData?.equipo?.condiciones?.garantiaDias ?? 30,
    garantiaAlcance: initialData?.equipo?.condiciones?.garantiaAlcance ?? "AMBOS",
    politicaAbandonoDias: initialData?.equipo?.condiciones?.politicaAbandonoDias ?? null,
  })
  // Raw strings for free typing on the technical-condition numeric inputs.
  // Parsed back into numbers at submit (anticipoValor/garantiaDias) so the saved
  // values are unchanged. Initialized from the same defaults as `condiciones`.
  const [anticipoValorStr, setAnticipoValorStr] = useState(
    initialData?.equipo?.condiciones?.anticipoValor
      ? String(initialData.equipo.condiciones.anticipoValor)
      : ""
  )
  const [garantiaDiasStr, setGarantiaDiasStr] = useState(
    String(initialData?.equipo?.condiciones?.garantiaDias ?? 30)
  )
  const [checklistValue, setChecklistValue] = useState<ChecklistPickerValue | null>(
    initialData?.checklist || null
  )
  const [tiposDispositivo, setTiposDispositivo] = useState<Array<{ id: string; codigo: string; nombre: string }>>([])
  const [errorTipos, setErrorTipos] = useState<unknown>(null)

  const editaAceptada = isEditing && !!aceptada
  const [modoAceptada, setModoAceptada] = useState<ModoAceptada | null>(null)
  const [linkedOrdenId, setLinkedOrdenId] = useState<string | null>(ordenId || null)
  const isStandalone = !linkedOrdenId

  const itemsRef = useRef<HTMLDivElement>(null)
  const [marcarFaltantes, setMarcarFaltantes] = useState(false)
  const [aperturaItems, setAperturaItems] = useState(0)

  // Cambios sin guardar: se compara contra el formulario tal como estaba antes de la primera
  // interacción, porque los valores del negocio (IVA, términos, tipo único) se completan solos.
  const interactuoRef = useRef(false)
  const fotoInicialRef = useRef("")
  const sinGuardarRef = useRef(false)
  const claveCambiosRef = useRef(Symbol("presupuesto"))
  const marcarInteraccion = () => { interactuoRef.current = true }
  useEffect(() => {
    const foto = JSON.stringify([
      lineas, notas, fechaVencimiento, terminos, descuentoGlobalTipo, descuentoGlobalValorStr, ivaPorcentaje, tipoCambio,
      clienteId, selectedSectorId, equipo, condiciones, anticipoValorStr, garantiaDiasStr, checklistValue, linkedOrdenId, modoAceptada,
    ])
    if (!interactuoRef.current) fotoInicialRef.current = foto
    sinGuardarRef.current = foto !== fotoInicialRef.current
    onCambiosSinGuardar?.(sinGuardarRef.current)
    // El menú, Atrás y cerrar la ventana también preguntan: este formulario no guarda borrador.
    marcarCambios(claveCambiosRef.current, sinGuardarRef.current)
  })
  const avisarCambiosRef = useRef(onCambiosSinGuardar)
  useEffect(() => { avisarCambiosRef.current = onCambiosSinGuardar })
  useEffect(() => {
    const clave = claveCambiosRef.current
    return () => {
      avisarCambiosRef.current?.(false)
      marcarCambios(clave, false)
    }
  }, [])

  const pedirCierre = async () => {
    if (sinGuardarRef.current && !(await confirm(CONFIRMAR_CERRAR_PRESUPUESTO))) return
    onClose()
  }

  // Cargar tipos de dispositivo (solo para PRESUPUESTO)
  useEffect(() => {
    if (!isPresupuesto || tiposDispositivo.length > 0 || errorTipos) return
    ;(async () => {
      try {
        const data = await leerApi("/api/tipos-dispositivo")
        setTiposDispositivo(Array.isArray(data) ? data : [])
      } catch (err) {
        setErrorTipos(err)
      }
    })()
  }, [isPresupuesto, tiposDispositivo.length, errorTipos])

  // Con un solo tipo en el negocio no hay nada que elegir.
  useEffect(() => {
    const unico = isEditing ? null : tipoUnico(tiposDispositivo)
    if (!unico) return
    setEquipo((prev) =>
      prev.tipoDispositivoId ? prev : { ...prev, tipoDispositivoId: unico.id, tipoDispositivo: unico.codigo }
    )
  }, [isEditing, tiposDispositivo])

  // Fetch org config for defaults (only for new cotizaciones)
  useEffect(() => {
    if (isEditing || configLoaded) return
    const fetchConfig = async () => {
      try {
        const data = await leerApi("/api/configuracion")
        setErrorConfig(null)
        setIvaPorcentaje(data.ivaPorcentaje ?? 0)
        if (data.cotizacionTerminos) setTerminos(data.cotizacionTerminos)
        if (data.cotizacionValidezDias && !fechaVencimiento) {
          // Día calendario de la organización + N: con toISOString() (UTC),
          // después de las 21:00 de Argentina el vencimiento quedaba un día después.
          setFechaVencimiento(
            addDaysInTimeZone(data.cotizacionValidezDias || 30, timezone).split("T")[0]
          )
        }
        if (isPresupuesto) {
          setCondiciones((prev) => ({
            ...prev,
            garantiaDias: data.garantiaDiasDefault ?? prev.garantiaDias,
            politicaAbandonoDias: data.politicaAbandonoDiasDefault ?? prev.politicaAbandonoDias,
            anticipoValor: data.anticipoPorcentajeDefault ?? prev.anticipoValor,
          }))
          if (data.garantiaDiasDefault != null) setGarantiaDiasStr(String(data.garantiaDiasDefault))
          if (data.anticipoPorcentajeDefault != null) setAnticipoValorStr(String(data.anticipoPorcentajeDefault))
        }
      } catch (err) {
        // Sin esto el presupuesto salía con IVA 0 y sin términos, y nadie se enteraba.
        setErrorConfig(err)
      }
      setConfigLoaded(true)
    }
    fetchConfig()
  }, [isEditing, configLoaded, fechaVencimiento, isPresupuesto, timezone])

  const esClienteEmpresa = clienteObj?.tipoCliente === "EMPRESA" || !!clienteObj?.razonSocial

  // Fetch sectors when client changes (empresa only)
  useEffect(() => {
    // Cambiar de cliente limpia el sector, salvo el que vino atado a ESE cliente
    // (el de la orden elegida o el de la cotización que se edita): este efecto
    // corre después del onChange del selector de orden y lo borraba.
    const preservado = sectorDelClienteRef.current
    setSelectedSectorId(preservado && preservado.clienteId === clienteId ? preservado.sectorId : "")
    setSectoresCliente([])
    setErrorSectores(false)
    if (!clienteId || !esClienteEmpresa) return

    const fetchSectores = async () => {
      try {
        setSectoresCliente(await leerApi(`/api/clientes/${clienteId}/sectores`))
      } catch {
        setErrorSectores(true)
      }
    }
    fetchSectores()
  }, [clienteId, esClienteEmpresa])

  /** Completa el equipo (y el cliente, si falta) con un vehículo ya cargado. */
  const handleVehiculo = async (v: Vehiculo) => {
    const tipo = tiposDispositivo.find((td) => td.codigo === v.tipo)
    if (tipo && tipo.id !== equipo.tipoDispositivoId) setChecklistValue(null)
    setEquipo((prev) => ({
      ...prev,
      ...(tipo ? { tipoDispositivoId: tipo.id, tipoDispositivo: tipo.codigo } : {}),
      marca: v.marca,
      modelo: v.modelo,
      numeroSerie: v.patente,
    }))
    if (!isStandalone || isEditing || clienteId || !v.clienteId) return
    setClienteId(v.clienteId)
    try {
      const res = await fetch(`/api/clientes/${v.clienteId}`)
      if (!res.ok) return
      const cliente = await res.json()
      setClienteObj({ tipoCliente: cliente.tipoCliente, razonSocial: cliente.razonSocial })
    } catch {
      // El cliente ya quedó elegido; solo faltan sus sectores.
    }
  }

  const handleCrearSector = async () => {
    if (!nuevoSectorNombre.trim() || !clienteId) return
    setCrearSectorLoading(true)
    try {
      const res = await fetch(`/api/clientes/${clienteId}/sectores`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nombre: nuevoSectorNombre.trim() }),
      })
      if (res.ok) {
        const sector = await res.json()
        setSectoresCliente((prev) => [...prev, sector])
        setSelectedSectorId(sector.id)
        setNuevoSectorNombre("")
      } else {
        const err = await res.json()
        await showError(err.error || "Error al crear sector")
      }
    } catch {
      await showError("No pudimos crear el sector. Revisá tu conexión y probá de nuevo.")
    } finally {
      setCrearSectorLoading(false)
    }
  }

  const updateItem = (index: number, field: string, value: string | number | null) => {
    setItems((prev) => {
      const next = [...prev]
      next[index] = { ...next[index], [field]: value }
      // Eligieron otro producto o servicio: la línea ya no es ese repuesto.
      if (value && (field === "inventarioId" || field === "servicioId")) delete next[index].repuestoOrdenId
      return next
    })
  }

  const removeItem = (index: number) => {
    if (items.length > 1) {
      setItems(lineas.filter((_, i) => i !== index))
    }
  }

  const addItem = () => {
    setItems([...lineas, { descripcion: "", cantidad: 1, precioUnitario: 0, unidad: "Unidad", descuentoTipo: "porcentaje", descuentoValor: 0, inventarioId: null, servicioId: null, tipoRepuesto: "NO_APLICA" }])
  }

  const handleLoadTemplates = async () => {
    if (!templatesLoaded) await cargarTemplates()
    setShowTemplates(!showTemplates)
  }

  const cargarTemplates = async () => {
    setErrorTemplates(null)
    try {
      setTemplates(await leerApi("/api/cotizacion-templates"))
      setTemplatesLoaded(true)
    } catch (err) {
      setErrorTemplates(mensajeDeError(err, "No pudimos cargar las plantillas."))
    }
  }

  const applyTemplate = (template: any) => {
    setItems(template.items.map((i: any) => ({
      descripcion: i.descripcion,
      cantidad: i.cantidad,
      precioUnitario: i.precioUnitario,
      unidad: i.unidad || "Unidad",
      descuentoTipo: i.descuentoTipo || "porcentaje",
      descuentoValor: i.descuentoValor || 0,
      tipoRepuesto: i.tipoRepuesto || "NO_APLICA",
    })))
    if (template.notas) setNotas(template.notas)
    if (template.terminos) setTerminos(template.terminos)
    // El tipo solo con su valor: una plantilla sin descuento no cambia el % del cliente a pesos.
    if (template.descuentoGlobalTipo && (template.descuentoGlobalValor || !descuentoDelCliente)) {
      setDescuentoGlobalTipo(template.descuentoGlobalTipo)
    }
    if (template.descuentoGlobalValor) {
      setDescuentoGlobalValorStr(String(template.descuentoGlobalValor))
      setDescuentoDelCliente(false)
    }
    if (template.ivaPorcentaje) setIvaPorcentaje(template.ivaPorcentaje)
    setShowTemplates(false)
  }

  // Calculations
  const subtotalBruto = items.reduce((sum, item) => sum + item.cantidad * item.precioUnitario, 0)
  const subtotalNeto = items.reduce((sum, item) => sum + calcItemNeto(item), 0)
  const descuentoItems = subtotalBruto - subtotalNeto
  const costoRepuestos = items.reduce(
    (sum, item) => sum + (Number(item.precioCompra) || 0) * (item.cantidad || 0),
    0
  )
  const tieneCostos = costoRepuestos > 0

  const calcDescuentoGlobal = () => {
    if (descuentoGlobalValor <= 0) return 0
    if (descuentoGlobalTipo === "fijo") return Math.min(descuentoGlobalValor, subtotalNeto)
    return subtotalNeto * (descuentoGlobalValor / 100)
  }
  const descuentoGlobal = calcDescuentoGlobal()
  const subtotalGravable = subtotalNeto - descuentoGlobal
  const ivaAmount = subtotalGravable * (ivaPorcentaje / 100)
  const total = subtotalGravable + ivaAmount

  const enfocarPrimerFaltante = () => {
    const campos = Array.from(itemsRef.current?.querySelectorAll<HTMLElement>('[data-item-fila] [aria-invalid="true"]') ?? [])
    // Cada fila dibuja su versión de celular y la de escritorio: el foco va a la que se ve.
    const campo = campos.find((c) => c.offsetParent !== null) ?? campos[0]
    campo?.scrollIntoView?.({ block: "center" })
    campo?.focus({ preventScroll: true })
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (items.some((i) => !itemVacio(i) && faltantesDeItem(i).length > 0)) {
      setMarcarFaltantes(true)
      // Con la sección de ítems plegada no se vería qué falta: se vuelve a montar abierta.
      if (!itemsRef.current?.querySelector("[data-item-fila]")) setAperturaItems((n) => n + 1)
      requestAnimationFrame(enfocarPrimerFaltante)
      return
    }

    // Una línea en divisa sin convertir viajaría en 0 y el servidor la rechaza sin decir cuál es.
    const sinConvertir = items.find(
      (i) => i.moneda && i.descripcion && (i.precioOrigen ?? 0) > 0 && !(i.precioUnitario > 0)
    )
    if (sinConvertir) {
      await showWarning(
        `No se puede convertir "${sinConvertir.descripcion}": falta la cotización de ${sinConvertir.moneda}. Cargala en Configuración o pasá la línea a moneda local.`
      )
      return
    }

    const validItems = items.filter((item) => !itemVacio(item))
    if (validItems.length === 0) {
      await showWarning("Agregá al menos un ítem con descripción, cantidad y precio")
      return
    }

    if (isStandalone && !clienteId) {
      await showWarning("Seleccioná un cliente")
      return
    }

    if (isPresupuesto) {
      if (!equipo.tipoDispositivoId) {
        await showWarning(`Seleccioná el tipo de ${t("equipo").toLowerCase()}`)
        return
      }
      if (!equipo.marca?.trim() || !equipo.modelo?.trim()) {
        await showWarning(`Ingresá ${t("marca").toLowerCase()} y ${t("modelo").toLowerCase()} ${te.del}`)
        return
      }
      if (!equipo.problemaReportado.trim()) {
        await showWarning("Ingresá el problema reportado")
        return
      }
    }

    if (editaAceptada && !modoAceptada) {
      await showWarning("Elegí si el presupuesto sigue aceptado o si el cliente tiene que firmarlo de nuevo")
      return
    }

    // En una aceptada el vencimiento viejo no frena: si sigue aceptada no
    // importa, y si vuelve a pedir firma el servidor le asigna uno vigente.
    if (fechaVencimiento && !editaAceptada) {
      const today = todayInTimeZone(timezone)
      if (fechaVencimiento < today) {
        await showWarning("La fecha de vencimiento no puede ser anterior a hoy")
        return
      }
    }

    setLoading(true)
    try {
      const url = isEditing
        ? `/api/cotizaciones/${initialData.id}`
        : "/api/cotizaciones"
      const method = isEditing ? "PUT" : "POST"

      const payload: Record<string, any> = {
        tipo,
        items: validItems.map(toItemPayload),
        // Al editar, un campo vacío viaja vacío: ausente significa "no tocar".
        notas: isEditing ? notas : notas || undefined,
        fechaVencimiento: fechaVencimiento || (isEditing ? null : undefined),
        terminos: terminos || (isEditing ? null : undefined),
        descuentoGlobalTipo,
        descuentoGlobalValor,
        ivaPorcentaje,
        tipoCambio: multimoneda ? undefined : tipoCambio || undefined,
      }

      if (editaAceptada && modoAceptada) payload.modoAceptada = modoAceptada
      if (linkedOrdenId) payload.ordenId = linkedOrdenId
      if (isStandalone && clienteId) payload.clienteId = clienteId
      if (selectedSectorId) payload.sectorId = selectedSectorId

      if (isPresupuesto) {
        const marca = equipo.marca?.trim() || ""
        const modelo = equipo.modelo?.trim() || ""
        const dispositivo = `${marca} ${modelo}`.trim()
        const isCelular = equipo.tipoDispositivo === "CELULAR"
        payload.equipo = {
          dispositivo,
          tipoDispositivoId: equipo.tipoDispositivoId,
          tipoDispositivo: equipo.tipoDispositivo,
          marca: marca || null,
          modelo: modelo || null,
          color: equipo.color || null,
          imei: isCelular ? (equipo.imei || null) : null,
          numeroSerie: equipo.numeroSerie || null,
          sinRevisar: equipo.sinRevisar === true,
          problemaReportado: equipo.problemaReportado.trim(),
          condiciones: {
            // Sin revisar no hay diagnóstico: lo que hubiera escrito antes de marcar la casilla no viaja.
            diagnostico: equipo.sinRevisar ? null : (condiciones.diagnostico?.trim() || null),
            plazoEstimadoDias: condiciones.plazoEstimadoDias && condiciones.plazoEstimadoDias > 0 ? condiciones.plazoEstimadoDias : null,
            anticipoTipo: condiciones.anticipoTipo,
            anticipoValor: leerImporteOPorcentaje(anticipoValorStr, condiciones.anticipoTipo),
            garantiaDias: condiciones.garantiaAlcance === "NINGUNA" ? 0 : (parseInt(garantiaDiasStr, 10) || 0),
            garantiaAlcance: condiciones.garantiaAlcance,
            politicaAbandonoDias: condiciones.politicaAbandonoDias && condiciones.politicaAbandonoDias > 0 ? condiciones.politicaAbandonoDias : null,
          },
        }
        if (checklistValue) payload.checklist = checklistValue
        // Solo si cambió el tipo: con el mismo tipo, null es que hoy no hay
        // plantilla y hay que conservar el checklist guardado.
        else if (isEditing && equipo.tipoDispositivoId !== (initialData?.equipo?.tipoDispositivoId ?? null)) {
          payload.checklist = null
        }
      }

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })

      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "No se pudo guardar el presupuesto")
        return
      }

      const guardado = await res.json().catch(() => null)
      if (guardado?.aviso) toast.warning(guardado.aviso)
      // La cotización de hoy pudo moverse mientras se armaba: el servidor usa la vigente.
      const lineaEnDivisa = method === "POST" && guardado?.items?.find?.((i: CotizacionItem) => i.monedaOrigen)
      if (lineaEnDivisa && cotizacion.tipoCambio && Number(lineaEnDivisa.tipoCambio) !== cotizacion.tipoCambio) {
        toast.info("La cotización cambió mientras armabas el presupuesto", {
          description: `Se guardó con ${lineaEnDivisa.monedaOrigen} ${formatPrice(Number(lineaEnDivisa.tipoCambio))}. Total: ${formatPrice(Number(guardado.total))}.`,
        })
      }

      onSuccess(guardado)
    } catch (error) {
      console.error("Error:", error)
      await showError("No se pudo guardar el presupuesto")
    } finally {
      setLoading(false)
    }
  }

  return (
    <Card
      className="mb-4"
      onPointerDownCapture={marcarInteraccion}
      onKeyDownCapture={marcarInteraccion}
      onClickCapture={marcarInteraccion}
      onChangeCapture={marcarInteraccion}
    >
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5" />
            {isEditing
              ? isPresupuesto ? "Editar presupuesto independiente" : "Editar presupuesto"
              : isPresupuesto ? "Nuevo presupuesto independiente" : "Nuevo presupuesto de orden"}
          </CardTitle>
          <IconButton label="Cerrar" variant="ghost" onClick={() => void pedirCierre()}>
            <X className="h-4 w-4" />
          </IconButton>
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          {!!errorConfig && (
            <ErrorDeCarga
              que="los valores de tu negocio (IVA, vencimiento y términos)"
              error={errorConfig}
              conDatos
              onReintentar={() => setConfigLoaded(false)}
            />
          )}
          {!!errorTipos && (
            <ErrorDeCarga
              que={`los tipos de ${te.equipo}`}
              error={errorTipos}
              conDatos
              onReintentar={() => setErrorTipos(null)}
            />
          )}

          {/* Orden selector: solo creación, tipo ORDEN, abierto desde /cotizaciones (sin ordenId pre-set) */}
          {!isEditing && !isPresupuesto && !ordenId && (
            <OrdenSelector
              value={linkedOrdenId}
              onChange={(id, orden: OrdenLite | null) => {
                setLinkedOrdenId(id)
                if (orden) {
                  if (orden.clienteId) {
                    setClienteId(orden.clienteId)
                    aplicarDescuentoDelCliente(orden.cliente)
                    if (orden.cliente) {
                      setClienteObj({
                        tipoCliente: orden.cliente.tipoCliente,
                        razonSocial: orden.cliente.razonSocial,
                      })
                    }
                  }
                  sectorDelClienteRef.current =
                    orden.clienteId && orden.sectorId
                      ? { clienteId: orden.clienteId, sectorId: orden.sectorId }
                      : null
                  setSelectedSectorId(orden.sectorId || "")
                } else {
                  sectorDelClienteRef.current = null
                  aplicarDescuentoDelCliente(null)
                  setClienteId(null)
                  setClienteObj(null)
                  setSelectedSectorId("")
                }
              }}
              disabled={loading}
            />
          )}

          {/* Cliente selector for standalone (only when creating, not editing) */}
          {isStandalone && !isEditing && (
            <>
              <ClienteSelector
                value={clienteId}
                onChange={(id, cliente) => {
                  setClienteId(id)
                  setClienteObj(cliente ? { tipoCliente: cliente.tipoCliente, razonSocial: cliente.razonSocial } : null)
                  aplicarDescuentoDelCliente(cliente)
                }}
                onHidratado={aplicarDescuentoDelCliente}
                disabled={loading}
              />

              {/* Sector selector for empresa clients */}
              {esClienteEmpresa && (
                <div>
                  <Label>Sector / área</Label>
                  {sectoresCliente.length > 0 ? (
                    <Select
                      value={selectedSectorId}
                      onValueChange={setSelectedSectorId}
                    >
                      <SelectTrigger aria-label="Sector o área">
                        <SelectValue placeholder="Seleccionar sector (opcional)..." />
                      </SelectTrigger>
                      <SelectContent>
                        {sectoresCliente.map((s) => (
                          <SelectItem key={s.id} value={s.id}>{s.nombre}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : errorSectores ? (
                    <p role="alert" className="py-1 text-sm text-destructive-text">No pudimos cargar los sectores de este cliente.</p>
                  ) : (
                    <p className="text-sm text-muted-foreground py-1">No hay sectores creados</p>
                  )}
                  <div className="flex gap-2 mt-2">
                    <Input
                      value={nuevoSectorNombre}
                      onChange={(e) => setNuevoSectorNombre(e.target.value)}
                      placeholder="Nuevo sector (ej: Contaduría, Tránsito)"
                      aria-label="Nuevo sector"
                      className="flex-1"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault()
                          handleCrearSector()
                        }
                      }}
                    />
                    <IconButton
                      label="Crear sector"
                      type="button"
                      variant="outline"
                      loading={crearSectorLoading}
                      disabled={!nuevoSectorNombre.trim()}
                      onClick={handleCrearSector}
                    >
                      <Plus className="h-4 w-4" />
                    </IconButton>
                  </div>
                </div>
              )}
            </>
          )}

          {/* Datos del equipo + Checklist + Condiciones técnicas (solo PRESUPUESTO) */}
          {isPresupuesto && (
            <CollapsibleSection title={`Datos ${te.del}`} icon={Smartphone} defaultOpen>
              <div className="space-y-3 p-3 border rounded-lg bg-muted/20">
                <VehiculoSelector clienteId={clienteId} onSelect={handleVehiculo} disabled={loading} />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label>Tipo de {te.equipo} *</Label>
                    <Select
                      value={equipo.tipoDispositivoId || ""}
                      onValueChange={(id) => {
                        // Radix avisa "" cuando el valor cambia desde afuera con la lista cerrada.
                        if (!id) return
                        const td = tiposDispositivo.find((t) => t.id === id)
                        setEquipo((prev) => ({
                          ...prev,
                          tipoDispositivoId: id,
                          tipoDispositivo: td?.codigo || null,
                        }))
                        // Reset checklist si cambia el tipo
                        setChecklistValue(null)
                      }}
                      disabled={loading}
                    >
                      <SelectTrigger className="mt-1" aria-label={`Tipo de ${te.equipo}`}>
                        <SelectValue placeholder="Seleccionar..." />
                      </SelectTrigger>
                      <SelectContent>
                        {tiposDispositivo.map((t) => (
                          <SelectItem key={t.id} value={t.id}>
                            {t.nombre}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="cotizacion-marca">Marca *</Label>
                    <Input
                      id="cotizacion-marca"
                      value={equipo.marca || ""}
                      onChange={(e) => setEquipo((p) => ({ ...p, marca: e.target.value || null }))}
                      placeholder={ejemplosEquipo(equipo.tipoDispositivo, rubro).marca}
                      disabled={loading}
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor="cotizacion-modelo">Modelo *</Label>
                    <Input
                      id="cotizacion-modelo"
                      value={equipo.modelo || ""}
                      onChange={(e) => setEquipo((p) => ({ ...p, modelo: e.target.value || null }))}
                      placeholder={ejemplosEquipo(equipo.tipoDispositivo, rubro).modelo}
                      disabled={loading}
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor="cotizacion-color">Color</Label>
                    <Input
                      id="cotizacion-color"
                      value={equipo.color || ""}
                      onChange={(e) => setEquipo((p) => ({ ...p, color: e.target.value || null }))}
                      disabled={loading}
                      className="mt-1"
                    />
                  </div>
                  {equipo.tipoDispositivo === "CELULAR" && (
                    <div>
                      <Label htmlFor="cotizacion-imei">IMEI</Label>
                      <Input
                        id="cotizacion-imei"
                        value={equipo.imei || ""}
                        onChange={(e) => setEquipo((p) => ({ ...p, imei: e.target.value || null }))}
                        disabled={loading}
                        className="mt-1"
                      />
                    </div>
                  )}
                  <div>
                    <Label htmlFor="cotizacion-serie">{t("serie")}</Label>
                    <Input
                      id="cotizacion-serie"
                      value={equipo.numeroSerie || ""}
                      onChange={(e) => setEquipo((p) => ({ ...p, numeroSerie: e.target.value || null }))}
                      disabled={loading}
                      className="mt-1"
                    />
                  </div>
                </div>
                <div>
                  <Label htmlFor="cotizacion-problema">Problema reportado *</Label>
                  <Textarea
                    id="cotizacion-problema"
                    value={equipo.problemaReportado}
                    onChange={(e) => setEquipo((p) => ({ ...p, problemaReportado: e.target.value }))}
                    placeholder={`Descripción del problema ${te.del}...`}
                    rows={2}
                    disabled={loading}
                    className="mt-1"
                  />
                </div>
              </div>

              <ChecklistPicker
                tipoDispositivoId={equipo.tipoDispositivoId || null}
                value={checklistValue}
                onChange={setChecklistValue}
                disabled={loading}
              />

              <div className="flex items-start justify-between gap-3 p-3 border rounded-lg bg-muted/20">
                <div className="space-y-0.5">
                  <Label htmlFor="sinRevisar" className="text-sm font-medium">
                    {etiquetaCasillaSinRevisar(t("equipo"))}
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Presupuesto sin revisar: el PDF y el link al cliente aclaran que los valores son estimativos y pueden cambiar al revisarlo.
                  </p>
                </div>
                <Switch
                  id="sinRevisar"
                  checked={equipo.sinRevisar === true}
                  onCheckedChange={(v) => setEquipo((p) => ({ ...p, sinRevisar: v }))}
                  disabled={loading}
                  className="mt-1"
                />
              </div>

              <div className="space-y-3 p-3 border rounded-lg bg-muted/20">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <Wrench className="h-4 w-4" /> Condiciones técnicas
                </div>
                {!equipo.sinRevisar && (
                <div>
                  <Label htmlFor="cotizacion-diagnostico">Diagnóstico técnico</Label>
                  <Textarea
                    id="cotizacion-diagnostico"
                    value={condiciones.diagnostico || ""}
                    onChange={(e) => setCondiciones((p) => ({ ...p, diagnostico: e.target.value || null }))}
                    placeholder={`Qué encontró el ${t("tecnico").toLowerCase()} al revisar ${te.el} (distinto del problema reportado por el cliente)`}
                    rows={2}
                    disabled={loading}
                    className="mt-1"
                  />
                </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <Label htmlFor="cotizacion-plazo">Plazo estimado (días)</Label>
                    <Input
                      id="cotizacion-plazo"
                      type="text"
                      inputMode="numeric"
                      min="0"
                      value={condiciones.plazoEstimadoDias ?? ""}
                      onChange={(e) => setCondiciones((p) => ({ ...p, plazoEstimadoDias: e.target.value ? parseInt(e.target.value) : null }))}
                      placeholder="Ej: 5"
                      disabled={loading}
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor="cotizacion-anticipo">Anticipo</Label>
                    <ImporteOPorcentaje
                      id="cotizacion-anticipo"
                      texto={anticipoValorStr}
                      onTexto={setAnticipoValorStr}
                      tipo={condiciones.anticipoTipo}
                      onTipo={(anticipoTipo) => setCondiciones((p) => ({ ...p, anticipoTipo }))}
                      disabled={loading}
                      className="flex-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor="cotizacion-plazo-retiro">Plazo de retiro (días)</Label>
                    <Input
                      id="cotizacion-plazo-retiro"
                      type="text"
                      inputMode="numeric"
                      min="0"
                      value={condiciones.politicaAbandonoDias ?? ""}
                      onChange={(e) => setCondiciones((p) => ({ ...p, politicaAbandonoDias: e.target.value ? parseInt(e.target.value) : null }))}
                      placeholder="Ej: 60"
                      disabled={loading}
                      className="mt-1"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="cotizacion-garantia">Garantía (días)</Label>
                    <Input
                      id="cotizacion-garantia"
                      type="text"
                      inputMode="numeric"
                      min="0"
                      value={garantiaDiasStr}
                      onChange={(e) => setGarantiaDiasStr(e.target.value)}
                      placeholder="30"
                      disabled={loading || condiciones.garantiaAlcance === "NINGUNA"}
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label>Alcance de garantía</Label>
                    <Select
                      value={condiciones.garantiaAlcance}
                      onValueChange={(v) => setCondiciones((p) => ({ ...p, garantiaAlcance: v as CondicionesTecnicas["garantiaAlcance"] }))}
                      disabled={loading}
                    >
                      <SelectTrigger className="mt-1" aria-label="Alcance de garantía">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="AMBOS">Repuesto y mano de obra</SelectItem>
                        <SelectItem value="REPUESTO">Solo repuesto</SelectItem>
                        <SelectItem value="MANO_OBRA">Solo mano de obra</SelectItem>
                        <SelectItem value="NINGUNA">Sin garantía</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            </CollapsibleSection>
          )}

          {/* Ítems */}
          <div ref={itemsRef}>
          <CollapsibleSection key={`items-${aperturaItems}`} title="Ítems" icon={FileText} defaultOpen>
            {/* Items Header - Hidden on mobile */}
            <div className="hidden sm:grid gap-2 text-sm font-medium text-muted-foreground border-b pb-2" style={{ gridTemplateColumns: "4fr 1fr 1.5fr 1.5fr 1.5fr 2fr 0.5fr" }}>
              <div>Descripción</div>
              <div>Unidad</div>
              <div className="text-center">Cantidad</div>
              <div className="text-center">Precio unit.</div>
              <div className="text-center">Descuento</div>
              <div className="text-right">Subtotal</div>
              <div></div>
            </div>

            {items.map((item, index) => {
              const faltantes = marcarFaltantes && !itemVacio(item) ? faltantesDeItem(item) : []
              const avisoId = faltantes.length > 0 ? `item-aviso-${index}` : undefined
              return (
              <div key={`item-${index}`} data-item-fila data-testid="item-presupuesto">
                <ItemRow
                  item={item}
                  index={index}
                  onUpdate={updateItem}
                  onRemove={removeItem}
                  disabled={loading}
                  showTipoRepuesto={isPresupuesto}
                  mostrarCostos={mostrarCostos}
                  cotizacion={cotizacion}
                  faltantes={faltantes}
                  avisoId={avisoId}
                />
                {avisoId && (
                  <p id={avisoId} role="alert" className="mt-1 text-sm text-destructive-text">
                    {avisoDeFaltantes(faltantes)}
                  </p>
                )}
                <PedidoClienteNota comentario={item.comentarioCliente} adjuntos={item.adjuntos} />
              </div>
              )
            })}

            <div className="flex gap-2 flex-wrap">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addItem}
                disabled={loading}
              >
                <Plus className="mr-2 h-4 w-4" />
                Agregar ítem
              </Button>
              {!isEditing && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleLoadTemplates}
                  disabled={loading}
                >
                  <BookOpen className="mr-2 h-4 w-4" />
                  Cargar plantilla
                </Button>
              )}
            </div>

            {/* Template selector */}
            {showTemplates && (
              <div className="border rounded-lg p-3 bg-muted/30 space-y-2">
                <p className="text-sm font-medium">Seleccionar plantilla:</p>
                {errorTemplates ? (
                  <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="text-destructive-text">{errorTemplates}</span>
                    <Button type="button" variant="outline" size="sm" onClick={() => void cargarTemplates()}>
                      Reintentar
                    </Button>
                  </div>
                ) : templates.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No hay plantillas guardadas</p>
                ) : (
                  templates.map((t: any) => (
                    <Button
                      key={t.id}
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="w-full justify-start"
                      onClick={() => applyTemplate(t)}
                    >
                      {t.nombre}
                      <span className="ml-auto text-xs text-muted-foreground">{t.items.length} {t.items.length === 1 ? "ítem" : "ítems"}</span>
                    </Button>
                  ))
                )}
              </div>
            )}
          </CollapsibleSection>
          </div>

          {/* Descuentos y totales */}
          <CollapsibleSection title="Descuentos y totales" icon={Calculator} defaultOpen>
            {/* Descuento Global + IVA */}
            <div className="flex flex-col sm:flex-row sm:items-end gap-3 p-3 bg-muted/50 rounded-lg">
              <div className="flex-1">
                <Label htmlFor="cotizacion-descuento" className="text-sm">Descuento global</Label>
                <ImporteOPorcentaje
                  id="cotizacion-descuento"
                  texto={descuentoGlobalValorStr}
                  onTexto={(texto) => { setDescuentoGlobalValorStr(texto); setDescuentoDelCliente(false) }}
                  tipo={descuentoGlobalTipo}
                  onTipo={(tipo) => { setDescuentoGlobalTipo(tipo); setDescuentoDelCliente(false) }}
                  disabled={loading}
                  className="w-32"
                />
                {descuentoDelCliente && (
                  <p className="mt-1 text-xs text-muted-foreground">Es el de este cliente mayorista. Podés cambiarlo.</p>
                )}
              </div>
              <div>
                <Label htmlFor="cotizacion-iva" className="text-sm">IVA</Label>
                <Select
                  value={String(ivaPorcentaje)}
                  onValueChange={(v) => setIvaPorcentaje(parseFloat(v))}
                  disabled={loading}
                >
                  <SelectTrigger id="cotizacion-iva" className="w-32 mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ivaOptions.map((opt) => (
                      <SelectItem key={opt} value={String(opt)}>
                        {opt}%
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {/* Con la moneda extranjera habilitada la cotización sale de las líneas en divisa (REQ-5.1). */}
              {!multimoneda && (
              <div>
                <Label htmlFor="cotizacion-tipo-cambio" className="text-sm">Tipo cambio USD (opcional)</Label>
                <MoneyInput
                  id="cotizacion-tipo-cambio"
                  placeholder="Ej: 1.250"
                  value={tipoCambio}
                  onValueChange={setTipoCambio}
                  disabled={loading}
                  className="w-36 mt-1"
                />
              </div>
              )}
            </div>

            {/* Totales Desglose */}
            <div className="flex justify-end">
              <div className="w-72 p-4 bg-muted rounded-lg space-y-1.5">
                <div className="flex justify-between text-sm">
                  <span>Subtotal:</span>
                  <span>{formatPrice(subtotalBruto)}</span>
                </div>
                {descuentoItems > 0 && (
                  <div className="flex justify-between text-sm text-success-text">
                    <span>Desc. ítems:</span>
                    <span>-{formatPrice(descuentoItems)}</span>
                  </div>
                )}
                {descuentoGlobal > 0 && (
                  <div className="flex justify-between text-sm text-success-text">
                    <span>Desc. global:</span>
                    <span>-{formatPrice(descuentoGlobal)}</span>
                  </div>
                )}
                {ivaPorcentaje > 0 && (
                  <>
                    <div className="flex justify-between text-sm text-muted-foreground">
                      <span>Subtotal gravable:</span>
                      <span>{formatPrice(subtotalGravable)}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span>IVA ({ivaPorcentaje}%):</span>
                      <span>{formatPrice(ivaAmount)}</span>
                    </div>
                  </>
                )}
                <div className="flex justify-between font-bold text-lg pt-1 border-t">
                  <span>Total:</span>
                  <span>{formatPrice(total)}</span>
                </div>
                {mostrarCostos && tieneCostos && (
                  <div className="pt-2 mt-1 border-t space-y-1">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Costo repuestos:</span>
                      <span>{formatPrice(costoRepuestos)}</span>
                    </div>
                    <div className="flex justify-between text-sm font-medium text-success-text">
                      <span>Ganancia bruta:</span>
                      <span>{formatPrice(Math.max(0, subtotalGravable - costoRepuestos))}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </CollapsibleSection>

          {/* Detalles y notas */}
          <CollapsibleSection title="Detalles y notas" icon={FileText} defaultOpen={false}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <DatePicker
                  id="fechaVencimiento"
                  label="Válido hasta"
                  value={fechaVencimiento}
                  onChange={setFechaVencimiento}
                  min={todayInTimeZone(timezone)}
                  disabled={loading}
                />
              </div>
            </div>

            <div>
              <Label htmlFor="notas">Notas</Label>
              <Textarea
                id="notas"
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                placeholder="Notas adicionales para el cliente..."
                rows={3}
                disabled={loading}
              />
            </div>

            <div>
              <Label htmlFor="terminos">Términos y condiciones</Label>
              <Textarea
                id="terminos"
                value={terminos}
                onChange={(e) => setTerminos(e.target.value)}
                placeholder="Términos y condiciones del presupuesto..."
                rows={4}
                disabled={loading}
              />
            </div>
          </CollapsibleSection>

          {editaAceptada && (
            <fieldset className="rounded-lg border border-warning/40 bg-warning/10 p-4">
              <legend className="px-1 text-sm font-medium">
                Este presupuesto ya fue aceptado por el cliente. ¿Cómo guardamos los cambios?
              </legend>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {([
                  {
                    value: "MANTENER" as const,
                    titulo: "Sigue aceptado",
                    detalle: "Para cambios ya acordados con el cliente. Se mantiene su firma y se ajusta el stock reservado.",
                  },
                  {
                    value: "PEDIR_FIRMA" as const,
                    titulo: "Pedir la firma de nuevo",
                    detalle: "Se borra la firma, se libera el stock reservado y vuelve a Enviado para que el cliente lo apruebe.",
                  },
                ]).map((opcion) => (
                  <label
                    key={opcion.value}
                    className={`flex cursor-pointer gap-3 rounded-md border bg-background p-3 text-sm transition-colors ${
                      modoAceptada === opcion.value ? "border-primary ring-1 ring-primary" : "hover:bg-muted/50"
                    }`}
                  >
                    <input
                      type="radio"
                      name="modoAceptada"
                      value={opcion.value}
                      checked={modoAceptada === opcion.value}
                      onChange={() => setModoAceptada(opcion.value)}
                      className="mt-1"
                    />
                    <span>
                      <span className="block font-medium">{opcion.titulo}</span>
                      <span className="block text-muted-foreground">{opcion.detalle}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {/* Actions */}
          <FormActionBar>
            <Button type="button" variant="outline" onClick={() => void pedirCierre()}>
              Cancelar
            </Button>
            <Button type="submit" disabled={loading}>
              <Calculator className="mr-2 h-4 w-4" />
              {loading
                ? "Guardando..."
                : isEditing
                ? "Actualizar presupuesto"
                : "Crear presupuesto"}
            </Button>
          </FormActionBar>
        </form>
      </CardContent>
    </Card>
  )
}
