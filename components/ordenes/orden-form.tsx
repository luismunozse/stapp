"use client"

import { useState, useEffect, useMemo, useRef, useCallback } from "react"
import { useSession } from "next-auth/react"
import { useForm, type FieldErrors } from "react-hook-form"
import { toast } from "sonner"
import { avisoParaLeer } from "@/components/shared/aviso-para-leer"
import { avisoFotosNoGuardadas } from "@/lib/fotos/aviso-fotos"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Spinner } from "@/components/ui/spinner"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { DatePicker } from "@/components/ui/date-picker"
import { FormActionBar } from "@/components/ui/form-action-bar"
import { DraftRestoredNotice } from "@/components/ui/draft-restored-notice"
import { X, Plus, Lock, Grid3X3, ClipboardCheck, ChevronDown, ChevronUp, Check, ArrowLeft } from "lucide-react"
import { FieldSectionLabel } from "@/components/ui/field-section-label"
import { cn } from "@/lib/utils"
import { PatternLock } from "@/components/ui/pattern-lock"
import { ClienteSelector } from "@/components/cotizaciones/cliente-selector"
import { OrdenCreadaModal } from "./orden-creada-modal"
import { UpgradeModal } from "@/components/billing/upgrade-modal"
import { usePlanLimitError } from "@/lib/hooks/use-plan-limit-error"
import { compressImage } from "@/lib/image-compression"
import { useTiposDispositivo } from "@/hooks/use-tipos-dispositivo"
import { useTipoDispositivoConfig } from "@/hooks/use-tipo-dispositivo-config"
import { useFormDraft } from "@/hooks/use-form-draft"
import { HojaAlta } from "@/components/ordenes/hoja-alta"
import { AvisoNoCargo } from "@/components/ordenes/aviso-no-cargo"
import { leerApi, pedirApi } from "@/lib/pedir-api"
import { TrabajosARealizarInput } from "@/components/ordenes/trabajos-a-realizar-input"
import {
  stripSensitiveClienteFields,
  type WithoutSensitiveClienteFields,
} from "@/lib/cliente-draft-projection"
import { useTerminologia, useCurrency } from "@/contexts/currency-context"
import { ejemplosEquipo } from "@/lib/rubros/ejemplos-equipo"
import { getTaxIdLabel } from "@/lib/countries"
import { todayInTimeZone } from "@/lib/timezone"
import { SignaturePad } from "@/components/firma/signature-pad"
import { useOffline } from "@/contexts/offline-context"
import { useModal } from "@/contexts/modal-context"
import { STORES } from "@/lib/offline/constants"
import type { Cliente, CampoExtra } from "@/types"
import { isValidImei, sanitizeImei } from "@/lib/imei"
import { VehiculoSelector } from "@/components/vehiculos/vehiculo-selector"
import type { Vehiculo } from "@/lib/vehiculos/vehiculo"
import { tecnicoOfrecido } from "@/lib/sucursal-ordenes"
import { parseMoneyInput } from "@/lib/parse-money"
import { descuentoClientePct } from "@/lib/precios"
import { convertirALocal } from "@/lib/currency/convert"
import {
  presupuestoConServicios,
  resolverServicioAlta,
  sanearServiciosBorrador,
  serviciosAltaParaEnviar,
  totalServiciosAlta,
  type ServicioAlta,
} from "@/lib/servicios/servicios-alta"
import { SugerenciaMayorista, type PresupuestoConDescuento } from "./precio-mayorista"
import { motivoBloqueoDivisa, useCotizacionLineaNueva } from "./divisa-orden"
import { AvisoSumaServicios, ServiciosAlta } from "./servicios-alta"
import { FotosIngreso, type FotoPreview } from "./fotos-ingreso"
import { AccesoriosPicker } from "./accesorios-picker"
import { TipoDispositivoPicker } from "./tipo-dispositivo-picker"
import { CamposExtraFields } from "./campos-extra-fields"
import {
  EstadoFisicoRecepcion,
  ESTADO_FISICO_FOCO_ID,
  ESTADO_FISICO_VACIO,
  sanearEstadoFisicoBorrador,
  type EstadoFisicoValor,
} from "./danos/estado-fisico-recepcion"
import type { EstadoFisicoPDF } from "@/lib/ordenes/estado-fisico-lineas"
import { esPcDeEscritorio } from "@/lib/ordenes/checklist-obligatorio"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"
import { tipoUnico } from "@/lib/tipo-unico"

const ordenSchema = z.object({
  clienteId: z.string().min(1, "El cliente es requerido"),
  dispositivo: z.string().min(1, "Ingresá el modelo o una descripción"),
  tipoDispositivo: z.string().min(1, "Elegí el tipo"),
  marca: z.string().optional(),
  color: z.string().optional(),
  imei: z.string().optional().or(z.literal("")),
  problemaReportado: z.string().min(1, "El problema es requerido"),
  accesorios: z.string().optional(),
  codigoAccesoDispositivo: z.string().optional(),
  telefonoContacto: z.string().optional(),
  // 0 se acepta (el submit lo manda como "sin presupuesto"); rechazarlo
  // trababa el alta sin ningun aviso, porque el campo esta en el paso 2.
  presupuesto: z.union([z.number().min(0, "El presupuesto no puede ser negativo"), z.nan(), z.undefined()]).optional(),
  // Lo que se va a hacer ("Cambio de batería"): sale en la hoja de recepción junto al monto.
  trabajoARealizar: z.string().max(200, "Máximo 200 caracteres").optional(),
  fechaPrometida: z.string().optional(),
  observaciones: z.string().optional(),
  notasInternas: z.string().optional(),
})

type OrdenFormData = z.infer<typeof ordenSchema>

const SIN_SERVICIOS: ServicioAlta[] = []

/** Un item del checklist esta sin responder si es Si/No sin elegir, o texto /
 *  opcion vacios. "No" es una respuesta valida. */
function checklistItemFaltante(tipo: string, value: boolean | string | null | undefined): boolean {
  if (tipo === "BOOLEAN") return value !== true && value !== false
  if (tipo === "TEXT" || tipo === "SELECT") return typeof value !== "string" || value.trim() === ""
  return false
}

const CHECKLIST_ITEM_REQUERIDO_MSG = "Completá este ítem obligatorio"

const ESTADO_FISICO_REQUERIDO_MSG = "Marcá el estado físico o indicá «Sin daños visibles»"

/** Valores base del formulario. Vive afuera del componente (sin dependencias
 *  de hooks) para que useForm(defaultValues) y el discard del borrador usen
 *  la MISMA lista: cuando se duplicaba a mano, los campos que faltaban en la
 *  copia (register() sin control) se quedaban con el texto del borrador
 *  descartado y se enviaban igual en el submit. */
function ordenFormDefaults(): OrdenFormData {
  return {
    clienteId: "",
    dispositivo: "",
    tipoDispositivo: "",
    marca: "",
    color: "",
    imei: "",
    problemaReportado: "",
    accesorios: "",
    codigoAccesoDispositivo: "",
    telefonoContacto: "",
    presupuesto: undefined,
    trabajoARealizar: "",
    fechaPrometida: "",
    observaciones: "",
    notasInternas: "",
  }
}

/** Lo que este formulario consume del cliente elegido: el id (para saber si el
 *  objeto corresponde al clienteId cargado), nombre y telefono (modal de orden
 *  creada, placeholder de contacto), y tipoCliente/razonSocial/cuit para el
 *  bloque de empresa. Se guarda esto en el estado en vez del Cliente entero
 *  para que ningun campo de la ficha llegue al formulario sin que se note. */
type ClienteResumen = Pick<
  Cliente,
  "id" | "nombre" | "telefono" | "tipoCliente" | "razonSocial" | "cuit" | "tipoPrecio" | "descuentoPct"
>

/** Proyeccion que ademas se persiste. Los datos personales (aca, el cuit: es
 *  dato fiscal y solo alimenta una linea informativa del bloque de empresa) los
 *  saca la proyeccion compartida, la misma que usa cliente-form.tsx, para que
 *  la regla no dependa de que cada formulario se acuerde de escribirla. */
type ClienteDraftSnapshot = WithoutSensitiveClienteFields<ClienteResumen>

/** Estructura minima que alcanza para proyectar. Mas laxa que el Cliente del
 *  dominio a proposito: el buscador (cliente-selector.tsx) declara su propio
 *  tipo con casi todo opcional, y los prefills (turno, deep-link) llegan como
 *  JSON sin tipar. */
interface ClienteProyectable {
  id: string
  nombre: string
  telefono?: string | null
  tipoCliente?: string | null
  razonSocial?: string | null
  cuit?: string | null
  tipoPrecio?: string | null
  descuentoPct?: number | null
}

function toClienteResumen(cliente: ClienteProyectable | null | undefined): ClienteResumen | null {
  if (!cliente) return null
  return {
    id: cliente.id,
    nombre: cliente.nombre,
    telefono: cliente.telefono ?? "",
    tipoCliente: (cliente.tipoCliente ?? undefined) as ClienteResumen["tipoCliente"],
    razonSocial: cliente.razonSocial ?? null,
    cuit: cliente.cuit ?? null,
    tipoPrecio: (cliente.tipoPrecio ?? undefined) as ClienteResumen["tipoPrecio"],
    descuentoPct: cliente.descuentoPct ?? null,
  }
}

/** Snapshot persistido por useFormDraft (hooks/use-form-draft.ts). Deja
 *  afuera fotos, firma del checklist (binarios), el codigo de acceso del
 *  equipo (ver el limite de persistencia en getValue) y todo lo que se
 *  re-obtiene solo con fetch (listas de tecnicos/operadores/sectores, template
 *  del checklist). Una proyeccion del cliente SI se guarda: ClienteSelector
 *  re-hidrata su propio display a partir del id, pero nunca llama a onChange
 *  (ver cliente-selector.tsx), asi que sin esto el selector de Sector/Area de
 *  empresas no aparece y el modal de orden creada sale sin nombre ni
 *  telefono del cliente.
 *
 *  `sena` y `presupuestoAceptado` tampoco entran, por el mismo motivo que
 *  `terminosAceptados` en recepcion-form.tsx: un borrador no puede reclamar
 *  plata. La sena genera un movimiento de caja en el submit y "presupuesto
 *  aceptado" es la conformidad que lo habilita, asi que restaurarlos registra
 *  un cobro que el cliente nunca hizo en esta visita. Perderlos al restaurar
 *  es aceptable; inventar un pago no. */
interface OrdenDraftValue {
  form: Omit<OrdenFormData, "codigoAccesoDispositivo">
  selectedClienteObj: ClienteDraftSnapshot | null
  accesoriosSeleccionados: string[]
  otroAccesorio: string
  camposExtraValues: Record<string, any>
  metodoPagoSena: string
  selectedSectorId: string
  selectedTecnicoId: string
  selectedRecibidoPorId: string
  checklistValores: Record<string, boolean | string | null>
  /** Template al que pertenecen las CLAVES de `checklistValores`. El template
   *  en si no se persiste (se re-pide por tipo de equipo al restaurar), y sin
   *  este id no habia forma de notar que el de la organizacion cambio en los 7
   *  dias que vive el borrador: las respuestas quedaban indexadas por items que
   *  ya no existen. Opcional para los borradores escritos antes de que este
   *  campo existiera, que se tratan como "de otro template". */
  checklistTemplateId?: string | null
  checklistNotas: string
  /** Pins del estado fisico de recepcion (locales, sin numero) o "sin daños".
   *  Opcional para los borradores escritos antes de que existiera; se sanea
   *  al restaurar (ver sanearEstadoFisicoBorrador). */
  estadoFisico?: EstadoFisicoValor
  /** Presupuesto con el descuento mayorista ya aplicado: sin esto, al restaurar
   *  se volvía a ofrecer sobre el monto rebajado. */
  presupuestoConDescuento?: PresupuestoConDescuento | null
  /** Servicios elegidos de la lista. Opcional para los borradores de antes de
   *  que existieran; se sanea al restaurar (ver sanearServiciosBorrador). */
  servicios?: ServicioAlta[]
}

interface OrdenFormProps {
  onClose: () => void
  onSuccess: () => void
  fromTurnoId?: string
  initialClienteId?: string
  /** Cuando se renderiza dentro de un overlay/sheet con scroll propio: la barra
   *  de acciones se ancla al fondo del sheet en vez de despejar el bottom-nav. */
  inSheet?: boolean
}

interface OrdenCreadaData {
  id: string
  numeroOrden: number
  codigoOrden?: string
  dispositivo: string
  problemaReportado: string
  presupuesto?: number | null
  fechaPrometida?: string | null
  publicToken?: string | null
  cliente: {
    nombre: string
    telefono: string
  }
  telefonoContacto?: string | null
  organizationName?: string
  // Campos extra para comprobante térmico
  tipoDispositivo?: string
  marca?: string | null
  color?: string | null
  imei?: string | null
  accesorios?: string | null
  observaciones?: string | null
  estado?: string
  costoFinal?: number | null
  fechaIngreso?: string | null
  clienteId?: string
  organizationLogoUrl?: string | null
  organizationTelefono?: string | null
  organizationDireccion?: string | null
  organizationComprobanteTerminos?: string | null
  estadoFisico?: EstadoFisicoPDF | null
  /** Servicios cargados con la orden: el ticket los detalla junto al presupuesto. */
  servicios?: Array<{ nombre: string; cantidad: number }>
}

export function OrdenForm({ onClose, onSuccess, fromTurnoId, initialClienteId, inSheet = false }: OrdenFormProps) {
  const term = useTerminologia()
  const te = useTextosEquipo()
  const { pais, danosRecepcionObligatorio, rubro, timezone } = useCurrency()
  const { offlineFetch } = useOffline()
  const { showError, showInfo, confirm, alert } = useModal()
  const { data: session } = useSession()
  const isTecnicoRole = session?.user?.role === "TECNICO"
  // Los servicios mueven el monto de la orden: solo ADMIN, como la solapa Servicios de la ficha.
  const isAdmin = session?.user?.role === "ADMIN"
  const [loading, setLoading] = useState(false)
  const [selectedClienteObj, setSelectedClienteObj] = useState<ClienteResumen | null>(null)
  const [fotos, setFotos] = useState<FotoPreview[]>([])
  const [accesoriosSeleccionados, setAccesoriosSeleccionados] = useState<string[]>([])
  const [otroAccesorio, setOtroAccesorio] = useState("")
  const [passwordType, setPasswordType] = useState<"text" | "pattern">("text")
  const [showOrdenCreadaModal, setShowOrdenCreadaModal] = useState(false)
  const [ordenCreada, setOrdenCreada] = useState<OrdenCreadaData | null>(null)
  const [showUpgradeModal, setShowUpgradeModal] = useState(false)
  const planLimitError = usePlanLimitError()
  const [presupuestoAceptado, setPresupuestoAceptado] = useState(false)
  const [presupuestoConDescuento, setPresupuestoConDescuento] = useState<PresupuestoConDescuento | null>(null)
  const [servicios, setServicios] = useState<ServicioAlta[]>([])
  // Draft en string para permitir escribir decimales (coma es-AR). Se parsea con senaNum.
  const [sena, setSena] = useState("")
  const senaNum = parseMoneyInput(sena)
  const [metodoPagoSena, setMetodoPagoSena] = useState<string>("EFECTIVO")
  const [comprimiendo, setComprimiendo] = useState(false)
  const [camposExtraValues, setCamposExtraValues] = useState<Record<string, any>>({})
  const [selectedSectorId, setSelectedSectorId] = useState<string>("")
  const [sectoresCliente, setSectoresCliente] = useState<Array<{ id: string; nombre: string }>>([])
  const [tecnicosDisponibles, setTecnicosDisponibles] = useState<Array<{ id: string; nombre: string; activo: boolean }>>([])
  // True only once the list was fetched successfully (an empty list counts): until then, or after a
  // failure, a technician held from a draft or an appointment is not judged against it.
  const [tecnicosCargados, setTecnicosCargados] = useState(false)
  const [selectedTecnicoId, setSelectedTecnicoId] = useState<string>("")
  // What the picker shows and the order carries: a technician restored from a draft or taken from
  // the appointment, whom the picker does not offer, is nobody.
  const tecnicoElegido = tecnicoOfrecido(selectedTecnicoId, tecnicosDisponibles, tecnicosCargados)
  // Una lista que no cargó no es una lista vacía: se avisa y se puede volver a pedir.
  const [noCargo, setNoCargo] = useState({ tecnicos: false, operadores: false, sectores: false })
  const [intento, setIntento] = useState({ tecnicos: 0, operadores: 0, sectores: 0 })
  const reintentar = (lista: keyof typeof intento) => setIntento((i) => ({ ...i, [lista]: i[lista] + 1 }))
  const [operadoresDisponibles, setOperadoresDisponibles] = useState<Array<{ id: string; nombre: string }>>([])
  const [selectedRecibidoPorId, setSelectedRecibidoPorId] = useState<string>("")
  const [nuevoSectorNombre, setNuevoSectorNombre] = useState("")
  const [crearSectorLoading, setCrearSectorLoading] = useState(false)
  const [checklistTemplate, setChecklistTemplate] = useState<any>(null)
  /** Tipo de equipo (codigo; "" = template por defecto de la organizacion) para
   *  el que se resolvio `checklistTemplate`. `null` mientras no resolvio
   *  ninguno todavia. Es lo que separa "el template que se va a enviar es otro"
   *  de "el template de este tipo todavia no llego", que es la diferencia entre
   *  descartar respuestas huerfanas y descartar respuestas validas. */
  const [checklistTemplateTipo, setChecklistTemplateTipo] = useState<string | null>(null)
  /** El ultimo pedido del template fallo. No bloquea el alta (ver
   *  `checklistCargando`): se avisa y se ofrece reintentar. */
  const [checklistError, setChecklistError] = useState(false)
  /** Se incrementa con "Reintentar" para volver a pedir el template. */
  const [checklistReintento, setChecklistReintento] = useState(0)
  const [checklistValores, setChecklistValores] = useState<Record<string, boolean | string | null>>({})
  const [checklistNotas, setChecklistNotas] = useState("")
  const [checklistFirma, setChecklistFirma] = useState<string | null>(null)
  const [checklistFirmaMime, setChecklistFirmaMime] = useState<string | null>(null)
  /** Se incrementa para remontar el SignaturePad (mismo mecanismo que
   *  recepcion-form.tsx). El pad es NO controlado: el trazo vive en su canvas y
   *  solo lo borra su propio boton "Limpiar", asi que poner `checklistFirma` en
   *  null no lo toca. Cada vez que el formulario descarta la firma tiene que
   *  bumpear esta key, o la pantalla sigue mostrando el trazo y el cartel
   *  "Firma capturada" de una conformidad que la orden ya no lleva. */
  const [firmaResetKey, setFirmaResetKey] = useState(0)
  const [checklistOpen, setChecklistOpen] = useState(true)
  /** Se prende al primer "Crear orden" con items requeridos sin responder:
   *  desde ahi cada item requerido vacio muestra su aviso debajo. */
  const [checklistIntentoEnviar, setChecklistIntentoEnviar] = useState(false)
  const [estadoFisico, setEstadoFisico] = useState<EstadoFisicoValor>(ESTADO_FISICO_VACIO)
  /** Igual que `checklistIntentoEnviar`: el aviso de estado fisico obligatorio
   *  sale recien despues del primer "Crear orden" sin marcarlo. */
  const [estadoFisicoIntentoEnviar, setEstadoFisicoIntentoEnviar] = useState(false)
  const estadoFisicoFaltante =
    danosRecepcionObligatorio && estadoFisico.danos.length === 0 && !estadoFisico.sinDanos
  /** Campo a enfocar cuando el paso que lo contiene ya este en pantalla. El
   *  IMEI vive en el paso 1 y se valida tambien desde el submit (que puede salir
   *  de cualquier paso): sin esperar al render, el input todavia no existe y el
   *  foco se pierde. Lo mismo el checklist, que vive en el paso 3. */
  const [enfocarPendiente, setEnfocarPendiente] = useState<
    { tipo: "imei" } | { tipo: "checklist"; itemId: string } | { tipo: "estadoFisico" } | null
  >(null)
  /** Origen de las respuestas del checklist que restauro un borrador, mientras
   *  todavia no se resolvio el template contra el que hay que compararlas. Ver
   *  el efecto que descarta las respuestas huerfanas.
   *
   *  Estado y no ref: la comparacion vive en un efecto propio, asi que tiene
   *  que despertarlo. Mientras era una ref, el unico que la leia era el efecto
   *  del fetch del template -- y ese solo corre cuando cambia el tipo de
   *  equipo, o sea nunca cuando el borrador no tiene tipo o trae uno que la
   *  organizacion borro. */
  const [checklistDelBorrador, setChecklistDelBorrador] = useState<{
    templateId: string | null
    tipoDispositivo: string
  } | null>(null)
  const [currentStep, setCurrentStep] = useState(1)
  const totalSteps = 3
  // Prefill desde turno
  const [turnoPrefill, setTurnoPrefill] = useState<null | {
    requiereCrearCliente: boolean
    clienteSnapshot: { nombre: string; telefono: string; email?: string | null } | null
  }>(null)
  const { tipos: tiposDispositivo, loading: tiposLoading, error: errorTipos, refetch: recargarTipos } = useTiposDispositivo()

  const {
    register,
    handleSubmit,
    formState: { errors },
    setValue,
    watch,
    getValues,
    trigger,
    clearErrors,
    setError,
    reset,
  } = useForm<OrdenFormData>({
    resolver: zodResolver(ordenSchema),
    defaultValues: ordenFormDefaults(),
  })

  const tipoDispositivo = watch("tipoDispositivo")

  // --- Borrador local (useFormDraft) ----------------------------------------
  // Siempre "new record": esta pantalla solo crea ordenes, nunca las edita.
  // El `scope` separa los borradores por origen: una orden abandonada desde un
  // turno (o desde un deep-link ?clienteId=) no tiene por que reaparecer en el
  // alta de mostrador siguiente, que es otra orden distinta.
  /** El borrador que este formulario efectivamente aplico. Es lo que se usa
   *  para DERIVAR el aviso de "se restauró un borrador" (ver
   *  `draftNoticeVisible`, debajo del hook) en vez de tener un booleano aparte:
   *  ese booleano tenia un `set(true)` por cada camino de restauracion y un
   *  `set(false)` por cada camino que da de baja el borrador, y alcanzaba con
   *  que uno solo se olvidara de apagarlo para dejar el cartel colgado. Este
   *  formulario tenia justo ese caso: la key cambia de turno sin remontar (ver
   *  el latch de abajo), y la rama "key nueva, sin borrador" no lo bajaba, asi
   *  que el aviso quedaba sobre un alta que no restauro nada -- con "Descartar"
   *  al lado, que corre el descarte entero igual. */
  const [appliedDraft, setAppliedDraft] = useState<OrdenDraftValue | null>(null)
  /** El borrador ya aplicado, POR IDENTIDAD y no un booleano ni un scope:
   *  `fromTurnoId` / `initialClienteId` salen de useSearchParams
   *  (ordenes-list.tsx) y el overlay se queda montado, asi que abrir el alta de
   *  otro turno desde la agenda cambia la key del hook sin remontar este
   *  componente. Un latch booleano se quedaba pegado en el primer borrador y el
   *  segundo no se aplicaba nunca (el hook si lo contaba como restaurado, asi
   *  que el flush siguiente lo pisaba con lo que quedo en pantalla del turno
   *  anterior); un latch por scope se adelanta al hook, porque el scope cambia
   *  en el render y `draft` recien en el commit siguiente, y aplica el borrador
   *  del turno viejo sobre el nuevo. La identidad del objeto es lo unico que
   *  esta sincronizado con el estado del hook: cada re-lectura devuelve uno
   *  nuevo, cada re-render devuelve el mismo. */
  const draftAppliedRef = useRef<OrdenDraftValue | null>(null)
  /** Origen del borrador que este formulario aplico, envuelto para poder
   *  distinguir "ninguno" (null) del alta de mostrador, cuyo scope ES null.
   *
   *  Guarda el SCOPE y no un booleano porque los efectos de origen (turno,
   *  deep-link) lo leen en el mismo commit en que cambia el origen -- y en ese
   *  commit `draft` todavia es el del origen ANTERIOR, asi que el efecto que lo
   *  aplica no volvio a correr y un booleano seguia en true. El deep-link nuevo
   *  se salteaba entonces su `setValue("clienteId", ...)` y el formulario se
   *  quedaba con el cliente del borrador viejo, mientras el fetch en vuelo si
   *  dejaba el cliente nuevo en `selectedClienteObj`: la pantalla mostraba uno y
   *  la orden se creaba para el otro. Comparado contra el scope del render que
   *  lo lee, el latch no puede contestar por un origen que ya no es este. */
  const draftRestoredRef = useRef<{ scope: string | null } | null>(null)
  /** Scope del borrador segun el origen del alta. Una sola definicion para la
   *  key del hook y para el latch de arriba: si se calcularan por separado,
   *  volverian a poder hablar de origenes distintos. */
  const draftScope = fromTurnoId
    ? `turno:${fromTurnoId}`
    : initialClienteId
      ? `cliente:${initialClienteId}`
      : null
  /** True solo si el borrador aplicado es el de ESTE origen. Cada call site
   *  pasa el scope de su propio render (el del origen para el que salio a pedir
   *  datos), no el que este vigente cuando la promesa resuelve. */
  const isDraftRestoredFor = (scope: string | null) =>
    draftRestoredRef.current !== null && draftRestoredRef.current.scope === scope
  /** Raiz del formulario para el gate de interaccion del hook: ClienteSelector
   *  monta ClienteForm (su propio <form>) adentro de este, y escribir en ese
   *  dialog no es una edicion del alta. */
  const formRef = useRef<HTMLFormElement>(null)
  const { draft, ready: draftReady, clearDraft, notifyChange } = useFormDraft<OrdenDraftValue>({
    feature: "orden-form",
    // El restore recorre estructuras del borrador (checklistValores,
    // accesoriosSeleccionados): un borrador viejo con otra forma haria estallar
    // el efecto que las aplica y el alta quedaria en pantalla blanca.
    validate: (data) => {
      const value = data as OrdenDraftValue
      return (
        !!value &&
        typeof value.form === "object" &&
        value.form !== null &&
        Array.isArray(value.accesoriosSeleccionados) &&
        typeof value.checklistValores === "object" &&
        value.checklistValores !== null
      )
    },
    rootRef: formRef,
    scope: draftScope,
    // `getValues()` en vez de `watch()`: leer el form entero en render
    // suscribe este componente (1500 lineas, 3 pasos) a cada tecla. El
    // borrador no necesita re-render, solo el valor al momento de grabar.
    //
    // LIMITE DE PERSISTENCIA — lo que se devuelve aca queda en localStorage en
    // texto plano, 7 dias, en una terminal que comparten varios operadores y
    // que no borra nada al cerrar sesion. Solo entra lo que el formulario
    // restaurado necesita para seguir cargandose: nada de codigos de acceso al
    // equipo, nada de la ficha del cliente mas alla de la proyeccion de abajo.
    // Antes de agregar un campo aca, preguntarse si molestaria verlo en la
    // pantalla del proximo turno.
    getValue: () => {
      const { codigoAccesoDispositivo: _codigo, ...form } = getValues()
      return {
        form,
        selectedClienteObj: selectedClienteObj
          ? stripSensitiveClienteFields(selectedClienteObj)
          : null,
        accesoriosSeleccionados,
        otroAccesorio,
        camposExtraValues,
        metodoPagoSena,
        presupuestoConDescuento,
        servicios,
        selectedSectorId,
        selectedTecnicoId,
        selectedRecibidoPorId,
        checklistValores,
        // Las claves de `checklistValores` son ids de items de ESTE template:
        // sin el id, un borrador restaurado despues de que la organizacion lo
        // editara manda respuestas huerfanas bajo el templateId nuevo.
        //
        // Con `checklistDelBorrador` puesto, las respuestas todavia son las que
        // restauro el borrador y el template al que pertenecen es el que venia
        // con el: `checklistTemplate` es en esa ventana el default de la
        // organizacion (el tipo de equipo aun no resolvio) o null (el fetch del
        // montaje se cancelo al aplicarse el tipo del borrador). Estampar ese
        // era escribir el id equivocado sobre respuestas validas, y en la
        // apertura siguiente el guard de huerfanas las tiraba por no coincidir
        // con su propio template -- el mecanismo puesto para protegerlas
        // volviendose en su contra. El efecto de mas abajo apaga
        // `checklistDelBorrador` en cuanto resuelve el template del tipo: de ahi
        // en adelante el que corresponde vuelve a ser el que hay en pantalla.
        checklistTemplateId: checklistDelBorrador
          ? checklistDelBorrador.templateId
          : (checklistTemplate?.id ?? null),
        checklistNotas,
        estadoFisico,
      }
    },
  })

  /** El aviso no puede sobrevivir al borrador que anuncia: sale solo mientras
   *  el borrador que el hook tiene AHORA es exactamente el que este formulario
   *  aplico. `clearDraft` pone `draft` en null en todos los caminos que lo dan
   *  de baja (submit, encolado offline, "Descartar") y una key nueva sin nada
   *  guardado lo deja en null tambien, asi que ninguno de ellos -- ni los que
   *  todavia no existen -- puede dejar el cartel colgado sin acordarse de
   *  apagarlo. */
  const draftNoticeVisible = draft !== null && appliedDraft === draft

  // Los cambios de react-hook-form ya no re-renderizan el formulario, asi que
  // hay que avisarle al borrador por suscripcion.
  useEffect(() => {
    const subscription = watch(() => notifyChange())
    return () => subscription.unsubscribe()
  }, [watch, notifyChange])

  /** Datos de origen ya traidos del servidor (turno / deep-link). Se guardan
   *  aunque el borrador gane, porque descartarlo tiene que devolver el
   *  formulario al estado precargado: los dos efectos que lo aplican dependen
   *  de [origen, draftReady] y descartar no mueve ninguna de las dos, asi que
   *  no vuelven a correr solos. */
  const turnoPrefillDataRef = useRef<any>(null)
  const deepLinkClienteRef = useRef<ClienteResumen | null>(null)

  /** "Recibido por" que corresponde cuando el alta se abre limpia: el propio
   *  operador salvo que sea admin (ver el efecto que lo preselecciona). Se
   *  calcula afuera de ese efecto porque el descarte del borrador tiene que
   *  poder reponerlo: el efecto depende de la sesion, y descartar no la mueve,
   *  asi que no vuelve a correr solo. */
  const recibidoPorPorDefecto =
    session?.user?.id && session.user.role !== "ADMIN" ? session.user.id : ""

  /** Deja el alta como recien abierta, ANTES de lo que aporte el origen. Es el
   *  estado en blanco completo -- incluido lo que no vive en react-hook-form
   *  (accesorios, checklist, campos extra) y lo que no se persiste pero viaja
   *  con la orden si sobrevive (fotos, firma de conformidad).
   *
   *  Una sola definicion para sus dos usos ("Descartar" y el cambio de origen):
   *  cuando se duplicaba, el campo que faltaba en la copia se enviaba igual en
   *  el submit siguiente, que es justo lo que estas dos operaciones existen
   *  para evitar. */
  const resetFormToBlank = useCallback(() => {
    reset(ordenFormDefaults())
    setAccesoriosSeleccionados([])
    setOtroAccesorio("")
    setCamposExtraValues({})
    setPresupuestoAceptado(false)
    setSena("")
    setMetodoPagoSena("EFECTIVO")
    setPresupuestoConDescuento(null)
    setServicios([])
    setSelectedSectorId("")
    setSelectedTecnicoId("")
    setSelectedRecibidoPorId(recibidoPorPorDefecto)
    setChecklistValores({})
    setChecklistNotas("")
    setChecklistIntentoEnviar(false)
    setEstadoFisico(ESTADO_FISICO_VACIO)
    setEstadoFisicoIntentoEnviar(false)
    // Ya no hay respuestas restauradas que comparar contra ningun template.
    setChecklistDelBorrador(null)
    setCurrentStep(1)
    setSelectedClienteObj(null)
    // Fotos y firma del checklist no se persisten, asi que no vienen del
    // borrador -- pero si sobreviven se suben con la orden siguiente: fotos de
    // otro equipo y una conformidad firmada por otra persona.
    setFotos([])
    setChecklistFirma(null)
    setChecklistFirmaMime(null)
    setFirmaResetKey((prev) => prev + 1)
  }, [reset, recibidoPorPorDefecto])

  /** Origen que este efecto vio la ultima vez; `undefined` mientras no corrio
   *  ninguna vez, que es lo que separa "el alta acaba de abrirse" de "el origen
   *  cambio debajo del formulario". */
  const draftScopeRef = useRef<string | null | undefined>(undefined)

  useEffect(() => {
    if (!draftReady) return
    if (draftScopeRef.current !== undefined && draftScopeRef.current !== draftScope) {
      // El origen cambio sin que el componente se remonte: el overlay del
      // listado solo hace setShowForm(true) y `fromTurno` / `clienteId` salen de
      // useSearchParams, asi que el boton Atras del navegador (o abrir el alta
      // de otro cliente) cambia las props en pleno vuelo. Lo que quedaba en
      // pantalla era del origen anterior mientras la key del hook ya era la
      // nueva: la primera tecla persistia los datos del turno viejo bajo el
      // borrador del alta de mostrador, que es otra orden y de otro cliente.
      //
      // Se vuelve al estado en blanco y se corta aca: `draft` todavia es el del
      // origen ANTERIOR en este commit. El del origen nuevo llega en el
      // siguiente y se aplica encima, igual que al montar.
      draftScopeRef.current = draftScope
      draftAppliedRef.current = null
      draftRestoredRef.current = null
      setAppliedDraft(null)
      // Lo precargado tampoco sirve para este origen: cada efecto de origen
      // vuelve a pedir lo suyo, y dejarlo cacheado hace que "Descartar" reponga
      // los datos del turno anterior.
      turnoPrefillDataRef.current = null
      deepLinkClienteRef.current = null
      setTurnoPrefill(null)
      resetFormToBlank()
      return
    }
    draftScopeRef.current = draftScope
    // El latch se toca DESPUES de saber que hay algo que aplicar (mismo
    // criterio que cliente-form.tsx). Marcarlo antes dejaba el formulario "con
    // el borrador ya aplicado" sin haberlo aplicado: si el hook volvia a
    // resolver la key (otro turno, una sesion que se cae y vuelve) y aparecia un
    // borrador que otra pestana habia escrito, este efecto no lo tocaba nunca
    // -- pero el hook si lo contaba como restaurado, asi que el flush siguiente
    // lo pisaba en silencio con lo que hubiera en pantalla y el aviso no salia.
    if (!draft) {
      // Key nueva y sin borrador: lo que quedo marcado como restaurado era del
      // origen anterior, y con esa marca puesta el prefill de ESTE turno se
      // saltea a si mismo al resolver (lee draftRestoredRef).
      draftRestoredRef.current = null
      return
    }
    if (draftAppliedRef.current === draft) return
    draftAppliedRef.current = draft
    draftRestoredRef.current = { scope: draftScope }
    try {
      // El codigo de acceso no se persiste (ver el limite en getValue): se
      // repone vacio para no dejar el campo en undefined si un borrador viejo
      // todavia lo trae.
      reset({ ...draft.form, codigoAccesoDispositivo: "" })
      setSelectedClienteObj(draft.selectedClienteObj ?? null)
      setAccesoriosSeleccionados(draft.accesoriosSeleccionados)
      setOtroAccesorio(draft.otroAccesorio)
      setCamposExtraValues(draft.camposExtraValues)
      // La plata NO se restaura (ni se guarda, ver OrdenDraftValue). Un
      // borrador viejo puede traer todavia los dos campos: se reponen en cero
      // explicitamente para que ni siquiera por ahi se cuele un cobro.
      setPresupuestoAceptado(false)
      setSena("")
      setMetodoPagoSena(draft.metodoPagoSena)
      setPresupuestoConDescuento(draft.presupuestoConDescuento ?? null)
      setServicios(sanearServiciosBorrador(draft.servicios))
      setSelectedSectorId(draft.selectedSectorId)
      setSelectedTecnicoId(draft.selectedTecnicoId)
      setSelectedRecibidoPorId(draft.selectedRecibidoPorId)
      setChecklistValores(draft.checklistValores)
      setChecklistNotas(draft.checklistNotas)
      setEstadoFisico(sanearEstadoFisicoBorrador(draft.estadoFisico, draft.form.tipoDispositivo ?? null))
      setEstadoFisicoIntentoEnviar(false)
      // No se puede comparar todavia: el template se re-pide por tipo de equipo
      // y la lista de tipos aun no resolvio. Queda pendiente para el efecto que
      // descarta las respuestas huerfanas.
      setChecklistDelBorrador(
        Object.keys(draft.checklistValores).length > 0
          ? {
              templateId: draft.checklistTemplateId ?? null,
              tipoDispositivo: draft.form.tipoDispositivo ?? "",
            }
          : null
      )
      // El paso tampoco se restaura (ni se guarda): reabrir en el paso 3 deja
      // fuera de pantalla todo lo que se venia cargando, y arrancar en el 1
      // obliga a pasar por delante de cada campo antes de crear la orden.
      setAppliedDraft(draft)
    } catch (error) {
      // Ultima red, ademas del `validate` del hook: una excepcion aca corre
      // dentro de un efecto, o sea que desmonta el arbol entero y deja el alta
      // en blanco. Mejor perder el borrador que la pantalla.
      console.error("Borrador de orden invalido, se descarta:", error)
      draftRestoredRef.current = null
      clearDraft()
      setAppliedDraft(null)
      reset(ordenFormDefaults())
    }
  }, [draftReady, draft, draftScope, reset, clearDraft, resetFormToBlank])

  /** Escribe en el formulario lo que vino del turno. Vive afuera del efecto
   *  para que el descarte pueda re-aplicarlo sin volver a pedirlo al servidor. */
  const applyTurnoPrefill = (d: any) => {
    if (d.cliente) {
      setSelectedClienteObj(toClienteResumen(d.cliente))
      setValue("clienteId", d.cliente.id, { shouldValidate: true })
    }
    if (d.orden?.tipoDispositivo) setValue("tipoDispositivo", d.orden.tipoDispositivo)
    if (d.orden?.dispositivo) setValue("dispositivo", d.orden.dispositivo)
    if (d.orden?.marca) setValue("marca", d.orden.marca)
    if (d.orden?.imei) setValue("imei", d.orden.imei)
    if (d.orden?.problemaReportado) setValue("problemaReportado", d.orden.problemaReportado)
    if (d.orden?.observaciones) setValue("observaciones", d.orden.observaciones)
    if (d.orden?.telefonoContacto) setValue("telefonoContacto", d.orden.telefonoContacto)
    if (d.orden?.tecnicoId) setSelectedTecnicoId(d.orden.tecnicoId)
    if (d.orden?.fechaPrometida) {
      setValue("fechaPrometida", String(d.orden.fechaPrometida).slice(0, 10))
    }
  }

  const discardDraft = () => {
    // El aviso se apaga solo: `clearDraft` deja `draft` en null en este mismo
    // commit y de ahi se deriva (ver draftNoticeVisible).
    clearDraft()
    draftRestoredRef.current = null
    resetFormToBlank()
    // Lo precargado por el origen NO es del borrador: descartar tiene que dejar
    // el alta como si se acabara de abrir desde el turno / deep-link. Sin esto
    // quedaba entera en blanco y la unica forma de recuperar los datos del
    // turno era recargar la pagina. Si el fetch todavia no respondio, el que se
    // encarga es el efecto: relee draftRestoredRef al resolver.
    if (fromTurnoId) {
      if (turnoPrefillDataRef.current) applyTurnoPrefill(turnoPrefillDataRef.current)
    } else if (initialClienteId) {
      setValue("clienteId", initialClienteId, { shouldValidate: true })
      if (deepLinkClienteRef.current) setSelectedClienteObj(deepLinkClienteRef.current)
    }
  }

  // Prefill desde turno (si la orden nace de una visita agendada).
  //
  // Espera a que el borrador se haya resuelto (draftReady) en vez de correr
  // en paralelo: los dos escriben los mismos campos y quien ganaba dependia
  // de cuando respondia el fetch. Precedencia definida: si hay borrador de
  // ESTE turno, lo que el usuario ya escribio gana y el prefill queda solo
  // para el aviso de "crear cliente".
  useEffect(() => {
    if (!fromTurnoId || !draftReady) return
    let cancelled = false
    const scopeDelFetch = draftScope
    fetch(`/api/turnos/${fromTurnoId}/prefill-orden`, { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) {
          const j = await r.json().catch(() => ({}))
          throw new Error(j.error || "No se pudo cargar el turno")
        }
        return r.json()
      })
      .then((d) => {
        if (cancelled) return
        setTurnoPrefill({
          requiereCrearCliente: !!d.requiereCrearCliente,
          clienteSnapshot: d.clienteSnapshot || null,
        })
        // Se cachea siempre, incluso en modo "solo aviso": es lo que el
        // descarte del borrador re-aplica (ver discardDraft).
        turnoPrefillDataRef.current = d
        // Se relee al resolver, no al arrancar el efecto: si el operador
        // descarto el borrador mientras el fetch estaba en vuelo, el prefill
        // que llega es justo lo que hay que aplicar. Contra el scope de ESTE
        // turno, no contra el que este vigente al resolver: la respuesta que
        // llega es la del origen que la pidio.
        if (isDraftRestoredFor(scopeDelFetch)) return
        applyTurnoPrefill(d)
      })
      .catch((err) => {
        void showError(err.message || "Error al cargar datos del turno")
      })
    return () => { cancelled = true }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromTurnoId, draftReady])

  // Preselección de cliente vía deep-link (?clienteId=) — no aplica si viene
  // de turno. Misma precedencia que el prefill de turno: el borrador de este
  // mismo deep-link (la key lo incluye) gana sobre el re-prefill.
  useEffect(() => {
    if (!initialClienteId || fromTurnoId || !draftReady) return
    let cancelled = false
    const scopeDelFetch = draftScope
    // Contra el scope de ESTE deep-link: el latch todavia puede estar puesto
    // por el borrador del cliente anterior (el efecto que lo aplica no volvio a
    // correr en este commit), y saltear el setValue por eso deja la orden a
    // nombre del cliente que ya no esta en pantalla.
    if (!isDraftRestoredFor(scopeDelFetch)) {
      setValue("clienteId", initialClienteId, { shouldValidate: true })
    }
    // El cliente se pide igual aunque gane el borrador: descartarlo tiene que
    // poder devolverlo sin un segundo viaje al servidor (ver discardDraft).
    fetch(`/api/clientes/${initialClienteId}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((cliente) => {
        if (cancelled || !cliente || cliente.error) return
        const resumen = toClienteResumen(cliente)
        deepLinkClienteRef.current = resumen
        if (isDraftRestoredFor(scopeDelFetch)) return
        setSelectedClienteObj(resumen)
      })
      .catch(() => {})
    return () => { cancelled = true }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialClienteId, draftReady])

  // Get the selected tipo object (used below for the checklist template fetch by id)
  const tipoSeleccionado = useMemo(
    () => tiposDispositivo.find((t) => t.codigo === tipoDispositivo),
    [tiposDispositivo, tipoDispositivo]
  )

  /** PC de escritorio: el checklist de recepcion (pantalla, bateria, bisagras,
   *  cargador...) no aplica, asi que sus items obligatorios dejan de bloquear
   *  la creacion. Se pueden completar igual. */
  const checklistSinObligatorios = esPcDeEscritorio({
    tipoNombre: tipoSeleccionado?.nombre,
    tipoPc: camposExtraValues.tipoPc,
  })

  // Get the selected tipo's effective config and its derived fields
  const {
    config,
    accesoriosDisponibles,
    problemasComunes,
    marcasDisponibles,
    camposExtra,
    showImei,
    showPassword,
    showColor,
    showMarca,
  } = useTipoDispositivoConfig(tiposDispositivo, tipoDispositivo)
  const imeiLabel = config.campos?.imei?.label || term("serie")
  const imeiPlaceholder = config.campos?.imei?.placeholder || ""
  const imeiMaxLength = config.campos?.imei?.maxLength
  const imeiEsImei = config.campos?.imei?.validacion === "imei"

  // Handle campo extra changes with autoMarca and usarComoDispositivo support
  const handleCampoExtraChange = (campo: CampoExtra, value: any) => {
    setCamposExtraValues((prev) => ({ ...prev, [campo.key]: value }))

    // If this field replaces the device name
    if (campo.usarComoDispositivo && typeof value === "string") {
      setValue("dispositivo", value, { shouldValidate: true })
      if (value.trim()) clearErrors("dispositivo")
    }

    // Auto-fill brand based on keywords in value
    if (campo.autoMarca && typeof value === "string") {
      for (const [keyword, brand] of Object.entries(campo.autoMarca)) {
        if (value.includes(keyword)) {
          setValue("marca", brand)
          break
        }
      }
    }
  }

  // Con un solo tipo en el negocio no hay nada que elegir. Se mira el valor
  // vigente y no el del render: un borrador o un turno pueden haberlo puesto
  // en este mismo commit.
  useEffect(() => {
    const unico = tiposLoading ? null : tipoUnico(tiposDispositivo)
    if (!draftReady || !unico || getValues("tipoDispositivo")) return
    setValue("tipoDispositivo", unico.codigo)
  }, [draftReady, tiposLoading, tiposDispositivo, tipoDispositivo, appliedDraft, getValues, setValue])

  // Clear fields when device type changes
  const handleTipoChange = async (nuevoTipo: string) => {
    // Los pins estan marcados sobre el dibujo del tipo actual: con otro tipo
    // marcarian lugares de otro dibujo. Se pregunta antes de tocar nada; si el
    // operador se arrepiente, el tipo (y todo lo que se limpia abajo) queda.
    if (estadoFisico.danos.length > 0 && nuevoTipo !== getValues("tipoDispositivo")) {
      const ok = await confirm({
        title: `¿Cambiar el tipo de ${te.equipo}?`,
        description: `Cambiar el tipo de ${te.equipo} borra los daños marcados`,
        confirmText: "Cambiar tipo",
        variant: "warning",
      })
      if (!ok) return
      setEstadoFisico((prev) => ({ ...prev, danos: [] }))
    }
    setValue("tipoDispositivo", nuevoTipo, { shouldValidate: true })
    if (nuevoTipo) clearErrors("tipoDispositivo")
    setAccesoriosSeleccionados([])
    setCamposExtraValues({})
    // Las respuestas del checklist pertenecen al template del tipo anterior.
    // Se limpian ACA (accion explicita del usuario) y no en el efecto que
    // trae el template: ese efecto tambien corre al montar y cuando la lista
    // de tipos resuelve tarde, y ahi borraba un checklist recien restaurado
    // de un borrador — con el agravante de que el submit solo guarda el
    // checklist si tiene valores, asi que se perdia sin ningun aviso.
    setChecklistValores({})
    setChecklistNotas("")
    setChecklistFirma(null)
    setChecklistFirmaMime(null)
    setFirmaResetKey((prev) => prev + 1)
    // Las respuestas que venian del borrador se acaban de ir con el cambio de
    // tipo: ya no hay nada que comparar contra ningun template.
    setChecklistDelBorrador(null)
    // If new type has a usarComoDispositivo field, clear dispositivo so it gets set by the field
    const nuevoTipoObj = tiposDispositivo.find((t) => t.codigo === nuevoTipo)
    const nuevoConfig = nuevoTipoObj?.config
    const hasUsarComoDispositivo = nuevoConfig?.camposExtra?.some((c) => c.usarComoDispositivo)
    if (hasUsarComoDispositivo) {
      setValue("dispositivo", "")
    }
  }

  /** Completa el equipo (y el cliente, si falta) con un vehículo ya cargado. */
  const handleVehiculo = async (v: Vehiculo) => {
    const tipo = tiposDispositivo.find((t) => t.codigo === v.tipo)
    if (tipo && tipo.codigo !== getValues("tipoDispositivo")) {
      await handleTipoChange(tipo.codigo)
      // Se arrepintió de cambiar el tipo: no se toca nada más.
      if (getValues("tipoDispositivo") !== tipo.codigo) return
    }
    setValue("imei", v.patente)
    setValue("marca", v.marca || "")
    setValue("dispositivo", v.modelo || "", { shouldValidate: !!v.modelo })
    // El kilometraje no se copia: hay que anotar el de este ingreso.
    const claves = new Set(tipo?.config?.camposExtra?.map((c) => c.key) ?? [])
    const extras = Object.fromEntries(
      Object.entries({ anio: v.anio, combustible: v.combustible, chasis: v.chasis }).filter(([k, val]) => val && claves.has(k))
    )
    setCamposExtraValues(({ anio: _a, combustible: _c, chasis: _ch, kilometraje: _k, ...prev }) => ({ ...prev, ...extras }))

    if (!v.clienteId || getValues("clienteId")) return
    const duenio = v.clienteId
    setValue("clienteId", duenio, { shouldValidate: true })
    try {
      const res = await fetch(`/api/clientes/${duenio}`, { cache: "no-store" })
      if (res.ok && getValues("clienteId") === duenio) setSelectedClienteObj(toClienteResumen(await res.json()))
    } catch {
      // El cliente ya quedó elegido; solo falta su resumen.
    }
  }

  // Fetch checklist template when device type changes
  useEffect(() => {
    let cancelled = false
    const tipoId = tipoSeleccionado?.id
    const codigoTipo = tipoSeleccionado?.codigo ?? ""

    const fetchChecklistTemplate = async () => {
      try {
        const url = tipoId
          ? `/api/checklist-templates/by-device-type?tipoDispositivoId=${tipoId}`
          : `/api/checklist-templates/by-device-type`
        const res = await fetch(url)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = await res.json()
        // `cancelled`: el operador puede cambiar de tipo antes de que llegue
        // esta respuesta, y la vieja pisaria al template del tipo nuevo.
        if (cancelled) return
        // Solo el template: las respuestas se limpian en handleTipoChange
        // (ver el comentario ahi). Este efecto tambien corre al montar.
        setChecklistTemplate(data.template)
        setChecklistTemplateTipo(codigoTipo)
        setChecklistError(false)
      } catch (error) {
        console.error("Error fetching checklist template:", error)
        if (cancelled) return
        // Sin template no hay checklist que enviar, y dejar en pantalla el del
        // tipo anterior es peor: el submit lo mandaria con las respuestas de
        // este. La resolucion se marca igual (aunque haya fallado) para que las
        // respuestas restauradas no queden esperando un template que no vino.
        setChecklistTemplate(null)
        setChecklistTemplateTipo(codigoTipo)
        setChecklistError(true)
      }
    }

    fetchChecklistTemplate()
    return () => {
      cancelled = true
    }
  }, [tipoSeleccionado?.id, tipoSeleccionado?.codigo, checklistReintento])

  /** El template del tipo de equipo elegido todavia no resolvio (o la lista de
   *  tipos misma). Mientras tanto "Crear orden" queda deshabilitado: como se
   *  puede crear desde el paso 1, sin este freno un alta rapida salteaba los
   *  items obligatorios de un checklist que aun no habia llegado. Un fetch
   *  fallido cuenta como resuelto (ver el catch de arriba), asi que una caida
   *  del endpoint no deja el mostrador sin poder tomar ordenes. */
  const checklistCargando =
    tiposLoading || checklistTemplateTipo !== (tipoSeleccionado?.codigo ?? "")

  /**
   * Las respuestas del checklist se indexan por id de item del template, pero
   * el template no se persiste en el borrador: al restaurar se vuelve a pedir
   * por tipo de equipo. Si la organizacion lo reemplazo dentro de los 7 dias que
   * vive el borrador, las claves restauradas no corresponden a ningun item: el
   * checklist se dibuja vacio y el submit igual las manda bajo el templateId
   * nuevo.
   *
   * Y "lo edito" no es lo mismo que "lo reemplazo": el endpoint de edicion
   * actualiza la fila en el lugar, con lo cual sacarle o agregarle items deja el
   * MISMO id. Por eso no alcanza con comparar ids -- cada clave restaurada se
   * valida ademas contra los items que el template tiene hoy.
   *
   * Vive en su propio efecto, y no adentro del fetch, porque ahi la comparacion
   * dependia de que la respuesta del servidor llegara despues de que el borrador
   * se aplicara, y directamente no corria en los dos casos en que el tipo del
   * borrador no resuelve nunca (un borrador sin tipo de equipo, o de un tipo que
   * la organizacion borro) ni cuando el fetch fallaba, porque la llamada estaba
   * adentro del `if (res.ok)`.
   */
  useEffect(() => {
    if (!checklistDelBorrador) return
    // El tipo del borrador todavia puede estar por resolver.
    if (tiposLoading) return
    const codigoTipo = tipoSeleccionado?.codigo ?? ""
    if (codigoTipo !== checklistDelBorrador.tipoDispositivo) {
      // El tipo con el que se respondio el checklist ya no existe en la
      // organizacion (si lo hubiera cambiado el operador, handleTipoChange ya
      // limpio esto): el template que se va a enviar es otro, con otros items.
      setChecklistDelBorrador(null)
      setChecklistValores({})
      return
    }
    // El template DE ESTE TIPO todavia no resolvio. Comparar contra el que haya
    // en pantalla descartaria respuestas validas: el primer fetch del montaje
    // sale con el tipo aun sin resolver y trae el default de la organizacion.
    if (checklistTemplateTipo !== codigoTipo) return
    setChecklistDelBorrador(null)
    if ((checklistTemplate?.id ?? null) !== checklistDelBorrador.templateId) {
      // Las notas son texto libre, no estan indexadas por item: se conservan.
      setChecklistValores({})
      return
    }
    // Mismo id de template, pero eso no alcanza: PUT /api/checklist-templates/[id]
    // lo edita EN EL LUGAR y los items viven en su propia tabla, asi que
    // agregarle o sacarle items durante los 7 dias que vive el borrador deja el
    // id intacto. Comparar solo el id dejaba pasar respuestas indexadas por
    // items que ya no existen, bajo un templateId que si -- invisibles en la
    // ficha, igual que si el template hubiera cambiado entero. Se valida cada
    // clave contra los items de hoy.
    const itemsVigentes = new Set<string>(
      ((checklistTemplate?.items ?? []) as { id?: string }[])
        .map((item) => item.id)
        .filter((id): id is string => typeof id === "string")
    )
    setChecklistValores((previas) => {
      const claves = Object.keys(previas).filter((clave) => itemsVigentes.has(clave))
      // Sin cambios se devuelve el mismo objeto: un objeto nuevo por cada
      // resolucion de template re-dispara todo lo que depende de estas
      // respuestas sin que ninguna haya cambiado.
      if (claves.length === Object.keys(previas).length) return previas
      return Object.fromEntries(claves.map((clave) => [clave, previas[clave]]))
    })
  }, [
    checklistDelBorrador,
    tiposLoading,
    tipoSeleccionado?.codigo,
    checklistTemplate,
    checklistTemplateTipo,
  ])

  // Fetch sectors when client changes
  const clienteId = watch("clienteId")
  const clienteSeleccionadoObj = selectedClienteObj?.id === clienteId ? selectedClienteObj : undefined

  const esClienteEmpresa = clienteSeleccionadoObj?.tipoCliente === "EMPRESA" || !!clienteSeleccionadoObj?.razonSocial

  // --- Servicios elegidos de la lista -----------------------------------------
  const serviciosOrden = isAdmin ? servicios : SIN_SERVICIOS
  const pctCliente = descuentoClientePct(clienteSeleccionadoObj)
  // Marca y modelo solo importan si algún servicio tiene precios por modelo: sin
  // esa condición, cada tecla del modelo volvería a dibujar el formulario entero.
  const equipoOrden = serviciosOrden.some((s) => s.variantes.length > 0)
    ? [watch("marca"), watch("dispositivo")].filter(Boolean).join(" ")
    : ""
  const cotizacionServicios = useCotizacionLineaNueva(null, false)
  const totalServicios = totalServiciosAlta(serviciosOrden, equipoOrden, pctCliente, (monto, moneda) => {
    if (!moneda) return monto
    if (motivoBloqueoDivisa(moneda, cotizacionServicios) || cotizacionServicios.tipoCambio === null) return null
    return convertirALocal(monto, cotizacionServicios.tipoCambio, cotizacionServicios.unidad)
  })
  const totalServiciosPrevio = useRef(0)

  // El presupuesto acompaña a la suma de los servicios mientras nadie lo escriba a mano.
  useEffect(() => {
    if (totalServicios === null || totalServicios === totalServiciosPrevio.current) return
    const anterior = totalServiciosPrevio.current
    totalServiciosPrevio.current = totalServicios
    const actual = getValues("presupuesto")
    const nuevo = presupuestoConServicios(actual, anterior, totalServicios)
    if (nuevo === actual) return
    setValue("presupuesto", nuevo, { shouldDirty: true, shouldValidate: true })
    if (nuevo === undefined) {
      // Sin presupuesto no se ve la seña: si quedara marcada, se cobraría igual.
      setPresupuestoAceptado(false)
      setSena("")
    }
  }, [totalServicios, getValues, setValue])

  // Fetch técnicos disponibles (solo para ADMIN / no-TECNICO)
  useEffect(() => {
    if (isTecnicoRole) return
    const fetchTecnicos = async () => {
      try {
        // The branch this order will be created in: what the server validates the assignment against.
        const res = await pedirApi("/api/tecnicos?alcance=escritura", { cache: "no-store" }, "No pudimos cargar los técnicos.")
        const data = await res.json()
        setTecnicosDisponibles(
          (data || [])
            .filter((t: any) => t.activo !== false)
            .map((t: any) => ({ id: t.id, nombre: t.nombre, activo: t.activo !== false }))
        )
        setTecnicosCargados(true)
        setNoCargo((n) => ({ ...n, tecnicos: false }))
      } catch {
        setNoCargo((n) => ({ ...n, tecnicos: true }))
      }
    }
    fetchTecnicos()
  }, [isTecnicoRole, intento.tecnicos])

  // Fetch operadores disponibles para "Recibido por".
  // Excluimos a los ADMIN: si no se elige a nadie, se asume que la orden la
  // recibió el administrador que la carga (resuelto server-side por fallback).
  useEffect(() => {
    leerApi("/api/operadores")
      .then((data) => {
        setNoCargo((n) => ({ ...n, operadores: false }))
        if (Array.isArray(data)) {
          setOperadoresDisponibles(
            data
              .filter((o) => o.rol !== "ADMIN")
              .map((o) => ({ id: o.id, nombre: o.nombre }))
          )
        }
      })
      .catch(() => setNoCargo((n) => ({ ...n, operadores: true })))
  }, [intento.operadores])

  // Pre-seleccionar al usuario actual solo si NO es admin. Para un admin se deja
  // "Sin asignar" a propósito: el fallback server-side ya lo registra como receptor.
  useEffect(() => {
    if (recibidoPorPorDefecto && !selectedRecibidoPorId) {
      setSelectedRecibidoPorId(recibidoPorPorDefecto)
    }
  }, [recibidoPorPorDefecto])

  // Sector elegido y lista de sectores del cliente. El sector se limpia solo
  // cuando el cliente CAMBIA de verdad: este efecto tambien corre al montar y
  // cuando `esClienteEmpresa` pasa a true (el objeto Cliente llega despues),
  // y ahi borraba el sector que acababa de restaurar un borrador.
  const sectoresClienteIdRef = useRef<string | null>(null)
  useEffect(() => {
    const clienteActual = clienteId || null
    const clienteAnterior = sectoresClienteIdRef.current
    sectoresClienteIdRef.current = clienteActual
    if (clienteAnterior !== null && clienteAnterior !== clienteActual) {
      setSelectedSectorId("")
    }
    setSectoresCliente([])
    setNoCargo((n) => ({ ...n, sectores: false }))
    if (!clienteId || !esClienteEmpresa) return

    let vigente = true
    const fetchSectores = async () => {
      try {
        const data = await leerApi(`/api/clientes/${clienteId}/sectores`)
        if (vigente) setSectoresCliente(data)
      } catch {
        if (vigente) setNoCargo((n) => ({ ...n, sectores: true }))
      }
    }
    fetchSectores()
    return () => { vigente = false }
  }, [clienteId, esClienteEmpresa, intento.sectores])

  // Manejar seleccion de fotos
  // Recibe los archivos ya sea del selector, arrastrados o pegados: el
  // <input type="file"> y su reset viven dentro de FotosIngreso.
  const handleFiles = async (fileArray: File[]) => {
    if (fileArray.length === 0) return

    setComprimiendo(true)

    const processFile = async (file: File): Promise<FotoPreview | null> => {
      if (!file.type.startsWith("image/")) {
        return null
      }

      try {
        const compressedFile = await compressImage(file)

        return new Promise((resolve) => {
          const reader = new FileReader()
          reader.onloadend = () => {
            resolve({
              id: Math.random().toString(36).substr(2, 9),
              preview: reader.result as string,
              file: compressedFile,
              descripcion: "",
            })
          }
          reader.onerror = () => resolve(null)
          reader.readAsDataURL(compressedFile)
        })
      } catch (error) {
        console.error("Error procesando imagen:", error)
        return null
      }
    }

    try {
      const results = await Promise.all(fileArray.map(processFile))
      const validPhotos = results.filter((p): p is FotoPreview => p !== null)

      if (validPhotos.length > 0) {
        setFotos((prev) => [...prev, ...validPhotos])
      }

      // Un solo aviso agregado (evita apilar modales si fallan varias).
      const fallidas = fileArray.length - validPhotos.length
      if (fallidas > 0) {
        await showError(
          fallidas === fileArray.length
            ? "No se pudo procesar ninguna imagen. Verificá que sean archivos de imagen válidos."
            : `${fallidas} de ${fileArray.length} imágenes no se pudieron procesar.`
        )
      }
    } finally {
      setComprimiendo(false)
    }
  }

  const removeFoto = (id: string) => {
    setFotos((prev) => prev.filter((f) => f.id !== id))
  }

  const updateFotoDescripcion = (id: string, descripcion: string) => {
    setFotos((prev) =>
      prev.map((f) => (f.id === id ? { ...f, descripcion } : f))
    )
  }

  const toggleAccesorio = (id: string) => {
    setAccesoriosSeleccionados((prev) =>
      prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]
    )
  }

  const addOtroAccesorio = () => {
    if (otroAccesorio.trim()) {
      setAccesoriosSeleccionados((prev) => [...prev, otroAccesorio.trim()])
      setOtroAccesorio("")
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
    } catch (e) {
      console.error("Error creating sector:", e)
      await showError("No pudimos crear el sector. Probá de nuevo.")
    } finally {
      setCrearSectorLoading(false)
    }
  }

  const onSubmit = async (data: OrdenFormData) => {
    // El boton ya esta deshabilitado en este caso; esto cubre cualquier otro
    // camino que llegue al submit.
    if (checklistCargando) {
      toast.info("Esperá a que cargue el checklist de ingreso")
      return
    }
    // Red de seguridad: el paso 1 ya valida el IMEI al tocar "Siguiente", pero
    // si llega invalido hasta aca (p. ej. la config del tipo de equipo resolvio
    // despues de pasar el paso 1) el error quedaba en un campo que no esta en
    // pantalla y "Crear Orden" no hacia nada visible.
    if (!validarImei(data.imei)) {
      setCurrentStep(1)
      setEnfocarPendiente({ tipo: "imei" })
      toast.error(`Revisá el ${imeiLabel}: tiene que tener exactamente 15 dígitos`)
      return
    }
    if (estadoFisicoFaltante) {
      setEstadoFisicoIntentoEnviar(true)
      setCurrentStep(totalSteps)
      setEnfocarPendiente({ tipo: "estadoFisico" })
      toast.error(ESTADO_FISICO_REQUERIDO_MSG)
      return
    }
    const faltantes = checklistItemsRequeridosFaltantes()
    if (faltantes.length > 0) {
      setChecklistIntentoEnviar(true)
      setChecklistOpen(true)
      // "Crear orden" esta disponible desde el paso 1: el checklist vive en el
      // 3, asi que hay que llevar al operador hasta el item que falta.
      setCurrentStep(totalSteps)
      setEnfocarPendiente({ tipo: "checklist", itemId: faltantes[0].id })
      toast.error(
        faltantes.length === 1
          ? `Completá el ítem obligatorio del checklist: ${faltantes[0].label}`
          : `Completá los ${faltantes.length} ítems obligatorios del checklist`,
      )
      return
    }
    setLoading(true)
    try {
      // Build accessories labels
      const accesoriosLabels = accesoriosSeleccionados.map((id) => {
        const acc = accesoriosDisponibles.find((a) => a.id === id)
        return acc ? acc.label : id
      })

      // Prepare photos
      const fotosData = fotos.map((foto) => {
        const base64Match = foto.preview.match(/^data:(image\/[a-z]+);base64,(.+)$/)
        return {
          data: base64Match ? base64Match[2] : "",
          mime: base64Match ? base64Match[1] : "image/jpeg",
          descripcion: foto.descripcion || undefined,
          tipo: "INGRESO",
        }
      })

      // Build metadata from camposExtra values (non-empty only)
      const metadata: Record<string, any> = {}
      for (const [key, val] of Object.entries(camposExtraValues)) {
        if (val !== "" && val !== undefined && val !== null) {
          metadata[key] = val
        }
      }

      /** Respuestas restauradas que este submit no puede mandar. Se calcula
       *  antes del POST porque es lo que hay que AVISAR despues: el borrador ya
       *  no esta, o sea que estas respuestas no quedan guardadas en ningun lado. */
      const checklistSinResolver =
        !!checklistDelBorrador && Object.keys(checklistValores).length > 0

      // Guardar checklist si hay template y valores completados.
      //
      // `!checklistDelBorrador` es el mismo freno que el efecto de respuestas
      // huerfanas, que solo las limpia DESPUES de que el template del tipo de
      // equipo resuelve. Sin el, el submit entraba por la otra puerta: en una
      // terminal lenta el fetch del montaje sale antes que la lista de tipos y
      // deja en pantalla el template por defecto de la organizacion, asi que un
      // "Crear orden" apretado mientras el del tipo sigue en vuelo guardaba las
      // respuestas del borrador bajo un templateId que no es el suyo -- items
      // que no existen en ese template, invisibles en la ficha. Mientras el
      // latch siga puesto no hay contra que validarlas, asi que no se mandan:
      // guardarlas mal es peor que no guardarlas, pero las dos son una perdida
      // y el operador tiene que enterarse (el aviso, despues del POST).
      // La firma de recepcion y las observaciones viven en esta misma seccion:
      // sin items marcados igual hay que guardarlas, o el PDF de la orden sale
      // con la linea de firma en blanco.
      const hayChecklistQueGuardar =
        Object.keys(checklistValores).length > 0 || !!checklistFirma || !!checklistNotas.trim()
      const checklistBody =
        !checklistDelBorrador && checklistTemplate && hayChecklistQueGuardar
          ? {
              templateId: checklistTemplate.id,
              valores: checklistValores,
              notas: checklistNotas || undefined,
              firmaCliente: checklistFirma || undefined,
              firmaMime: checklistFirmaMime || undefined,
            }
          : undefined

      const ordenPayload = {
        ...data,
        accesorios: accesoriosLabels.length > 0 ? accesoriosLabels.join(", ") : undefined,
        presupuesto: data.presupuesto && data.presupuesto > 0 ? data.presupuesto : undefined,
        trabajoARealizar: data.trabajoARealizar?.trim() || undefined,
        fechaPrometida: data.fechaPrometida || undefined,
        fotos: fotosData.length > 0 ? fotosData : undefined,
        presupuestoAceptado: presupuestoAceptado,
        sena: presupuestoAceptado && senaNum > 0 ? senaNum : undefined,
        metodoPagoSena: presupuestoAceptado && senaNum > 0 ? metodoPagoSena : undefined,
        observaciones: data.observaciones || undefined,
        notasInternas: data.notasInternas || undefined,
        telefonoContacto: data.telefonoContacto || undefined,
        metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
        sectorId: selectedSectorId || undefined,
        tecnicoId: !isTecnicoRole && tecnicoElegido ? tecnicoElegido : undefined,
        recibidoPorId: selectedRecibidoPorId || undefined,
        fromTurnoId: fromTurnoId || undefined,
        // El estado guarda DanoInput: el numero de cada pin es solo de pantalla.
        danos: estadoFisico.danos.length > 0 ? estadoFisico.danos : undefined,
        recepcionSinDanos: estadoFisico.danos.length === 0 && estadoFisico.sinDanos,
        // El checklist y la firma viajan en el mismo pedido que crea la orden.
        // Antes iban en un segundo pedido que necesita el id de la orden: una
        // orden guardada sin conexión no lo tiene, y se perdían los dos.
        checklist: checklistBody,
        servicios:
          serviciosOrden.length > 0 ? serviciosAltaParaEnviar(serviciosOrden, equipoOrden, pctCliente) : undefined,
      }
      const estadoFisicoEnviado = estadoFisico.danos.length > 0 || estadoFisico.sinDanos

      const res = await offlineFetch("/api/ordenes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ordenPayload),
      }, { store: STORES.ORDERS, description: `Orden - ${data.dispositivo}` })

      if (res.status === 202) {
        // Queued offline
        clearDraft()
        await showInfo("Orden guardada sin conexión. Se va a sincronizar automáticamente cuando vuelva la conexión.")
        if (checklistSinResolver) {
          // Mismo aviso que con conexión (más abajo): el borrador ya no está.
          await showInfo(
            `El checklist de ingreso no se guardó: el checklist del tipo de ${te.equipo} todavía no había terminado de cargar. Completalo desde la ficha de la ${term("orden")} cuando se sincronice.`,
          )
        }
        onSuccess?.()
        onClose()
        return
      }

      if (!res.ok) {
        // Tope del plan: la orden no se creó y no hay nada que corregir en el
        // formulario. Se dice eso primero; contratar es una de las salidas.
        const handled = await planLimitError.handle(res)
        if (handled.shouldUpgrade) {
          const tope = handled.payload?.limit
          const motivo = `${
            tope ? `Tu plan llega hasta ${tope} órdenes por mes y ya las usaste.` : "Llegaste al tope de órdenes de tu plan."
          } Lo que cargaste sigue acá.`
          if (session?.user?.role === "ADMIN") {
            const verPlan = await confirm({
              title: "La orden no se creó",
              description: `${motivo} Podés pasar al plan Profesional, que no tiene tope, o crearla cuando empiece el mes.`,
              confirmText: "Ver el plan Profesional",
              cancelText: "Volver a la orden",
              variant: "warning",
            })
            if (verPlan) setShowUpgradeModal(true)
          } else {
            await alert({
              title: "La orden no se creó",
              description: `${motivo} Avisale al administrador del taller: puede pasar al plan Profesional, que no tiene tope.`,
              buttonText: "Volver a la orden",
              variant: "warning",
            })
          }
          return
        }
        const error = await res.json().catch(() => ({}))
        await showError(error.error || "Error al crear orden")
        return
      }

      const nuevaOrden = await res.json()
      // Sin obligatoriedad, la API crea la orden aunque el estado fisico no se
      // pueda registrar: avisarlo, porque no queda guardado en ningun lado.
      if (estadoFisicoEnviado && nuevaOrden.estadoFisicoGuardado === false) {
        toast.warning("La orden se creó, pero el estado físico no se pudo guardar")
      }
      // Lo que no se guardó, en un solo aviso que queda hasta cerrarlo.
      const paraRevisar: string[] = []
      if (nuevaOrden.senaNoRegistrada) {
        paraRevisar.push("La orden se creó, pero la seña no se pudo registrar. Cobrala desde la orden.")
      }
      const serviciosSinGuardar = new Set<number>(
        Array.isArray(nuevaOrden.serviciosNoGuardados) ? nuevaOrden.serviciosNoGuardados : [],
      )
      const nombresServicios = serviciosOrden.map((s) => resolverServicioAlta(s, equipoOrden, pctCliente).nombre)
      if (serviciosSinGuardar.size > 0) {
        const faltaron = nombresServicios.filter((_, i) => serviciosSinGuardar.has(i)).join(", ")
        paraRevisar.push(`La orden se creó, pero no se pudo cargar: ${faltaron}. Agregalo desde la solapa Servicios.`)
      }
      const fotosSinGuardar = avisoFotosNoGuardadas(nuevaOrden.fotosNoGuardadas)
      if (fotosSinGuardar) paraRevisar.push(fotosSinGuardar)
      // El borrador se da de baja siempre, incluso cuando el checklist se queda
      // afuera (ver mas abajo): la orden YA existe, asi que conservarlo dejaria
      // la apertura siguiente restaurando una carga que ya se convirtio en
      // orden -- una segunda orden del mismo equipo.
      clearDraft()

      // El servidor ya lo guardó junto con la orden salvo que diga lo contrario:
      // en ese caso (falló, o respondió una versión que no lo recibe) se manda
      // por la ruta del checklist, como antes.
      if (checklistBody && nuevaOrden.checklistGuardado !== true) {
        let guardado = false
        try {
          const checklistRes = await offlineFetch(`/api/ordenes/${nuevaOrden.id}/checklist`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(checklistBody),
          }, { store: STORES.ORDERS, description: `Checklist - ${data.dispositivo}` })
          guardado = checklistRes.ok
          if (!checklistRes.ok) {
            const checklistErr = await checklistRes.json().catch(() => ({}))
            console.error("[CHECKLIST SAVE] Error:", checklistRes.status, JSON.stringify(checklistErr))
          }
        } catch (checklistError) {
          console.error("[CHECKLIST SAVE] Exception:", checklistError)
        }
        if (!guardado) {
          paraRevisar.push(
            checklistFirma
              ? "El checklist de ingreso y la firma no se guardaron. Volvé a cargarlos desde la ficha."
              : "El checklist de ingreso no se guardó. Completalo desde la ficha.",
          )
        }
      }
      avisoParaLeer(...paraRevisar)

      if (checklistSinResolver) {
        // Se dice antes del modal de exito. Callarlo dejaba al operador con una
        // orden creada, un checklist que contesto y ningun rastro de que no se
        // guardo: lo iba a descubrir el que abriera la ficha, sin saber que
        // habia estado completo alguna vez.
        await showInfo(
          `Se creó la ${term("orden")}, pero el checklist de ingreso no se guardó: el checklist del tipo de ${te.equipo} todavía no había terminado de cargar. Completalo desde la ficha.`
        )
      }

      setOrdenCreada({
        id: nuevaOrden.id,
        numeroOrden: nuevaOrden.numeroOrden,
        codigoOrden: nuevaOrden.codigoOrden || undefined,
        dispositivo: data.dispositivo,
        problemaReportado: data.problemaReportado,
        // Sin presupuesto escrito, el servidor lo completa con la suma de los servicios.
        presupuesto: data.presupuesto && data.presupuesto > 0 ? data.presupuesto : (nuevaOrden.presupuesto ?? null),
        fechaPrometida: data.fechaPrometida || null,
        publicToken: nuevaOrden.publicToken || null,
        cliente: {
          nombre: selectedClienteObj?.nombre || "",
          telefono: selectedClienteObj?.telefono || "",
        },
        telefonoContacto: data.telefonoContacto || null,
        organizationName: nuevaOrden.organizationName || undefined,
        // Campos extra para comprobante térmico
        clienteId: data.clienteId,
        tipoDispositivo: data.tipoDispositivo,
        marca: data.marca || null,
        color: data.color || null,
        imei: data.imei || null,
        accesorios: accesoriosLabels.length > 0 ? accesoriosLabels.join(", ") : null,
        observaciones: data.observaciones || null,
        estado: nuevaOrden.estado || "RECIBIDO",
        costoFinal: nuevaOrden.costoFinal ?? null,
        fechaIngreso: nuevaOrden.fechaIngreso || null,
        organizationLogoUrl: nuevaOrden.organizationLogoUrl ?? null,
        organizationTelefono: nuevaOrden.organizationTelefono ?? null,
        organizationDireccion: nuevaOrden.organizationDireccion ?? null,
        organizationComprobanteTerminos: nuevaOrden.organizationComprobanteTerminos ?? null,
        // Solo si quedó guardado: el ticket no debe mostrar lo que la orden no tiene.
        estadoFisico:
          estadoFisicoEnviado && nuevaOrden.estadoFisicoGuardado !== false
            ? {
                diagrama: estadoFisico.danos[0]?.diagrama ?? "",
                sinDanos: estadoFisico.danos.length === 0 && estadoFisico.sinDanos,
                danos: estadoFisico.danos.map((d, i) => ({ ...d, numero: i + 1, momento: "recepcion" as const })),
              }
            : null,
        servicios: serviciosOrden
          .map((s, i) => ({ nombre: nombresServicios[i], cantidad: s.cantidad }))
          .filter((_, i) => !serviciosSinGuardar.has(i)),
      })
      setShowOrdenCreadaModal(true)
    } catch (error) {
      console.error("Error creating orden:", error)
      await showError("Error al crear orden")
    } finally {
      setLoading(false)
    }
  }

  // Check if the selected type has a campo extra with usarComoDispositivo
  const campoDispositivo = camposExtra.find((c) => c.usarComoDispositivo)

  /** IMEI configurado como IMEI (15 digitos): vacio es valido, el campo es
   *  opcional. Deja el error en el campo; quien llama decide el foco. */
  const validarImei = (valor: string | undefined): boolean => {
    if (!imeiEsImei || isValidImei(valor)) {
      clearErrors("imei")
      return true
    }
    setError("imei", { message: "El IMEI debe tener exactamente 15 dígitos" })
    return false
  }

  /** Items `requerido` del checklist sin responder, en el mismo orden en que
   *  se dibujan (por categoria y despues por `orden`), para enfocar el primero. */
  const checklistItemsRequeridosFaltantes = (): Array<{ id: string; label: string }> => {
    const items = (checklistTemplate?.items ?? []) as Array<{
      id: string; label: string; tipo: string; categoria?: string; orden: number; requerido?: boolean
    }>
    const categorias: string[] = []
    for (const item of items) {
      const cat = item.categoria || "GENERAL"
      if (!categorias.includes(cat)) categorias.push(cat)
    }
    return categorias.flatMap((cat) =>
      items
        .filter((item) => (item.categoria || "GENERAL") === cat)
        .sort((a, b) => a.orden - b.orden)
        .filter((item) => item.requerido && !checklistSinObligatorios && checklistItemFaltante(item.tipo, checklistValores[item.id])),
    )
  }

  const validateStep = async (step: number): Promise<boolean> => {
    if (step === 1) {
      const result = await trigger(["clienteId", "dispositivo", "tipoDispositivo", "problemaReportado"])
      const imeiOk = validarImei(getValues("imei"))
      if (result && !imeiOk) setEnfocarPendiente({ tipo: "imei" })
      return result && imeiOk
    }
    if (step === 2) return trigger(["presupuesto"])
    return true
  }

  /** Campos que viven en el paso 2; el resto del schema esta en el paso 1. */
  const CAMPOS_PASO_2: ReadonlyArray<keyof OrdenFormData> = [
    "presupuesto", "trabajoARealizar", "fechaPrometida", "observaciones", "notasInternas",
  ]

  /** Sin esto, un error de validacion en un campo que no esta en pantalla
   *  dejaba el boton "Crear Orden" sin ninguna reaccion. */
  const onInvalid = async (formErrors: FieldErrors<OrdenFormData>) => {
    const campos = Object.keys(formErrors) as Array<keyof OrdenFormData>
    if (campos.length === 0) return
    const primero = campos[0]
    setCurrentStep(CAMPOS_PASO_2.includes(primero) ? 2 : 1)
    const mensaje = formErrors[primero]?.message
    await showError(typeof mensaje === "string" && mensaje ? mensaje : "Revisá los datos de la orden")
  }

  /** App-like step change: the new step starts at the top of the screen. */
  const subirAlInicio = () => {
    const scroller = formRef.current?.closest(".overflow-y-auto")
    if (scroller) scroller.scrollTo({ top: 0 })
  }

  const handleNextStep = async () => {
    const isValid = await validateStep(currentStep)
    if (isValid) {
      setCurrentStep((prev) => Math.min(prev + 1, totalSteps))
      subirAlInicio()
    }
  }

  useEffect(() => {
    if (!enfocarPendiente) return
    if (enfocarPendiente.tipo === "imei") {
      if (currentStep !== 1) return
      // Por id y no con setFocus: al volver del paso 3 el input se monta de
      // nuevo y la ref que guarda react-hook-form sigue apuntando al anterior.
      document.getElementById("imei")?.focus()
    } else if (enfocarPendiente.tipo === "estadoFisico") {
      if (currentStep !== totalSteps) return
      const el = document.getElementById(ESTADO_FISICO_FOCO_ID)
      el?.scrollIntoView?.({ behavior: "smooth", block: "center" })
      el?.focus()
    } else {
      if (currentStep !== totalSteps || !checklistOpen) return
      const el = document.getElementById(`checklist-item-${enfocarPendiente.itemId}`)
      el?.scrollIntoView?.({ behavior: "smooth", block: "center" })
      el?.querySelector<HTMLElement>("button, input")?.focus()
    }
    setEnfocarPendiente(null)
  }, [enfocarPendiente, currentStep, totalSteps, checklistOpen])

  const handlePrevStep = () => {
    setCurrentStep((prev) => Math.max(prev - 1, 1))
    subirAlInicio()
  }

  // Direction of the last step change, for the slide-in on phones. Tracked as
  // state adjusted during render (React's "previous value" pattern).
  const [pasoPrevio, setPasoPrevio] = useState(currentStep)
  const [direccionPaso, setDireccionPaso] = useState<"adelante" | "atras">("adelante")
  if (pasoPrevio !== currentStep) {
    setDireccionPaso(currentStep > pasoPrevio ? "adelante" : "atras")
    setPasoPrevio(currentStep)
  }
  const animacionPaso = cn(
    "space-y-3 sm:space-y-4",
    "max-sm:motion-safe:animate-in max-sm:motion-safe:fade-in max-sm:motion-safe:duration-200",
    direccionPaso === "adelante" ? "max-sm:motion-safe:slide-in-from-right-8" : "max-sm:motion-safe:slide-in-from-left-8"
  )

  /** Cerrar por decisión de la persona. El borrador guarda lo escrito, pero no las fotos ni
   *  la firma: si hay, se pregunta. */
  const pedirCierre = async () => {
    if (fotos.length > 0 || checklistFirma) {
      const cerrar = await confirm({
        title: "¿Cerrar sin crear la orden?",
        description: "Lo que escribiste queda guardado como borrador, pero las fotos y la firma se pierden.",
        confirmText: "Sí, cerrar",
        cancelText: "Seguir cargando",
        variant: "warning",
      })
      if (!cerrar) return
    }
    onClose()
  }

  // Android hardware back (native app) while the form is open: step back, or
  // close on step 1 — never leave the page behind the form. The draft keeps
  // what was typed. See CapacitorBackButtonHandler ("app:back").
  useEffect(() => {
    if (!inSheet) return
    const onBack = (e: Event) => {
      e.preventDefault()
      if (currentStep > 1) handlePrevStep()
      else void pedirCierre()
    }
    window.addEventListener("app:back", onBack)
    return () => window.removeEventListener("app:back", onBack)
  })

  /** Los pasos 2 y 3 son opcionales, pero se puede saltar a cualquiera desde
   *  el indicador: hacia atras sin condiciones, hacia adelante validando cada
   *  paso que se saltea (el mismo filtro que "Siguiente"). */
  const irAPaso = async (destino: number) => {
    if (destino === currentStep) return
    if (destino < currentStep) {
      setCurrentStep(destino)
      subirAlInicio()
      return
    }
    for (let paso = currentStep; paso < destino; paso++) {
      if (!(await validateStep(paso))) {
        setCurrentStep(paso)
        return
      }
    }
    setCurrentStep(destino)
    subirAlInicio()
  }

  /** Items obligatorios del checklist que todavia faltan. Se avisa antes de
   *  llegar al paso 3: "Crear orden" esta desde el paso 1 y, si faltan, lleva
   *  al operador hasta el checklist en vez de crear. */
  const checklistRequeridosPendientes = checklistItemsRequeridosFaltantes().length

  const pasos = [
    { step: 1, label: `Cliente y ${term("equipo")}` },
    { step: 2, label: "Detalles (opcional)" },
    { step: 3, label: "Fotos y checklist (opcional)" },
  ]

  const alta = (
    <Card
      className={cn(
        // Phones: a full-screen app screen, not a card floating in the page
        inSheet && "max-sm:flex max-sm:min-h-full max-sm:flex-col max-sm:rounded-none max-sm:border-0 max-sm:shadow-none"
      )}
    >
      {/* En el overlay el encabezado queda fijo: el formulario es largo y
          "Cerrar" no tiene que quedar arriba de todo el scroll. */}
      <CardHeader
        className={cn(
          "px-4 sm:px-6",
          inSheet && "sticky top-0 z-20 rounded-t-lg border-b bg-card/95 py-2.5 backdrop-blur-sm sm:py-3",
          // Phones: app bar below the status bar, square corners
          inSheet && "max-sm:rounded-none max-sm:pt-[calc(0.5rem+env(safe-area-inset-top,0px))] max-sm:pb-0 max-sm:pl-1"
        )}
      >
        <div className="flex items-center justify-between gap-1">
          {/* Phones: back arrow like any app screen — previous step, or close */}
          <IconButton
            label={currentStep > 1 ? "Paso anterior" : "Volver"}
            variant="ghost"
            className="shrink-0 sm:hidden"
            onClick={() => (currentStep > 1 ? handlePrevStep() : void pedirCierre())}
            tooltip={false}
          >
            <ArrowLeft className="h-5 w-5" />
          </IconButton>
          <div className="min-w-0 flex-1">
            <CardTitle className="text-lg sm:text-xl">Nueva {term("orden")}</CardTitle>
            {/* Phones: the step name rides in the fixed header instead of
                costing its own row inside the form */}
            {(() => {
              const current = pasos.find((s) => s.step === currentStep)
              return (
                <p className="truncate text-xs text-muted-foreground sm:hidden">
                  Paso {currentStep}/{totalSteps}{current ? ` · ${current.label}` : ""}
                </p>
              )
            })()}
          </div>
          <IconButton label="Cerrar" variant="ghost" onClick={() => void pedirCierre()} className="max-sm:hidden">
            <X className="h-4 w-4" />
          </IconButton>
        </div>
        {/* Phones: thin segmented progress under the app bar (tap = jump) */}
        <div className="-ml-1 flex gap-1.5 pb-1 pt-1 sm:hidden" aria-label="Progreso del alta">
          {pasos.map(({ step, label }) => (
            <button
              key={step}
              type="button"
              onClick={() => void irAPaso(step)}
              aria-label={`Ir a ${label}`}
              className="flex h-6 flex-1 items-center"
            >
              <span
                className={cn(
                  "h-1 w-full rounded-full transition-colors duration-300",
                  step <= currentStep ? "bg-primary" : "bg-muted"
                )}
              />
            </button>
          ))}
        </div>
      </CardHeader>
      <CardContent
        className={cn(
          "px-4 pb-4 sm:px-6 sm:pb-6",
          inSheet && "pt-3 sm:pt-4 max-sm:flex max-sm:flex-1 max-sm:flex-col"
        )}
      >
        {fromTurnoId && (
          <div className="mb-4 p-3 rounded-lg border border-primary/30 bg-primary/5">
            <p className="text-sm font-medium">Origen: turno agendado</p>
            <p className="text-xs text-muted-foreground">
              Los datos se cargaron desde el turno. Revisalos antes de crear la orden.
            </p>
            {turnoPrefill?.requiereCrearCliente && turnoPrefill.clienteSnapshot && (
              <div className="mt-2 p-2 rounded bg-warning/10 border border-warning/30">
                <p className="text-xs text-warning-text font-medium">
                  Este turno usa un cliente sin registrar.
                </p>
                <p className="text-xs text-warning-text mt-1">
                  Datos: <strong>{turnoPrefill.clienteSnapshot.nombre}</strong>
                  {turnoPrefill.clienteSnapshot.telefono ? ` · ${turnoPrefill.clienteSnapshot.telefono}` : ""}
                  {turnoPrefill.clienteSnapshot.email ? ` · ${turnoPrefill.clienteSnapshot.email}` : ""}
                </p>
                <p className="text-xs text-warning-text mt-1">
                  Creá primero el cliente con estos datos usando el botón <strong>+</strong> al lado del buscador de cliente.
                </p>
              </div>
            )}
          </div>
        )}
        <form ref={formRef} onSubmit={(e) => {
          e.preventDefault()
          if (currentStep < totalSteps) {
            handleNextStep()
          }
        }} className={cn(
          "space-y-3 sm:space-y-4",
          // Phones: taller touch fields (48px) and the action bar pinned to
          // the bottom even when a step is short.
          inSheet && "max-sm:flex max-sm:flex-1 max-sm:flex-col max-sm:[&_input:not([type=checkbox]):not([type=file]):not([type=radio])]:h-12 max-sm:[&_button[role=combobox]]:h-12"
        )}>
          {draftNoticeVisible && (
            <DraftRestoredNotice onDiscard={discardDraft} />
          )}

          {/* Step indicator (phones: "Paso n/3 · …" lives in the header) */}
          <nav aria-label="Pasos del alta" className={cn("flex items-center gap-1.5 sm:gap-2", inSheet && "max-sm:hidden")}>
            {pasos.map(({ step, label }) => {
              const actual = step === currentStep
              const hecho = step < currentStep
              // Lo obligatorio que vive en el paso 3 se marca en el propio paso,
              // asi se ve desde el paso 1 adonde hay que ir.
              const pendiente =
                step === totalSteps &&
                !actual &&
                (checklistRequeridosPendientes > 0 || (estadoFisicoIntentoEnviar && estadoFisicoFaltante))
              return (
                <button
                  key={step}
                  type="button"
                  onClick={() => void irAPaso(step)}
                  aria-current={actual ? "step" : undefined}
                  aria-label={`Paso ${step}: ${label}`}
                  className={cn(
                    "relative flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg border px-2.5 py-2 text-sm font-medium transition-colors sm:justify-start",
                    actual
                      ? "border-primary bg-primary/5 text-foreground"
                      : "border-transparent hover:bg-muted",
                    !actual && (hecho ? "text-foreground" : "text-muted-foreground")
                  )}
                >
                  <span
                    className={cn(
                      "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold",
                      actual
                        ? "bg-primary text-primary-foreground"
                        : hecho
                        ? "bg-success/15 text-success-text"
                        : "bg-muted text-muted-foreground"
                    )}
                  >
                    {hecho ? <Check className="h-3.5 w-3.5" aria-hidden /> : step}
                  </span>
                  <span className="hidden truncate sm:inline">{label}</span>
                  {pendiente && (
                    <span
                      aria-hidden
                      className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-warning"
                    />
                  )}
                </button>
              )
            })}
          </nav>

          {/* En los pasos 2 y 3 se pierde de vista para quien es la orden:
              una linea de contexto. getValues y no watch: estos campos solo
              cambian en el paso 1, que no esta montado mientras esto se ve. */}
          {currentStep > 1 && (() => {
            const equipoResumen = [getValues("marca"), getValues("dispositivo")]
              .map((v) => (v || "").trim())
              .filter(Boolean)
              .join(" ")
            const partes = [selectedClienteObj?.nombre, equipoResumen].filter(Boolean)
            const problema = (getValues("problemaReportado") || "").trim()
            if (partes.length === 0 && !problema) return null
            return (
              <div className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
                {partes.length > 0 && <p className="truncate font-medium">{partes.join(" · ")}</p>}
                {problema && <p className="truncate text-xs text-muted-foreground">{problema}</p>}
              </div>
            )
          })()}

          {currentStep === 1 && (<div key="paso-1" className={animacionPaso}>
          <VehiculoSelector clienteId={watch("clienteId") || null} onSelect={handleVehiculo} />
          <div>
            <ClienteSelector
              value={watch("clienteId") || null}
              onChange={(id, cliente) => {
                setValue("clienteId", id || "", { shouldValidate: !!id })
                // Proyectado en el acto: la ficha entera del cliente nunca
                // entra al estado que el borrador persiste (ver getValue).
                setSelectedClienteObj(toClienteResumen(cliente))
                if (id) clearErrors("clienteId")
              }}
            />
            {errors.clienteId && (
              <p className="text-sm text-destructive-text mt-1">
                {errors.clienteId.message}
              </p>
            )}
          </div>

          {/* Sector selector for empresa clients */}
          {esClienteEmpresa && (
            <div>
              <Label>Sector / área</Label>
              {sectoresCliente.length > 0 ? (
                <Select
                  value={selectedSectorId}
                  onValueChange={setSelectedSectorId}
                >
                  <SelectTrigger aria-label="Sector / área">
                    <SelectValue placeholder="Seleccionar sector..." />
                  </SelectTrigger>
                  <SelectContent>
                    {sectoresCliente.map((s) => (
                      <SelectItem key={s.id} value={s.id}>{s.nombre}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : noCargo.sectores ? (
                <AvisoNoCargo que="los sectores" onReintentar={() => reintentar("sectores")} />
              ) : (
                <p className="text-sm text-muted-foreground py-1">No hay sectores creados</p>
              )}
              <div className="flex gap-2 mt-2">
                <Input
                  aria-label="Nuevo sector"
                  value={nuevoSectorNombre}
                  onChange={(e) => setNuevoSectorNombre(e.target.value)}
                  placeholder="Nuevo sector (ej: Contaduría, Tránsito)"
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
              {clienteSeleccionadoObj.razonSocial && (
                <p className="text-xs text-muted-foreground mt-1">
                  Empresa: {clienteSeleccionadoObj.razonSocial}
                  {clienteSeleccionadoObj.cuit && ` - ${getTaxIdLabel(pais)}: ${clienteSeleccionadoObj.cuit}`}
                </p>
              )}
            </div>
          )}

          <FieldSectionLabel className="border-t pt-4">{term("equipo")}</FieldSectionLabel>

          {/* Tipo de dispositivo con selector visual */}
          <TipoDispositivoPicker
            tipos={tiposDispositivo}
            value={tipoDispositivo}
            onChange={handleTipoChange}
            loading={tiposLoading}
            error={errors.tipoDispositivo?.message}
          />
          {errorTipos && tiposDispositivo.length === 0 && (
            <AvisoNoCargo que={`los tipos de ${te.equipo}`} onReintentar={() => void recargarTipos()} />
          )}

          {/* Marca y Dispositivo */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            {/* Marca with quick select */}
            {showMarca && (
              <div>
                <Label htmlFor="marca">Marca</Label>
                <div className="space-y-2">
                  <Input
                    id="marca"
                    {...register("marca")}
                    placeholder={ejemplosEquipo(tipoDispositivo, rubro).marca}
                  />
                  {marcasDisponibles.length > 0 && (
                    <div className="flex gap-1 overflow-x-auto [scrollbar-width:none]">
                      {marcasDisponibles.slice(0, 5).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setValue("marca", m)}
                          aria-pressed={watch("marca") === m}
                          className={`shrink-0 whitespace-nowrap px-3 py-1.5 text-xs rounded-full border transition-colors ${
                            watch("marca") === m
                              ? "bg-primary text-primary-foreground border-primary"
                              : "hover:bg-muted"
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            <div>
              <Label htmlFor="dispositivo">
                {campoDispositivo ? campoDispositivo.label + " *" : "Modelo o descripción *"}
              </Label>
              {campoDispositivo ? (
                <Select
                  value={watch("dispositivo") || ""}
                  onValueChange={(value) => handleCampoExtraChange(campoDispositivo, value)}
                >
                  <SelectTrigger id="dispositivo">
                    <SelectValue placeholder="Seleccionar..." />
                  </SelectTrigger>
                  <SelectContent>
                    {(campoDispositivo.opciones || []).map((op) => (
                      <SelectItem key={op} value={op}>{op}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  id="dispositivo"
                  {...register("dispositivo", {
                    onChange: (e) => {
                      if (e.target.value.trim()) clearErrors("dispositivo")
                    },
                  })}
                  placeholder={ejemplosEquipo(tipoDispositivo, rubro).modelo}
                />
              )}
              {errors.dispositivo && (
                <p className="text-sm text-destructive-text mt-1">
                  {errors.dispositivo.message}
                </p>
              )}
            </div>
          </div>

          {/* Dynamic extra fields from config */}
          <CamposExtraFields
            campos={camposExtra}
            values={camposExtraValues}
            config={config}
            onChange={handleCampoExtraChange}
          />

          {/* Color and IMEI/Serial - driven by config visibility */}
          {(showColor || showImei) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              {showColor && (
                <div>
                  <Label htmlFor="color">Color</Label>
                  <Input
                    id="color"
                    {...register("color")}
                    placeholder="Ej: Negro, Azul"
                  />
                </div>
              )}
              {showImei && (
                <div>
                  <Label htmlFor="imei">{imeiLabel}</Label>
                  <Input
                    id="imei"
                    {...register("imei", {
                      onChange: imeiEsImei
                        ? (e) => {
                            e.target.value = sanitizeImei(e.target.value)
                          }
                        : undefined,
                    })}
                    placeholder={imeiPlaceholder}
                    maxLength={imeiEsImei ? 15 : imeiMaxLength}
                    inputMode={imeiEsImei ? "numeric" : undefined}
                  />
                  {errors.imei && (
                    <p className="text-sm text-destructive-text mt-1">
                      {errors.imei.message}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <FieldSectionLabel className="border-t pt-4">Falla</FieldSectionLabel>

          {/* Problema reportado con seleccion rapida */}
          <div>
            <Label htmlFor="problemaReportado">Problema reportado *</Label>
            {problemasComunes.length > 0 && (
              <div className="mb-2">
                <p className="text-xs text-muted-foreground mb-1">Problemas comunes (tocá para agregar):</p>
                <div className="flex flex-wrap gap-1">
                  {problemasComunes.map((problema) => (
                    <button
                      key={problema}
                      type="button"
                      onClick={() => {
                        const currentValue = watch("problemaReportado") || ""
                        const newValue = currentValue
                          ? `${currentValue}${currentValue.endsWith(".") || currentValue.endsWith("\n") ? " " : ". "}${problema}`
                          : problema
                        setValue("problemaReportado", newValue, { shouldValidate: true })
                        if (newValue.trim()) clearErrors("problemaReportado")
                      }}
                      className="px-3 py-1.5 text-xs rounded-full border bg-background hover:bg-primary hover:text-primary-foreground transition-colors"
                    >
                      {problema}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <Textarea
              id="problemaReportado"
              {...register("problemaReportado", {
                onChange: (e) => {
                  if (e.target.value.trim()) clearErrors("problemaReportado")
                },
              })}
              placeholder={`Describí el problema ${te.del}...`}
              rows={3}
            />
            {errors.problemaReportado && (
              <p className="text-sm text-destructive-text mt-1">
                {errors.problemaReportado.message}
              </p>
            )}
          </div>

          <FieldSectionLabel className="border-t pt-4">Contacto y acceso</FieldSectionLabel>

          {/* Contacto y acceso al equipo: se piden con el cliente delante, asi
              que viven en el paso 1 y no detras del presupuesto. */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 items-start">
            <div>
              <Label htmlFor="telefonoContacto">Teléfono de contacto</Label>
              <Input
                id="telefonoContacto"
                {...register("telefonoContacto")}
                placeholder={selectedClienteObj?.telefono || "Número alternativo"}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
              />
              <p className="text-xs text-muted-foreground mt-1">
                {tipoDispositivo === "CELULAR"
                  ? "El cliente deja su celular: ingresá un número alternativo para contactarlo"
                  : "Número alternativo para avisos y seguimiento (opcional)"
                }
              </p>
            </div>

            {showPassword && (
              <div>
                <Label htmlFor={passwordType === "text" ? "codigoAccesoDispositivo" : undefined}>
                  PIN o patrón de desbloqueo
                </Label>
                <div className="flex gap-1 mt-2 mb-3" role="group" aria-label="Tipo de bloqueo">
                  <Button
                    type="button"
                    variant={passwordType === "text" ? "default" : "outline"}
                    size="sm"
                    aria-pressed={passwordType === "text"}
                    onClick={() => {
                      setPasswordType("text")
                      setValue("codigoAccesoDispositivo", "")
                    }}
                    className="flex-1"
                  >
                    <Lock className="h-4 w-4 mr-2" />
                    PIN / contraseña
                  </Button>
                  <Button
                    type="button"
                    variant={passwordType === "pattern" ? "default" : "outline"}
                    size="sm"
                    aria-pressed={passwordType === "pattern"}
                    onClick={() => {
                      setPasswordType("pattern")
                      setValue("codigoAccesoDispositivo", "")
                    }}
                    className="flex-1"
                  >
                    <Grid3X3 className="h-4 w-4 mr-2" />
                    Patrón
                  </Button>
                </div>
                {passwordType === "text" ? (
                  <Input
                    id="codigoAccesoDispositivo"
                    {...register("codigoAccesoDispositivo")}
                    placeholder="PIN o contraseña para las pruebas"
                    autoComplete="off"
                  />
                ) : (
                  <PatternLock
                    value={watch("codigoAccesoDispositivo")}
                    onChange={(pattern) => setValue("codigoAccesoDispositivo", pattern)}
                  />
                )}
                <p className="text-xs text-muted-foreground mt-2">
                  Solo si hace falta para probar {te.el}.
                </p>
              </div>
            )}
          </div>
          </div>)}

          {currentStep === 2 && (<div key="paso-2" className={animacionPaso}>
          <div>
            <Label htmlFor="trabajoARealizar">Trabajos a realizar (opcional)</Label>
            <TrabajosARealizarInput
              id="trabajoARealizar"
              value={getValues("trabajoARealizar")}
              commitOnChange
              onCommit={(value) =>
                setValue("trabajoARealizar", value ?? "", { shouldDirty: true, shouldValidate: true })
              }
            />
            <p className="text-xs text-muted-foreground mt-1">
              Salen en la hoja de recepción junto al presupuesto.
            </p>
            {errors.trabajoARealizar && (
              <p className="text-sm text-destructive-text mt-1">{errors.trabajoARealizar.message}</p>
            )}
          </div>
          {isAdmin && (
            <ServiciosAlta
              servicios={servicios}
              onChange={setServicios}
              equipo={equipoOrden}
              descuentoPct={pctCliente}
              cotizacion={cotizacionServicios}
              total={totalServicios}
            />
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            <div>
              <Label htmlFor="presupuesto">Presupuesto (opcional)</Label>
              <Input
                id="presupuesto"
                type="text"
                inputMode="decimal"
                step="0.01"
                min="0"
                {...register("presupuesto", {
                  setValueAs: (value) => value === "" || value === null || value === undefined ? undefined : parseMoneyInput(value)
                })}
                placeholder="0.00"
              />
              {errors.presupuesto && (
                <p className="text-sm text-destructive-text mt-1">
                  {errors.presupuesto.message}
                </p>
              )}
              {totalServicios !== null && totalServicios > 0 ? (
                // Los servicios ya traen el descuento del cliente: ofrecerlo acá sería aplicarlo dos veces.
                <AvisoSumaServicios
                  presupuesto={watch("presupuesto")}
                  suma={totalServicios}
                  onUsar={() => setValue("presupuesto", totalServicios, { shouldDirty: true, shouldValidate: true })}
                />
              ) : (
                <SugerenciaMayorista
                  pct={pctCliente}
                  monto={watch("presupuesto")}
                  aplicado={presupuestoConDescuento}
                  onUsar={(nuevo) => {
                    setValue("presupuesto", nuevo.monto, { shouldDirty: true, shouldValidate: true })
                    setPresupuestoConDescuento(nuevo)
                  }}
                />
              )}
            </div>
            <DatePicker
              id="fechaPrometida"
              label="Fecha prometida (opcional)"
              value={watch("fechaPrometida")}
              onChange={(value) => setValue("fechaPrometida", value || "")}
              min={todayInTimeZone(timezone)}
            />
          </div>

          {!isTecnicoRole && noCargo.tecnicos && tecnicosDisponibles.length === 0 && (
            <AvisoNoCargo que="los técnicos" onReintentar={() => reintentar("tecnicos")}>
              Podés crear la orden igual y asignarla después.
            </AvisoNoCargo>
          )}
          {noCargo.operadores && operadoresDisponibles.length === 0 && (
            <AvisoNoCargo que="quién puede recibir el equipo" onReintentar={() => reintentar("operadores")} />
          )}

          {((!isTecnicoRole && tecnicosDisponibles.length > 0) || operadoresDisponibles.length > 0) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 items-start">
          {!isTecnicoRole && tecnicosDisponibles.length > 0 && (
            <div>
              <Label htmlFor="tecnicoId">{term("tecnico")} asignado (opcional)</Label>
              <Select
                value={tecnicoElegido || "NONE"}
                onValueChange={(v) => setSelectedTecnicoId(v === "NONE" ? "" : v)}
              >
                <SelectTrigger id="tecnicoId">
                  <SelectValue placeholder="Sin asignar" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="NONE">Sin asignar</SelectItem>
                  {tecnicosDisponibles.map((t) => (
                    <SelectItem key={t.id} value={t.id}>{t.nombre}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {operadoresDisponibles.length > 0 && (
            <div>
              <Label htmlFor="recibidoPorId">Recibido por</Label>
              <Select
                value={selectedRecibidoPorId || "NONE"}
                onValueChange={(v) => setSelectedRecibidoPorId(v === "NONE" ? "" : v)}
              >
                <SelectTrigger id="recibidoPorId">
                  <SelectValue placeholder="Sin asignar" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="NONE">Sin asignar</SelectItem>
                  {operadoresDisponibles.map((o) => (
                    <SelectItem key={o.id} value={o.id}>{o.nombre}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground mt-1">
                Si no seleccionás a nadie, queda registrado el administrador que carga la orden.
              </p>
            </div>
          )}
          </div>
          )}

          {/* Presupuesto aceptado al momento */}
          {watch("presupuesto") && watch("presupuesto")! > 0 && (
            <div className="rounded-lg border border-success/30 bg-success/10 p-4">
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={presupuestoAceptado}
                  onChange={(e) => {
                    setPresupuestoAceptado(e.target.checked)
                    if (!e.target.checked) setSena("")
                  }}
                  className="h-5 w-5 shrink-0 accent-primary"
                />
                <div>
                  <span className="font-medium text-success-text">
                    Presupuesto aceptado al momento
                  </span>
                  <p className="text-xs text-muted-foreground">
                    El cliente acepta el precio y deja {te.el} para reparación
                  </p>
                </div>
              </label>

              {presupuestoAceptado && (
                <div className="mt-4 sm:pl-8">
                  <Label htmlFor="sena">Seña / adelanto (opcional)</Label>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-muted-foreground">$</span>
                    <Input
                      id="sena"
                      type="text"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      max={watch("presupuesto") || undefined}
                      value={sena}
                      onChange={(e) => setSena(e.target.value)}
                      placeholder="0.00"
                      className="w-28 sm:w-40"
                    />
                  </div>
                  {senaNum > 0 && (
                    <div className="mt-2">
                      <Label className="text-xs text-muted-foreground">Método de pago de la seña</Label>
                      <div className="flex flex-wrap gap-1.5 mt-1">
                        {[
                          { value: "EFECTIVO", label: "Efectivo" },
                          { value: "TRANSFERENCIA", label: "Transfer." },
                          { value: "MERCADOPAGO", label: "MP" },
                          { value: "OTRO", label: "Otro" },
                        ].map(({ value, label }) => (
                          <button
                            key={value}
                            type="button"
                            onClick={() => setMetodoPagoSena(value)}
                            aria-pressed={metodoPagoSena === value}
                            className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                              metodoPagoSena === value
                                ? "border-primary bg-primary/10 text-primary"
                                : "border-border text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Accesorios recibidos - dynamic from config */}
          <AccesoriosPicker
            disponibles={accesoriosDisponibles}
            seleccionados={accesoriosSeleccionados}
            onToggle={toggleAccesorio}
            otro={otroAccesorio}
            onOtroChange={setOtroAccesorio}
            onOtroAdd={addOtroAccesorio}
          />

          {/* Observaciones */}
          <div>
            <Label htmlFor="observaciones">Observaciones</Label>
            <Textarea
              id="observaciones"
              {...register("observaciones")}
              placeholder="Observaciones adicionales..."
              rows={2}
            />
            <p className="text-xs text-muted-foreground mt-1">
              Visible para el cliente en el comprobante y portal de seguimiento.
            </p>
          </div>

          {/* Notas internas */}
          <div>
            <Label htmlFor="notasInternas">Notas internas</Label>
            <Textarea
              id="notasInternas"
              {...register("notasInternas")}
              placeholder="Solo uso interno (no se muestran al cliente)..."
              rows={2}
            />
            <p className="text-xs text-muted-foreground mt-1">
              Uso interno. No aparece en comprobantes, PDFs ni portal del cliente.
            </p>
          </div>
          </div>)}

          {currentStep === 3 && (<div key="paso-3" className={animacionPaso}>
          {/* Estado fisico del equipo al recibirlo */}
          <EstadoFisicoRecepcion
            codigoTipo={tipoDispositivo || null}
            valor={estadoFisico}
            onChange={setEstadoFisico}
            obligatorio={danosRecepcionObligatorio}
            error={estadoFisicoIntentoEnviar && estadoFisicoFaltante ? ESTADO_FISICO_REQUERIDO_MSG : undefined}
          />

          {/* Fotos de ingreso */}
          <FotosIngreso
            label={`Fotos ${te.del} (Ingreso)`}
            fotos={fotos}
            comprimiendo={comprimiendo}
            onFiles={handleFiles}
            onRemove={removeFoto}
            onDescripcionChange={updateFotoDescripcion}
          />

          {/* Checklist de Recepción inline */}
          {checklistTemplate && checklistTemplate.items && checklistTemplate.items.length > 0 && (
            <div className="border rounded-lg overflow-hidden">
              <button
                type="button"
                onClick={() => setChecklistOpen(!checklistOpen)}
                aria-expanded={checklistOpen}
                className="w-full flex items-center justify-between gap-2 p-4 bg-muted/50 hover:bg-muted transition-colors"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-left font-medium">
                  <ClipboardCheck className="h-4 w-4 shrink-0" />
                  Checklist de recepción
                  <span className="text-xs text-muted-foreground font-normal">
                    ({checklistTemplate.nombre})
                  </span>
                </div>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {checklistTemplate.items.filter((it: any) => !checklistItemFaltante(it.tipo, checklistValores[it.id])).length}
                    /{checklistTemplate.items.length}
                  </span>
                  {checklistOpen ? (
                    <ChevronUp className="h-4 w-4 text-muted-foreground" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-muted-foreground" />
                  )}
                </span>
              </button>
              {checklistOpen && (
                <div className="p-4 space-y-4">
                  {checklistSinObligatorios && (
                    <p className="text-sm text-muted-foreground">
                      PC de escritorio: el checklist es opcional, completá solo lo que aplique.
                    </p>
                  )}
                  {(() => {
                    const itemsByCategory = checklistTemplate.items.reduce((acc: Record<string, any[]>, item: any) => {
                      const cat = item.categoria || "GENERAL"
                      if (!acc[cat]) acc[cat] = []
                      acc[cat].push(item)
                      return acc
                    }, {})
                    const categoriaLabels: Record<string, string> = {
                      CONDICION_FISICA: "Condición física",
                      ACCESORIOS: "Accesorios entregados",
                      FUNCIONAL: "Estado funcional",
                      OTRO: "Otros",
                      GENERAL: "General",
                    }
                    return Object.entries(itemsByCategory).map(([categoria, items]) => (
                      <div key={categoria}>
                        <h4 className="text-sm font-medium text-muted-foreground border-b pb-1 mb-2">
                          {categoriaLabels[categoria] || categoria}
                        </h4>
                        <div className="space-y-1">
                          {(items as any[]).sort((a, b) => a.orden - b.orden).map((item) => {
                            const value = checklistValores[item.id]
                            const faltante =
                              checklistIntentoEnviar && item.requerido && !checklistSinObligatorios && checklistItemFaltante(item.tipo, value)
                            const avisoFaltante = faltante ? (
                              <p className="text-sm text-destructive-text mt-1">{CHECKLIST_ITEM_REQUERIDO_MSG}</p>
                            ) : null
                            if (item.tipo === "BOOLEAN") {
                              return (
                                <div key={item.id} id={`checklist-item-${item.id}`} className="py-1.5">
                                  <div className="flex items-center justify-between gap-3">
                                    <span className="text-sm">
                                      {item.label}
                                      {item.requerido && !checklistSinObligatorios && <span className="text-destructive-text ml-1">*</span>}
                                    </span>
                                    <div className="flex shrink-0 gap-1.5">
                                      <button
                                        type="button"
                                        aria-pressed={value === true}
                                        className={`min-w-12 px-3 py-2 text-sm rounded-md border transition-colors ${
                                          value === true
                                            ? "bg-primary text-primary-foreground border-primary"
                                            : "hover:bg-muted"
                                        }`}
                                        onClick={() => setChecklistValores(prev => ({ ...prev, [item.id]: true }))}
                                      >
                                        Sí
                                      </button>
                                      <button
                                        type="button"
                                        aria-pressed={value === false}
                                        className={`min-w-12 px-3 py-2 text-sm rounded-md border transition-colors ${
                                          value === false
                                            ? "bg-primary text-primary-foreground border-primary"
                                            : "hover:bg-muted"
                                        }`}
                                        onClick={() => setChecklistValores(prev => ({ ...prev, [item.id]: false }))}
                                      >
                                        No
                                      </button>
                                    </div>
                                  </div>
                                  {avisoFaltante}
                                </div>
                              )
                            }
                            if (item.tipo === "TEXT") {
                              return (
                                <div key={item.id} id={`checklist-item-${item.id}`} className="py-1.5">
                                  <Label htmlFor={`checklist-campo-${item.id}`} className="text-sm">
                                    {item.label}
                                    {item.requerido && !checklistSinObligatorios && <span className="text-destructive-text ml-1">*</span>}
                                  </Label>
                                  <Input
                                    id={`checklist-campo-${item.id}`}
                                    value={(value as string) || ""}
                                    onChange={(e) => setChecklistValores(prev => ({ ...prev, [item.id]: e.target.value }))}
                                    className="h-8 mt-1"
                                    aria-invalid={faltante || undefined}
                                  />
                                  {avisoFaltante}
                                </div>
                              )
                            }
                            if (item.tipo === "SELECT") {
                              const opciones = item.opciones ? JSON.parse(item.opciones) : []
                              return (
                                <div key={item.id} id={`checklist-item-${item.id}`} className="py-1.5">
                                  <Label htmlFor={`checklist-campo-${item.id}`} className="text-sm">
                                    {item.label}
                                    {item.requerido && !checklistSinObligatorios && <span className="text-destructive-text ml-1">*</span>}
                                  </Label>
                                  <Select
                                    value={(value as string) || "none"}
                                    onValueChange={(val) => setChecklistValores(prev => ({ ...prev, [item.id]: val === "none" ? "" : val }))}
                                  >
                                    <SelectTrigger id={`checklist-campo-${item.id}`} className="h-8 mt-1">
                                      <SelectValue placeholder="Seleccionar..." />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="none">Seleccionar...</SelectItem>
                                      {opciones.map((opt: string) => (
                                        <SelectItem key={opt} value={opt}>{opt}</SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                  {avisoFaltante}
                                </div>
                              )
                            }
                            return null
                          })}
                        </div>
                      </div>
                    ))
                  })()}
                  <div>
                    <Label htmlFor="checklist-observaciones" className="text-sm">Observaciones del checklist</Label>
                    <Textarea
                      id="checklist-observaciones"
                      value={checklistNotas}
                      onChange={(e) => setChecklistNotas(e.target.value)}
                      placeholder={`Notas adicionales sobre el estado ${te.del}...`}
                      rows={2}
                      className="mt-1"
                    />
                  </div>
                  <div className="pt-2 border-t">
                    <SignaturePad
                      key={firmaResetKey}
                      label="Firma del cliente (conformidad de recepción)"
                      onSignatureChange={(data, mime) => {
                        setChecklistFirma(data)
                        setChecklistFirmaMime(mime)
                      }}
                      disabled={loading}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
          </div>)}

          {currentStep < totalSteps && checklistRequeridosPendientes > 0 && (
            <p className="text-sm text-warning-text" role="note">
              {checklistRequeridosPendientes === 1
                ? "El checklist de ingreso tiene 1 ítem obligatorio sin completar (paso 3)."
                : `El checklist de ingreso tiene ${checklistRequeridosPendientes} ítems obligatorios sin completar (paso 3).`}
            </p>
          )}

          {checklistCargando && (
            <p
              id="orden-checklist-cargando"
              className="flex items-center gap-2 text-sm text-muted-foreground"
              role="status"
            >
              <Spinner size="sm" />
              Cargando checklist…
            </p>
          )}
          {!checklistCargando && checklistError && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-warning-text" role="alert">
              <span>No se pudo cargar el checklist de ingreso. Podés crear la {term("orden")} igual y completarlo desde la ficha.</span>
              <Button type="button" variant="outline" size="sm" onClick={() => setChecklistReintento((n) => n + 1)}>
                Reintentar
              </Button>
            </div>
          )}

          {/* En el overlay la barra llega a los bordes de la tarjeta (CardContent
              tiene p-6): si no, el formulario se ve por los costados y abajo. */}
          <FormActionBar
            className={cn(
              "flex-wrap justify-between",
              // bottom-0: the overlay's scroll box has no padding to make up for
              inSheet && "bottom-0 -mx-4 -mb-4 rounded-b-lg px-4 sm:-mx-6 sm:-mb-6 sm:px-6",
              // Phones: one row of big thumb buttons at the very bottom; going
              // back lives in the app bar arrow (and Android's back button).
              inSheet && "max-sm:!mt-auto max-sm:flex-nowrap max-sm:rounded-none"
            )}
            inDialog={inSheet}
            alwaysSticky={inSheet}
          >
            <div className={cn("flex gap-2", inSheet && "max-sm:hidden")}>
              {currentStep > 1 ? (
                <Button type="button" variant="ghost" onClick={handlePrevStep}>
                  Anterior
                </Button>
              ) : (
                <Button type="button" variant="ghost" onClick={() => void pedirCierre()}>
                  Cancelar
                </Button>
              )}
            </div>
            <div className={cn("flex gap-2", inSheet && "max-sm:flex-1 max-sm:[&>button]:h-12 max-sm:[&>button]:flex-1")}>
              {/* Los pasos 2 y 3 son opcionales: "Crear orden" esta en todos y
                  avanzar queda como accion secundaria. */}
              {currentStep < totalSteps && (
                <Button type="button" variant="outline" onClick={handleNextStep}>
                  {currentStep === 1 ? "Agregar detalles" : "Siguiente"}
                </Button>
              )}
              <Button
                type="button"
                loading={loading}
                disabled={checklistCargando}
                aria-describedby={checklistCargando ? "orden-checklist-cargando" : undefined}
                onClick={handleSubmit(onSubmit, onInvalid)}
              >
                Crear orden
              </Button>
            </div>
          </FormActionBar>
        </form>
      </CardContent>

      {/* Modal de orden creada con WhatsApp */}
      <OrdenCreadaModal
        open={showOrdenCreadaModal}
        onClose={() => {
          setShowOrdenCreadaModal(false)
          setOrdenCreada(null)
          onSuccess()
        }}
        orden={ordenCreada}
      />

      {/* Upgrade modal contextual: se abre cuando el backend retorna
          PLAN_LIMIT_EXCEEDED al crear órdenes (ver usePlanLimitError). */}
      <UpgradeModal
        open={showUpgradeModal}
        onClose={() => setShowUpgradeModal(false)}
      />
    </Card>
  )

  if (!inSheet) return alta
  return (
    <HojaAlta titulo={`Nueva ${term("orden")}`} onPedirCierre={() => void pedirCierre()}>
      {alta}
    </HojaAlta>
  )
}
