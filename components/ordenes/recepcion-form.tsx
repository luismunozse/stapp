"use client"

import { useState, useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { useForm, useFieldArray } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import { avisoParaLeer } from "@/components/shared/aviso-para-leer"
import { avisoFotosNoGuardadas } from "@/lib/fotos/aviso-fotos"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { FormActionBar } from "@/components/ui/form-action-bar"
import { DraftRestoredNotice } from "@/components/ui/draft-restored-notice"
import { Plus } from "lucide-react"
import { ClienteSelector } from "@/components/cotizaciones/cliente-selector"
import { SignaturePad } from "@/components/firma/signature-pad"
import { compressImage } from "@/lib/image-compression"
import { useTiposDispositivo } from "@/hooks/use-tipos-dispositivo"
import { useIsMobileViewport } from "@/hooks/use-is-mobile-viewport"
import { useFormDraft } from "@/hooks/use-form-draft"
import { useCurrency, useTerminologia } from "@/contexts/currency-context"
import { useOffline } from "@/contexts/offline-context"
import { useModal } from "@/contexts/modal-context"
import { STORES } from "@/lib/offline/constants"
import { FALLBACK_CONFIG } from "@/lib/tipos-dispositivo-defaults"
import { configDeTipo } from "@/lib/rubros/config-tipo"
import type { Cliente, CampoExtra, AccesorioConfig, TipoDispositivoCustom } from "@/types"
import type { FotoPreview } from "./fotos-ingreso"
import {
  RecepcionEquipoCard,
  equipoFormSchema,
  estadoFisicoFocoIdEquipo,
  type EquipoFormValues,
} from "./recepcion-equipo-card"
import { RecepcionCreadaModal, type EquipoRecepcionEnviado } from "./recepcion-creada-modal"
import {
  ESTADO_FISICO_VACIO,
  estadoFisicoParaComprobante,
  sanearEstadoFisicoBorrador,
  type EstadoFisicoValor,
} from "./danos/estado-fisico-recepcion"
import type { DanoInput } from "@/lib/ordenes/danos"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"
import { tipoUnico } from "@/lib/tipo-unico"
import { AvisoNoCargo } from "@/components/ordenes/aviso-no-cargo"
import { cuantos } from "@/lib/ordenes/cuantos"

const recepcionFormSchema = z.object({
  clienteId: z.string().min(1, "Elegí el cliente"),
  telefonoContacto: z.string().optional(),
  observaciones: z.string().optional(),
  equipos: z.array(equipoFormSchema).min(2, "Cargá al menos 2"),
})

type RecepcionFormData = z.infer<typeof recepcionFormSchema>

/** Estado por equipo que no vive en react-hook-form. */
export interface EquipoSideState {
  accesoriosSeleccionados: string[]
  otroAccesorio: string
  camposExtraValues: Record<string, any>
  fotos: FotoPreview[]
  /** Pins sobre el dibujo del tipo de ESTE equipo, o "Sin daños visibles". */
  estadoFisico: EstadoFisicoValor
}

const equipoSideStateVacio = (): EquipoSideState => ({
  accesoriosSeleccionados: [],
  otroAccesorio: "",
  camposExtraValues: {},
  fotos: [],
  estadoFisico: ESTADO_FISICO_VACIO,
})

/** Aviso del estado fisico obligatorio en la card de un equipo (mismo texto
 *  que devuelve POST /api/recepciones). */
const estadoFisicoRequeridoMsg = (equipo: string, index: number) =>
  `${equipo} ${index + 1}: marcá los daños o «Sin daños visibles»`

function sinEstadoFisico(valor: EstadoFisicoValor | undefined): boolean {
  return !valor || (valor.danos.length === 0 && !valor.sinDanos)
}

/** Snapshot de EquipoSideState sin `fotos`: los File/preview base64 no son
 *  serializables de forma segura para localStorage (ver useFormDraft). Las
 *  fotos adjuntas nunca se restauran desde un borrador. */
type EquipoSideStateDraft = Omit<EquipoSideState, "fotos">

/** Equipo tal como se persiste: sin `codigoAccesoDispositivo`. Es la clave con
 *  la que se desbloquea el equipo del cliente y el borrador vive 7 dias en
 *  texto plano en una terminal compartida — perderlo al restaurar es aceptable,
 *  filtrarlo no. */
type EquipoFormDraft = Omit<EquipoFormValues, "codigoAccesoDispositivo">

/** Proyeccion minima del cliente elegido: lo unico que el formulario
 *  restaurado consume de ese objeto es el nombre y el telefono (placeholder de
 *  contacto y modal de recepcion creada). El resto de la ficha (dni, cuit,
 *  email, direccion) no se persiste. */
type ClienteDraftSnapshot = Pick<Cliente, "nombre" | "telefono">

/** Forma persistida por useFormDraft para este formulario. La firma del
 *  cliente tampoco se incluye (mismo motivo que las fotos: dato binario) y por
 *  eso `terminosAceptados` queda afuera: la aceptacion no puede sobrevivir a
 *  la evidencia que la respalda. `selectedCliente` SI se incluye (proyectado):
 *  ClienteSelector re-hidrata su propio display a partir del id, pero nunca
 *  llama a onChange, asi que sin esto el modal de exito muestra el nombre del
 *  cliente en blanco. */
interface RecepcionDraftValue {
  form: Omit<RecepcionFormData, "equipos"> & { equipos: EquipoFormDraft[] }
  sideState: EquipoSideStateDraft[]
  selectedCliente: ClienteDraftSnapshot | null
}

const equipoVacio = (): EquipoFormValues => ({
  dispositivo: "",
  tipoDispositivo: "",
  marca: "",
  color: "",
  imei: "",
  problemaReportado: "",
  codigoAccesoDispositivo: "",
})

/** Valores base del formulario. Vive afuera del componente (sin hooks) para
 *  que useForm(defaultValues), el discard del borrador y el rescate de un
 *  borrador invalido usen la MISMA lista y no se desincronicen. */
function recepcionFormDefaults(): RecepcionFormData {
  return {
    clienteId: "",
    telefonoContacto: "",
    observaciones: "",
    // El minimo son 2 equipos: arranca con 2 para que el mostrador no tenga
    // que hacer un click extra para llegar al caso minimo.
    equipos: [equipoVacio(), equipoVacio()],
  }
}

/** Forma de un equipo en el payload que espera POST /api/recepciones (ver
 *  equipoSchema en app/api/recepciones/route.ts). */
export type EquipoPayload = EquipoFormValues & {
  accesorios?: string
  metadata?: Record<string, any>
  fotos?: Array<{ data: string; mime: string; descripcion?: string }>
  danos?: DanoInput[]
  recepcionSinDanos: boolean
}

/**
 * Resuelve los accesorios disponibles de un tipo de dispositivo sin usar el
 * hook useTipoDispositivoConfig: ese hook usa useMemo y no se puede llamar
 * fuera de un componente (ni en un loop de onSubmit, donde hace falta esto
 * mismo por equipo). Replica solo la resolucion config -> accesorios que el
 * hook usa internamente. Funcion pura: mismo input, mismo output, sin hooks.
 */
export function resolverAccesoriosDisponibles(
  codigoTipo: string,
  tiposDispositivo: TipoDispositivoCustom[]
): AccesorioConfig[] {
  return configDeTipo(codigoTipo, tiposDispositivo).accesorios || FALLBACK_CONFIG.accesorios || []
}

/**
 * Arma el objeto de un equipo tal como lo espera el endpoint POST
 * /api/recepciones. Funcion pura (sin hooks, sin contexto, sin componente):
 * es la logica mas riesgosa del formulario -- las tres correcciones del
 * dispatch original viven aca -- y la unica forma de testearla sin montar
 * React (sin ModalProvider, sin canvas) es que no dependa de ninguno de
 * los dos.
 *
 * - Los accesorios se serializan como LABELS ("Cargador, Cable USB"), no
 *   como ids ("cargador, cable"): el alta clasica los guarda asi
 *   (orden-form.tsx onSubmit) y el detalle de orden + el comprobante impreso
 *   los muestran tal cual se guardaron. Un id no encontrado en
 *   `accesoriosDisponibles` (por ejemplo, el texto libre agregado via "otro")
 *   cae de vuelta al id mismo, que en ese caso ES el texto que el usuario
 *   escribio.
 * - Las fotos separan el prefijo "data:image/...;base64," del contenido:
 *   base64ToBuffer (lib/storage.ts) hace un Buffer.from(base64, "base64")
 *   liso, sin sacar ese prefijo. Si no se separa aca, la imagen sube
 *   corrupta sin ningun error visible en ningun lado.
 * - No se envia `tipo` en cada foto: el endpoint fija `tipo: "INGRESO"` el
 *   mismo (ver app/api/recepciones/route.ts).
 * - Estado fisico: los pins van como DanoInput (el numero es solo de
 *   pantalla) y "sin daños" solo cuenta si no hay pins, igual que orden-form.
 */
export function construirEquipoPayload(
  equipo: EquipoFormValues,
  side: EquipoSideState,
  tiposDispositivo: TipoDispositivoCustom[]
): EquipoPayload {
  const disponibles = resolverAccesoriosDisponibles(equipo.tipoDispositivo, tiposDispositivo)
  const accesoriosLabels = side.accesoriosSeleccionados.map((id) => {
    const acc = disponibles.find((a) => a.id === id)
    return acc ? acc.label : id
  })

  const estadoFisico = side.estadoFisico ?? ESTADO_FISICO_VACIO

  const metadata: Record<string, any> = {}
  for (const [key, val] of Object.entries(side.camposExtraValues)) {
    if (val !== "" && val !== undefined && val !== null) {
      metadata[key] = val
    }
  }

  const fotos = side.fotos
    .filter((f) => f.file)
    .map((f) => {
      const base64Match = f.preview.match(/^data:(image\/[a-z]+);base64,(.+)$/)
      return {
        data: base64Match ? base64Match[2] : "",
        mime: base64Match ? base64Match[1] : "image/jpeg",
        descripcion: f.descripcion || undefined,
      }
    })

  return {
    ...equipo,
    accesorios: accesoriosLabels.length > 0 ? accesoriosLabels.join(", ") : undefined,
    metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
    fotos: fotos.length > 0 ? fotos : undefined,
    danos: estadoFisico.danos.length > 0 ? estadoFisico.danos : undefined,
    recepcionSinDanos: estadoFisico.danos.length === 0 && estadoFisico.sinDanos,
  }
}

/**
 * Resultado que devuelve POST /api/recepciones al crear el lote. Los campos
 * organization* vienen del mismo endpoint (igual que POST /api/ordenes ya
 * hace para el alta clasica), no de un fetch aparte -- ver
 * recepcion-creada-modal.tsx.
 */
interface RecepcionCreadaResultado {
  recepcion: { id: string; numero: number; codigo: string }
  ordenes: Array<{
    id: string
    numeroOrden: number
    codigoOrden: string
    dispositivo: string
    publicToken: string
  }>
  organizationName: string | null
  organizationLogoUrl?: string | null
  organizationTelefono: string | null
  organizationDireccion: string | null
  organizationComprobanteTerminos: string | null
  fotosNoGuardadas?: number
  ordenesConFotosSinGuardar?: string[]
}

export function RecepcionForm() {
  const term = useTerminologia()
  const router = useRouter()
  const { offlineFetch } = useOffline()
  const te = useTextosEquipo()
  const { showError, showInfo, confirm } = useModal()
  const { danosRecepcionObligatorio } = useCurrency()
  const { tipos: tiposDispositivo, loading: tiposLoading, error: errorTipos, refetch: recargarTipos } = useTiposDispositivo()
  const isMobile = useIsMobileViewport()

  // Alto REAL de la barra sticky (mobile), medido con ResizeObserver -- no un
  // numero fijo. La barra puede ocupar 1 o 2 filas segun cuanto entren
  // "N equipos" + "Agregar otro equipo" + el submit en el ancho disponible
  // (flex-wrap en el FormActionBar de mas abajo), asi que un alto fijo
  // (h-24) se quedaba corto en pantallas angostas: el checkbox "El cliente
  // acepta los terminos", que onSubmit exige, quedaba tapado por la barra
  // incluso scrolleando hasta el final. 130 es solo el valor del primer
  // frame, antes de que el observer reporte la medida real -- la garantia
  // de correctitud es barHeight, no este default.
  const barWrapperRef = useRef<HTMLDivElement>(null)
  const [barHeight, setBarHeight] = useState(130)

  useEffect(() => {
    const el = barWrapperRef.current
    if (!el || typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) setBarHeight(Math.ceil(entry.contentRect.height))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Tipado como la proyeccion que se persiste (no como Cliente entero): asi el
  // compilador avisa si alguien empieza a consumir un campo del cliente que el
  // borrador no puede reponer.
  const [selectedCliente, setSelectedCliente] = useState<ClienteDraftSnapshot | null>(null)
  const [firma, setFirma] = useState<string | null>(null)
  const [firmaMime, setFirmaMime] = useState<string | null>(null)
  /** Se incrementa para remontar el SignaturePad (ver discardDraft). */
  const [firmaResetKey, setFirmaResetKey] = useState(0)
  const [terminosAceptados, setTerminosAceptados] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [comprimiendo, setComprimiendo] = useState(false)
  /** Como en orden-form: el aviso de estado fisico obligatorio sale recien
   *  despues del primer intento de crear la recepcion. */
  const [estadoFisicoIntentoEnviar, setEstadoFisicoIntentoEnviar] = useState(false)

  // Al tener valor, se abre RecepcionCreadaModal con este resultado. Ver el
  // seam mas abajo, despues del submit.
  const [resultado, setResultado] = useState<RecepcionCreadaResultado | null>(null)
  // Datos por equipo tal como se enviaron en el submit -- POST /api/recepciones
  // no los devuelve en su respuesta, asi que el modal de exito (etiquetas +
  // comprobante) los necesita aparte. Alineado por indice con
  // resultado.ordenes.
  const [equiposEnviados, setEquiposEnviados] = useState<EquipoRecepcionEnviado[]>([])

  const {
    control,
    register,
    handleSubmit,
    watch,
    getValues,
    setValue,
    reset,
    formState: { errors },
  } = useForm<RecepcionFormData>({
    resolver: zodResolver(recepcionFormSchema),
    defaultValues: recepcionFormDefaults(),
  })

  const { fields, append, remove } = useFieldArray({ control, name: "equipos" })
  const [sideState, setSideState] = useState<EquipoSideState[]>([
    equipoSideStateVacio(),
    equipoSideStateVacio(),
  ])

  const clienteId = watch("clienteId")

  // --- Borrador local (useFormDraft) ----------------------------------------
  // Siempre "new record" (esta pantalla no tiene modo edicion), asi que no
  // hace falta recordId. La firma y las fotos de cada equipo quedan afuera
  // del snapshot: son datos binarios, no formularios recuperables.
  /** El borrador que este formulario efectivamente aplico. Es lo que se usa
   *  para DERIVAR el aviso de "se restauró un borrador" (ver
   *  `draftNoticeVisible`, debajo del hook) en vez de tener un booleano aparte:
   *  ese booleano tenia un `set(true)` por cada camino de restauracion y un
   *  `set(false)` por cada camino que da de baja el borrador, y alcanzaba con
   *  que uno solo se olvidara de apagarlo para dejar el cartel colgado. Esta
   *  pantalla tenia justo ese caso: el submit encolado offline borra el
   *  borrador y corta ahi, sin resetear ni navegar, asi que el aviso quedaba
   *  sobre un formulario lleno cuyo borrador ya no existe. */
  const [appliedDraft, setAppliedDraft] = useState<RecepcionDraftValue | null>(null)
  /** El borrador ya aplicado, POR IDENTIDAD (mismo latch que orden-form.tsx y
   *  cliente-form.tsx). Cada re-lectura del hook devuelve un objeto nuevo y
   *  cada re-render devuelve el mismo, asi que es la unica marca que esta
   *  sincronizada con su estado: no se queda pegada cuando el hook vuelve a
   *  resolver la key (aca, una sesion que se cae y vuelve) ni se adelanta a el.
   */
  const draftAppliedRef = useRef<RecepcionDraftValue | null>(null)
  /** Raiz del formulario para el gate de interaccion del hook: ClienteSelector
   *  monta ClienteForm (su propio <form>) adentro de este, y escribir en ese
   *  dialog no es una edicion de la recepcion. */
  const formRef = useRef<HTMLFormElement>(null)
  const { draft, ready: draftReady, clearDraft, notifyChange } = useFormDraft<RecepcionDraftValue>({
    feature: "recepcion-form",
    // El restore recorre `equipos` y `sideState` por indice: si un borrador
    // viejo (hasta 7 dias) tiene otra forma, ese recorrido tira un TypeError
    // adentro de un efecto y la pantalla de recepcion queda en blanco.
    validate: (data) => {
      const value = data as RecepcionDraftValue
      return Array.isArray(value?.form?.equipos) && Array.isArray(value?.sideState)
    },
    rootRef: formRef,
    // `getValues()` en vez de `watch()`: leer el form entero en render
    // suscribe el componente a cada tecla de cada equipo. El borrador no
    // necesita re-render, solo el valor al momento de grabar.
    //
    // LIMITE DE PERSISTENCIA — lo que se devuelve aca queda en localStorage en
    // texto plano, 7 dias, en una terminal que comparten varios operadores y
    // que no borra nada al cerrar sesion. Solo entra lo que el formulario
    // restaurado necesita para seguir cargandose: nada de codigos de acceso al
    // equipo, nada de la ficha del cliente mas alla de la proyeccion de abajo.
    // Antes de agregar un campo aca, preguntarse si molestaria verlo en la
    // pantalla del proximo turno.
    getValue: () => ({
      form: {
        ...getValues(),
        equipos: getValues().equipos.map(
          ({ codigoAccesoDispositivo: _codigo, ...equipo }) => equipo
        ),
      },
      sideState: sideState.map(({ fotos: _fotos, ...rest }) => rest),
      selectedCliente,
    }),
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

  useEffect(() => {
    // El latch se toca DESPUES de saber que hay algo que aplicar (mismo
    // criterio que cliente-form.tsx). Marcarlo antes dejaba el formulario "con
    // el borrador ya aplicado" sin haberlo aplicado: si el hook volvia a
    // resolver la key (una sesion que se cae y vuelve) y aparecia un borrador
    // que otra pestana habia escrito, este efecto no lo tocaba nunca -- pero el
    // hook si lo contaba como restaurado, asi que el flush siguiente lo pisaba
    // en silencio con lo que hubiera en pantalla y el aviso no salia.
    if (!draftReady || !draft || draftAppliedRef.current === draft) return
    draftAppliedRef.current = draft
    try {
      // El codigo de acceso no se persiste (ver el limite en getValue): se
      // repone vacio para no dejar el campo en undefined si un borrador viejo
      // todavia lo trae.
      reset({
        ...draft.form,
        equipos: draft.form.equipos.map((equipo) => ({
          ...equipo,
          codigoAccesoDispositivo: "",
        })),
      })
      setSideState(
        draft.form.equipos.map((equipo, i) => ({
          ...equipoSideStateVacio(),
          ...draft.sideState[i],
          // Saneado igual que orden-form: pins que no pasan el schema de la API
          // o que no son del dibujo del tipo restaurado se descartan.
          estadoFisico: sanearEstadoFisicoBorrador(
            draft.sideState[i]?.estadoFisico,
            equipo?.tipoDispositivo || null
          ),
        }))
      )
      setEstadoFisicoIntentoEnviar(false)
      // La conformidad NO se restaura. Su evidencia es la firma del cliente, que
      // este borrador no persiste a proposito (dato binario), y el POST manda
      // `terminosAceptados: true` con `firmaCliente: undefined`: quedaria una
      // recepcion conforme sin nada que la respalde.
      setTerminosAceptados(false)
      setSelectedCliente(draft.selectedCliente ?? null)
      setAppliedDraft(draft)
    } catch (error) {
      // Ultima red, ademas del `validate` del hook: un borrador de otra forma
      // que igual pase la validacion no puede llevarse puesta la pantalla. Una
      // excepcion aca corre dentro de un efecto, o sea que desmonta el arbol
      // entero y deja la recepcion en blanco, sin salida.
      console.error("Borrador de recepcion invalido, se descarta:", error)
      clearDraft()
      setAppliedDraft(null)
      reset(recepcionFormDefaults())
      setSideState([equipoSideStateVacio(), equipoSideStateVacio()])
    }
  }, [draftReady, draft, reset, clearDraft])

  // Con un solo tipo en el negocio no hay nada que elegir: cada equipo que
  // aparece sin tipo (al abrir, al agregar, al descartar) arranca con ese.
  useEffect(() => {
    const unico = tiposLoading ? null : tipoUnico(tiposDispositivo)
    if (!draftReady || !unico) return
    getValues().equipos.forEach((equipo, i) => {
      if (!equipo.tipoDispositivo) setValue(`equipos.${i}.tipoDispositivo`, unico.codigo)
    })
  }, [draftReady, tiposLoading, tiposDispositivo, fields, appliedDraft, getValues, setValue])

  const discardDraft = () => {
    // El aviso se apaga solo: `clearDraft` deja `draft` en null en este mismo
    // commit y de ahi se deriva (ver draftNoticeVisible).
    clearDraft()
    reset(recepcionFormDefaults())
    setSideState([equipoSideStateVacio(), equipoSideStateVacio()])
    setEstadoFisicoIntentoEnviar(false)
    setTerminosAceptados(false)
    setSelectedCliente(null)
    // La firma no se persiste, asi que no viene del borrador -- pero si sigue
    // en pantalla despues de descartar, la recepcion del cliente siguiente se
    // manda firmada por el anterior. El bump de la key remonta el pad: sin eso
    // el trazo queda dibujado y el mostrador no vuelve a pedir la firma.
    setFirma(null)
    setFirmaMime(null)
    setFirmaResetKey((prev) => prev + 1)
  }

  // --- Mantener fields (react-hook-form) y sideState sincronizados ---------
  // Un desalineado aca manda, por ejemplo, las fotos del equipo 2 a la orden
  // del equipo 3: agregar/quitar SIEMPRE toca los dos arrays, en el mismo
  // indice.
  const agregarEquipo = () => {
    append(equipoVacio())
    setSideState((prev) => [...prev, equipoSideStateVacio()])
  }

  const quitarEquipo = (index: number) => {
    if (fields.length <= 2) return // el minimo es 2
    remove(index)
    setSideState((prev) => prev.filter((_, i) => i !== index))
  }

  const actualizarSide = (index: number, patch: Partial<EquipoSideState>) => {
    setSideState((prev) => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)))
  }

  // --- Handlers por equipo ---------------------------------------------------

  const handleTipoChange = async (index: number, nuevoTipo: string) => {
    // Los pins estan marcados sobre el dibujo del tipo actual de ESTE equipo:
    // se pregunta antes de tocar nada, igual que en el alta clasica.
    const danosMarcados = sideState[index]?.estadoFisico.danos.length ?? 0
    const cambiaTipo = nuevoTipo !== getValues(`equipos.${index}.tipoDispositivo`)
    if (danosMarcados > 0 && cambiaTipo) {
      const ok = await confirm({
        title: `¿Cambiar el tipo de ${te.equipo}?`,
        description: `Cambiar el tipo de ${te.equipo} borra los daños marcados`,
        confirmText: "Cambiar tipo",
        variant: "warning",
      })
      if (!ok) return
    }
    setValue(`equipos.${index}.tipoDispositivo`, nuevoTipo, { shouldValidate: true })
    // Igual que en el alta clasica: cambiar de tipo limpia accesorios y
    // campos extra, porque pertenecen a la config del tipo anterior. Los pins
    // tambien (el "sin daños" no depende del dibujo y queda).
    setSideState((prev) =>
      prev.map((s, i) =>
        i === index
          ? {
              ...s,
              accesoriosSeleccionados: [],
              camposExtraValues: {},
              estadoFisico: cambiaTipo ? { ...s.estadoFisico, danos: [] } : s.estadoFisico,
            }
          : s
      )
    )
  }

  const setEstadoFisico = (index: number, valor: EstadoFisicoValor) => {
    actualizarSide(index, { estadoFisico: valor })
  }

  const handleCampoExtraChange = (index: number, campo: CampoExtra, value: any) => {
    actualizarSide(index, {
      camposExtraValues: { ...sideState[index].camposExtraValues, [campo.key]: value },
    })
    // Mismos efectos que handleCampoExtraChange del flujo clasico, pero sobre
    // los nombres de campo de este equipo.
    if (campo.usarComoDispositivo && typeof value === "string") {
      setValue(`equipos.${index}.dispositivo`, value, { shouldValidate: true })
    }
    if (campo.autoMarca && typeof value === "string") {
      for (const [keyword, brand] of Object.entries(campo.autoMarca)) {
        if (value.includes(keyword)) {
          setValue(`equipos.${index}.marca`, brand)
          break
        }
      }
    }
  }

  const toggleAccesorio = (index: number, id: string) => {
    const actual = sideState[index].accesoriosSeleccionados
    actualizarSide(index, {
      accesoriosSeleccionados: actual.includes(id)
        ? actual.filter((a) => a !== id)
        : [...actual, id],
    })
  }

  const setOtroAccesorio = (index: number, value: string) => {
    actualizarSide(index, { otroAccesorio: value })
  }

  const addOtroAccesorio = (index: number) => {
    const value = sideState[index].otroAccesorio.trim()
    if (!value) return
    actualizarSide(index, {
      accesoriosSeleccionados: [...sideState[index].accesoriosSeleccionados, value],
      otroAccesorio: "",
    })
  }

  // Manejar seleccion de fotos por equipo: replica el handler de
  // orden-form.tsx (compresion incluida) pero escribe en sideState[index]
  // en lugar de un unico estado de fotos.
  const handleFiles = async (index: number, fileArray: File[]) => {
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
        actualizarSide(index, { fotos: [...sideState[index].fotos, ...validPhotos] })
      }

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

  const removeFoto = (index: number, id: string) => {
    actualizarSide(index, { fotos: sideState[index].fotos.filter((f) => f.id !== id) })
  }

  const updateFotoDescripcion = (index: number, id: string, descripcion: string) => {
    actualizarSide(index, {
      fotos: sideState[index].fotos.map((f) => (f.id === id ? { ...f, descripcion } : f)),
    })
  }

  const onSubmit = async (data: RecepcionFormData) => {
    if (danosRecepcionObligatorio) {
      const faltante = data.equipos.findIndex((_, i) => sinEstadoFisico(sideState[i]?.estadoFisico))
      if (faltante !== -1) {
        // El aviso sale en la card de ese equipo; se lleva el foco a su boton
        // "Sin daños visibles" (id unico por equipo).
        setEstadoFisicoIntentoEnviar(true)
        const el = document.getElementById(estadoFisicoFocoIdEquipo(faltante))
        el?.scrollIntoView?.({ behavior: "smooth", block: "center" })
        el?.focus()
        return
      }
    }
    if (!terminosAceptados) {
      await showError("El cliente tiene que aceptar los términos de recepción")
      return
    }
    setSubmitting(true)
    try {
      // El armado de cada equipo (labels de accesorios, split de foto
      // base64, etc.) vive en construirEquipoPayload -- funcion pura,
      // testeada aparte en __tests__/components/recepcion-payload.test.ts.
      const equiposPayload = data.equipos.map((equipo, i) =>
        construirEquipoPayload(equipo, sideState[i], tiposDispositivo)
      )
      const payload = {
        clienteId: data.clienteId,
        telefonoContacto: data.telefonoContacto || undefined,
        observaciones: data.observaciones || undefined,
        firmaCliente: firma || undefined,
        firmaMime: firmaMime || undefined,
        terminosAceptados,
        equipos: equiposPayload,
      }

      const res = await offlineFetch(
        "/api/recepciones",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
        { store: STORES.ORDERS, description: `Recepción de ${data.equipos.length} ${te.equipos}` }
      )

      if (res.status === 202) {
        // Encolado offline: el body sintetico ({ _offline, tempId, message })
        // no tiene la forma de RecepcionCreadaResultado, asi que no hay nada
        // que mostrarle al modal de exito todavia (se sincroniza solo).
        clearDraft()
        await showInfo("Recepción guardada sin conexión. Se va a sincronizar automáticamente cuando vuelva la conexión.")
        return
      }

      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        await showError(err.error || "Error al crear la recepción")
        return
      }

      // Leer ANTES de dar de baja el borrador. Un 2xx cuyo body no parsea (un
      // proxy que corta la respuesta) cae en el catch de abajo y avisa "Error
      // al crear la recepcion" sobre una recepcion que el servidor SI creo: con
      // el borrador ya borrado el operador queda con un error y sin nada para
      // verificar ni reintentar. Mismo orden que orden-form.tsx y
      // cliente-form.tsx.
      const creada: RecepcionCreadaResultado = await res.json()
      clearDraft()
      // Snapshot de lo enviado: problemaReportado/tipoDispositivo/marca/
      // accesorios no vuelven en la respuesta del endpoint (a diferencia de
      // POST /api/ordenes), asi que el modal los necesita de aca, alineados
      // por indice con creada.ordenes.
      setEquiposEnviados(
        equiposPayload.map((equipo, i) => ({
          problemaReportado: equipo.problemaReportado,
          tipoDispositivo: equipo.tipoDispositivo,
          marca: equipo.marca || null,
          color: equipo.color || null,
          imei: equipo.imei || null,
          accesorios: equipo.accesorios ?? null,
          // La RPC registra el estado fisico en la misma transaccion: si la
          // recepcion se creo, quedo guardado tal cual se mando.
          estadoFisico: sideState[i] ? estadoFisicoParaComprobante(sideState[i].estadoFisico) : null,
        }))
      )
      // Al setear `resultado`, RecepcionCreadaModal se abre con
      // { recepcion, ordenes } y desde ahi salen impresion, etiquetas y
      // WhatsApp agrupado.
      setResultado(creada)
      const fotosSinGuardar = avisoFotosNoGuardadas(creada.fotosNoGuardadas, creada.ordenesConFotosSinGuardar)
      if (fotosSinGuardar) avisoParaLeer(fotosSinGuardar)
    } catch (error) {
      console.error("Error creando recepcion:", error)
      await showError("Error al crear la recepción")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Card>
      <CardContent className="pt-6 space-y-4">
        <form ref={formRef} onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          {draftNoticeVisible && (
            <DraftRestoredNotice onDiscard={discardDraft} />
          )}

          <div>
            <ClienteSelector
              value={clienteId || null}
              onChange={(id, cliente) => {
                setValue("clienteId", id || "", { shouldValidate: !!id })
                // Proyectado en el acto: el objeto entero nunca entra al estado
                // que el borrador persiste (ver el limite en getValue).
                setSelectedCliente(
                  cliente
                    ? { nombre: cliente.nombre, telefono: cliente.telefono ?? "" }
                    : null
                )
              }}
            />
            {errors.clienteId && (
              <p className="text-sm text-destructive-text mt-1">{errors.clienteId.message}</p>
            )}
          </div>

          <div>
            <Label htmlFor="telefonoContacto">Teléfono de contacto</Label>
            <Input
              id="telefonoContacto"
              {...register("telefonoContacto")}
              placeholder={selectedCliente?.telefono || "Número alternativo"}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
            />
          </div>

          {errorTipos && tiposDispositivo.length === 0 && (
            <AvisoNoCargo que={`los tipos de ${te.equipo}`} onReintentar={() => void recargarTipos()} />
          )}

          <div className="space-y-4">
            {fields.map((field, index) => (
              <RecepcionEquipoCard
                key={field.id}
                index={index}
                tipos={tiposDispositivo}
                tiposLoading={tiposLoading}
                tipoSeleccionado={watch(`equipos.${index}.tipoDispositivo`)}
                onTipoChange={(codigo) => handleTipoChange(index, codigo)}
                register={register}
                errors={errors.equipos?.[index]}
                puedeQuitar={fields.length > 2}
                onQuitar={() => quitarEquipo(index)}
                accesoriosSeleccionados={sideState[index]?.accesoriosSeleccionados || []}
                onToggleAccesorio={(id) => toggleAccesorio(index, id)}
                otroAccesorio={sideState[index]?.otroAccesorio || ""}
                onOtroAccesorioChange={(value) => setOtroAccesorio(index, value)}
                onOtroAccesorioAdd={() => addOtroAccesorio(index)}
                camposExtraValues={sideState[index]?.camposExtraValues || {}}
                onCampoExtraChange={(campo, value) => handleCampoExtraChange(index, campo, value)}
                onProblemaQuickSelect={(texto) =>
                  setValue(`equipos.${index}.problemaReportado`, texto, { shouldValidate: true })
                }
                fotos={sideState[index]?.fotos || []}
                comprimiendo={comprimiendo}
                onFiles={(files) => handleFiles(index, files)}
                onRemoveFoto={(id) => removeFoto(index, id)}
                onFotoDescripcionChange={(id, value) => updateFotoDescripcion(index, id, value)}
                labelFotos={`Fotos ${te.del} (Ingreso)`}
                codigoAcceso={watch(`equipos.${index}.codigoAccesoDispositivo`) || ""}
                onCodigoAccesoChange={(value) =>
                  setValue(`equipos.${index}.codigoAccesoDispositivo`, value)
                }
                estadoFisico={sideState[index]?.estadoFisico ?? ESTADO_FISICO_VACIO}
                onEstadoFisicoChange={(valor) => setEstadoFisico(index, valor)}
                estadoFisicoObligatorio={danosRecepcionObligatorio}
                estadoFisicoError={
                  estadoFisicoIntentoEnviar &&
                  danosRecepcionObligatorio &&
                  sinEstadoFisico(sideState[index]?.estadoFisico)
                    ? estadoFisicoRequeridoMsg(te.Equipo, index)
                    : undefined
                }
              />
            ))}
          </div>

          {/* En mobile este boton vive en la barra sticky de abajo (junto al
              contador y "Crear recepcion"): con dos tarjetas largas arriba
              quedaba fuera de pantalla y un mostrador real penso que el
              limite era 2 equipos. isMobile decide cual de los dos se monta
              -- nunca los dos a la vez, mismo agregarEquipo en ambos. */}
          {!isMobile && (
            <Button type="button" variant="outline" onClick={agregarEquipo} className="w-full">
              <Plus className="mr-2 h-4 w-4" />
              Agregar {te.g("otro", "otra")} {te.equipo}
            </Button>
          )}

          <div>
            <Label htmlFor="observaciones">Observaciones</Label>
            <Textarea
              id="observaciones"
              {...register("observaciones")}
              placeholder="Observaciones generales de la recepción..."
              rows={2}
            />
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Conformidad del cliente</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Una sola firma cubre {te.g("los", "las")} {fields.length} {te.equipos} de esta recepción.
              </p>
              <SignaturePad
                key={firmaResetKey}
                label="Firma del cliente (conformidad de recepción)"
                onSignatureChange={(data, mime) => {
                  setFirma(data)
                  setFirmaMime(mime)
                }}
                disabled={submitting}
              />
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={terminosAceptados}
                  onChange={(e) => setTerminosAceptados(e.target.checked)}
                  className="mt-0.5"
                />
                <span>El cliente acepta los términos de recepción</span>
              </label>
            </CardContent>
          </Card>

          {/* Despeje para que la barra sticky de abajo (mobile) no tape el
              final de la tarjeta de conformidad mientras se scrollea --
              position: sticky solo reserva su propio alto al final del
              flujo, asi que sin este espacio el checkbox de conformidad
              queda debajo de la barra hasta llegar al final del todo. Alto
              MEDIDO (barHeight), no fijo -- ver comentario junto al
              ResizeObserver mas arriba. */}
          <div className="sm:hidden" style={{ height: barHeight }} aria-hidden="true" />

          <div ref={barWrapperRef}>
            <FormActionBar className="flex-wrap justify-end">
              {isMobile && (
                <span
                  className="mr-auto text-sm font-medium text-muted-foreground"
                  aria-live="polite"
                  data-testid="equipo-counter"
                >
                  {cuantos(fields.length, "equipo", "equipos")}
                </span>
              )}
              {isMobile && (
                <Button type="button" variant="outline" size="sm" onClick={agregarEquipo}>
                  <Plus className="mr-2 h-4 w-4" />
                  Agregar {te.g("otro", "otra")} {te.equipo}
                </Button>
              )}
              <Button type="submit" disabled={submitting}>
                {/* Label mas corto en mobile: el contador ya muestra la
                    cantidad de equipos, no hace falta repetirla y asi el
                    boton entra en la fila junto a "Agregar otro equipo" en
                    mas pantallas (menos filas = menos alto de barra). En
                    desktop el label completo queda igual que siempre. */}
                {submitting
                  ? "Creando..."
                  : isMobile
                    ? "Crear recepción"
                    : `Crear recepción (${fields.length} ${te.equipos})`}
              </Button>
            </FormActionBar>
          </div>
        </form>

        {resultado && (
          <RecepcionCreadaModal
            open
            resultado={resultado}
            equipos={equiposEnviados}
            cliente={{
              nombre: selectedCliente?.nombre || "",
              telefono: watch("telefonoContacto") || selectedCliente?.telefono || "",
            }}
            firma={firma}
            firmaMime={firmaMime}
            onClose={() => {
              setResultado(null)
              router.push("/ordenes")
            }}
          />
        )}
      </CardContent>
    </Card>
  )
}
