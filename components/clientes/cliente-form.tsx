"use client"

import { useState, useEffect, useRef } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { useSession } from "next-auth/react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FormActionBar } from "@/components/ui/form-action-bar"
import { DraftRestoredNotice, RecordChangedNotice } from "@/components/ui/draft-restored-notice"
import { User, Building2 } from "lucide-react"
import { WhatsAppIcon } from "@/components/icons/whatsapp-icon"
import { Switch } from "@/components/ui/switch"
import type { Cliente } from "@/types"
import { useCurrency } from "@/contexts/currency-context"
import { useModal } from "@/contexts/modal-context"
import { useOffline } from "@/contexts/offline-context"
import { useFormDraft, fingerprintRecord } from "@/hooks/use-form-draft"
import {
  stripSensitiveClienteFields,
  type WithoutSensitiveClienteFields,
} from "@/lib/cliente-draft-projection"
import { TELEFONO_REPETIDO } from "@/lib/clientes/telefono-repetido"
import { STORES } from "@/lib/offline/constants"
import { getCountryConfig } from "@/lib/countries"

const clienteSchema = z.object({
  tipoCliente: z.enum(["INDIVIDUAL", "EMPRESA"]).default("INDIVIDUAL"),
  nombre: z.string()
    .min(1, "El nombre es requerido")
    .regex(/^[a-zA-ZáéíóúüñÁÉÍÓÚÜÑ\s.'\-0-9]+$/, "El nombre contiene caracteres no permitidos"),
  telefono: z.string()
    .min(1, "El teléfono es requerido")
    .min(7, "El teléfono debe tener al menos 7 dígitos"),
  email: z.string().email("Email inválido").optional().or(z.literal("")),
  direccion: z.string().optional(),
  dni: z.string().optional().or(z.literal("")),
  razonSocial: z.string().optional(),
  cuit: z.string().optional().or(z.literal("")),
  aceptaWhatsapp: z.boolean().default(true),
  // Solo se renderizan/envían para ADMIN (ver design ADR-7) — el server
  // igual los rechaza con 403 si un no-ADMIN los manda igual.
  tipoPrecio: z.enum(["MINORISTA", "MAYORISTA"]).default("MINORISTA"),
  descuentoPct: z.number().min(0, "Tiene que estar entre 0 y 100").max(100, "Tiene que estar entre 0 y 100").optional(),
})

type ClienteFormData = z.infer<typeof clienteSchema>

/** Lo unico del formulario que llega a localStorage. Es la ficha con mas datos
 *  personales del panel y este dialog se monta ademas adentro de
 *  ClienteSelector, o sea en las dos pantallas de ingreso, sobre terminales
 *  compartidas donde el borrador vive 7 dias en texto plano y no se borra al
 *  cerrar sesion (ver el limite de persistencia en hooks/use-form-draft.ts). El
 *  documento, el CUIT, el email y la direccion se quedan afuera por el tipo, no
 *  por acordarse: los saca la proyeccion compartida, la misma que usa el
 *  snapshot de cliente de orden-form.tsx.
 *
 *  Volver a escribirlos es una molestia acotada; que el proximo operador los lea
 *  en el navegador, no. */
type ClienteDraftValue = WithoutSensitiveClienteFields<z.input<typeof clienteSchema>>

/** Valores base para el form: prefill de edicion o blanco para alta. Vive
 *  afuera del componente (sin dependencias de hooks) para poder reusarla en
 *  useForm(defaultValues), el efecto de prefill y el discard del borrador
 *  sin triplicar el mismo objeto literal. */
/**
 * Un cliente guardado siempre tiene teléfono; si llega sin él es porque el servidor se lo oculta
 * a este usuario (TECNICO sin el permiso `tecnicos_ven_telefono_clientes`). En ese caso el campo
 * no se dibuja y el formulario lleva este relleno solo para pasar la validación: nunca se envía.
 */
const TELEFONO_NO_VISIBLE = "0000000"
const telefonoOcultoEn = (cliente?: Cliente | null) => !!cliente && !cliente.telefono

function clienteFormDefaults(cliente?: Cliente | null): ClienteFormData {
  return cliente
    ? {
        tipoCliente: cliente.tipoCliente || "INDIVIDUAL",
        nombre: cliente.nombre,
        telefono: cliente.telefono || TELEFONO_NO_VISIBLE,
        email: cliente.email || "",
        direccion: cliente.direccion || "",
        dni: cliente.dni || "",
        razonSocial: cliente.razonSocial || "",
        cuit: cliente.cuit || "",
        aceptaWhatsapp: cliente.aceptaWhatsapp ?? true,
        tipoPrecio: cliente.tipoPrecio || "MINORISTA",
        descuentoPct: cliente.descuentoPct ?? undefined,
      }
    : {
        tipoCliente: "INDIVIDUAL",
        nombre: "",
        telefono: "",
        email: "",
        direccion: "",
        dni: "",
        razonSocial: "",
        cuit: "",
        aceptaWhatsapp: true,
        tipoPrecio: "MINORISTA",
        descuentoPct: undefined,
      }
}

interface ClienteFormProps {
  cliente?: Cliente | null
  open: boolean
  onClose: () => void
  onSuccess: (cliente?: Cliente, opts?: { queuedOffline?: boolean }) => void
}

export function ClienteForm({ cliente, open, onClose, onSuccess }: ClienteFormProps) {
  const { pais } = useCurrency()
  const countryConfig = getCountryConfig(pais)
  const { confirm, showError, showInfo } = useModal()
  const { offlineFetch } = useOffline()
  const { data: session } = useSession()
  const isAdmin = session?.user?.role === "ADMIN"
  const [loading, setLoading] = useState(false)
  const {
    register,
    handleSubmit,
    formState: { errors },
    reset,
    watch,
    getValues,
    setValue,
  } = useForm<z.input<typeof clienteSchema>, unknown, ClienteFormData>({
    resolver: zodResolver(clienteSchema),
    defaultValues: clienteFormDefaults(cliente),
  })

  const tipoCliente = watch("tipoCliente")
  const tipoPrecio = watch("tipoPrecio")

  /** Huella de los campos que ESTE formulario edita y manda en el PUT. Es lo
   *  que se mueve cuando OTRA persona guarda la ficha, y solo entonces: la
   *  identidad del objeto cambia en cada revalidacion de SWR sin que haya
   *  cambiado nada, asi que tampoco sirve como disparador.
   *
   *  Deliberadamente NO es `updatedAt`. La tabla `clientes` tiene un trigger
   *  BEFORE UPDATE que mantiene esa columna (migracion 001) y cada movimiento de
   *  cuenta corriente hace `UPDATE clientes SET saldo_cuenta = ...` (migracion
   *  234): cobrar o fiar una orden contra la cuenta del cliente movia el
   *  timestamp sin que nadie hubiera tocado la ficha, y con el timestamp como
   *  token se borraba el borrador de quien la tenia abierta y se le avisaba que
   *  un companero la habia guardado. Las dos cosas, por trabajo de mostrador
   *  rutinario.
   *
   *  Se calcula sobre `clienteFormDefaults(cliente)` a proposito: es la unica
   *  funcion que mapea el registro a los campos de este formulario, asi que
   *  agregar un campo al form lo agrega tambien a la huella y las dos no pueden
   *  separarse. */
  const clienteRecordVersion = cliente ? fingerprintRecord(clienteFormDefaults(cliente)) : null
  /** Con que (apertura, ficha) se hizo el ultimo prefill. Distingue "abri el
   *  dialog / cambie de ficha" -- donde el prefill va siempre -- de "la misma
   *  ficha se movio en el servidor", donde depende de lo que haya en pantalla. */
  const prefillAplicadoRef = useRef<{ open: boolean; clienteId: string | null }>({
    open: false,
    clienteId: null,
  })

  // --- Borrador local (useFormDraft) ----------------------------------------
  // recordId por cliente.id: nunca mezcla un borrador de alta con uno de
  // edicion, ni el de un cliente con el de otro. Solo activo mientras el
  // dialog esta abierto (el componente queda montado con `open=false` entre
  // usos) para no seguir grabando ni restaurando en segundo plano.
  const recordId = cliente?.id ?? null
  /** El borrador que este formulario efectivamente aplico. Es lo que se usa
   *  para DERIVAR el aviso de "se restauró un borrador" (ver
   *  `draftNoticeVisible`, debajo del hook) en vez de tener un booleano aparte:
   *  ese booleano tenia un `set(true)` por cada camino de restauracion y un
   *  `set(false)` por cada camino que da de baja el borrador. Aca lo salvaba
   *  que TODOS los que montan este dialog lo cierran al guardar (el `!open` de
   *  abajo bajaba el aviso), o sea que dependia de una decision de los call
   *  sites: el primero que dejara el dialog abierto despues de un guardado
   *  ofline/exitoso se quedaba con el cartel colgado sobre un borrador que ya
   *  no existe. Derivarlo lo saca de esa dependencia -- mismo criterio que
   *  orden-form.tsx y recepcion-form.tsx. */
  const [appliedDraft, setAppliedDraft] = useState<ClienteDraftValue | null>(null)
  /** El borrador ya aplicado, POR IDENTIDAD (mismo latch que orden-form.tsx y
   *  recepcion-form.tsx). Una marca por scope (`recordId`) se adelanta al hook:
   *  el scope cambia en el render y `draft` recien en el commit siguiente, asi
   *  que al reabrir el dialog sobre OTRA ficha con el borrador de la anterior
   *  todavia en `draft` se aplicaba ese. Cada re-lectura del hook devuelve un
   *  objeto nuevo y cada re-render devuelve el mismo, asi que la identidad es
   *  la unica marca sincronizada con su estado. */
  const draftAppliedRef = useRef<ClienteDraftValue | null>(null)
  /** Raiz del formulario para el gate de interaccion del hook: este dialog se
   *  monta adentro de OrdenForm y RecepcionForm (via ClienteSelector), asi que
   *  cada uno tiene que reconocer solo sus propios controles. */
  const formRef = useRef<HTMLFormElement>(null)
  const {
    draft,
    ready: draftReady,
    clearDraft,
    notifyChange,
    hasUnsavedWork,
    recordChangedWhileEditing,
  } = useFormDraft<ClienteDraftValue>({
    feature: "cliente-form",
    recordId,
    // `getValues()` en vez de `watch()`: leer el form entero en render
    // suscribe el componente a cada tecla. El borrador no necesita re-render,
    // solo el valor al momento de grabar.
    //
    // LIMITE DE PERSISTENCIA — lo que se devuelve aca queda en localStorage en
    // texto plano, 7 dias, en una terminal que comparten varios operadores y
    // que no borra nada al cerrar sesion. La proyeccion compartida saca los
    // datos personales que el formulario restaurado puede recuperar de otro
    // lado: de la ficha (en edicion) o del cliente que esta en el mostrador.
    getValue: () => stripSensitiveClienteFields(getValues()),
    enabled: open,
    rootRef: formRef,
    // `reset()` no tira excepcion con un borrador de otra forma: aplica lo que
    // le den. El try/catch de mas abajo por si solo no alcanza, entonces --
    // un borrador viejo (hasta 7 dias) que quedo de una version anterior de
    // este formulario abre el dialog con campos vacios o con basura, en
    // silencio, y esos valores salen tal cual en el PUT/POST.
    validate: (data) => {
      const value = data as ClienteDraftValue
      return (
        !!value &&
        typeof value === "object" &&
        typeof value.nombre === "string" &&
        typeof value.telefono === "string" &&
        (value.tipoCliente === "INDIVIDUAL" || value.tipoCliente === "EMPRESA")
      )
    },
    // En edicion, si otro usuario EDITO el cliente despues de que se escribio
    // este borrador, restaurarlo pisaria ese guardado (el submit manda el form
    // entero). El hook lo descarta comparando contra este token.
    recordVersion: clienteRecordVersion,
  })

  /** El aviso no puede sobrevivir al borrador que anuncia: sale solo mientras
   *  el borrador que el hook tiene AHORA es exactamente el que este formulario
   *  aplico. `clearDraft` pone `draft` en null en todos los caminos que lo dan
   *  de baja (guardado, encolado offline, "Descartar"), asi que ninguno de
   *  ellos -- ni los que todavia no existen -- puede dejar el cartel colgado
   *  sin acordarse de apagarlo. Con el dialog cerrado el hook queda en pausa y
   *  conserva `draft`, por eso el efecto de abajo suelta el borrador aplicado
   *  al cerrar: sin eso el aviso reaparecia al reabrir, antes de que el hook
   *  volviera a leer. */
  const draftNoticeVisible = draft !== null && appliedDraft === draft

  // Prefill de la ficha. Declarado DESPUES del hook (necesita hasUnsavedWork) y
  // ANTES del efecto que aplica el borrador, que es lo que le da al borrador la
  // ultima palabra sobre estos mismos campos.
  //
  // No depende de la identidad de `cliente`: cliente-detalle.tsx pasa este prop
  // desde SWR y cada revalidacion trae un objeto nuevo con los mismos datos.
  // Con `cliente` en las dependencias, esa revalidacion reseteaba un dialog
  // abierto a los valores del servidor y se llevaba puesto lo que el operador
  // estaba escribiendo (o el borrador recien restaurado, mientras el aviso
  // seguia diciendo que se restauro uno).
  //
  // Pero depender solo del `id` dejaba el otro agujero: un dialog abierto no se
  // enteraba nunca de un guardado ajeno. Sobre un formulario intacto no hay
  // nada del operador que proteger, y quedarse con la version vieja significa
  // que "Guardar" manda el registro entero y pisa en silencio lo que guardo la
  // otra persona -- sin aviso, porque el hook re-inicializa (justamente porque
  // no hay trabajo del que hacerse cargo) y apaga recordChangedWhileEditing.
  // Con algo escrito o un borrador en pantalla se conserva lo que hay y el
  // conflicto lo avisa RecordChangedNotice.
  useEffect(() => {
    if (!open) {
      prefillAplicadoRef.current = { open: false, clienteId: cliente?.id ?? null }
      return
    }
    const anterior = prefillAplicadoRef.current
    const mismaFichaYaAbierta = anterior.open && anterior.clienteId === (cliente?.id ?? null)
    prefillAplicadoRef.current = { open: true, clienteId: cliente?.id ?? null }
    // La misma ficha ya abierta solo puede haber llegado aca por una huella
    // nueva: es el unico dato del registro en las dependencias, y se mueve
    // cuando alguien edito de verdad alguno de estos campos.
    if (mismaFichaYaAbierta && hasUnsavedWork()) return
    reset(clienteFormDefaults(cliente))
    // `cliente` entero se lee adentro, pero no va en las dependencias a
    // proposito (ver arriba): las que disparan son la apertura, la ficha y su
    // momento de guardado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, cliente?.id, clienteRecordVersion, reset, hasUnsavedWork])

  // Los cambios de react-hook-form ya no re-renderizan el formulario, asi que
  // hay que avisarle al borrador por suscripcion.
  useEffect(() => {
    const subscription = watch(() => notifyChange())
    return () => subscription.unsubscribe()
  }, [watch, notifyChange])

  useEffect(() => {
    if (!open) {
      // El latch NO se limpia al cerrar: `draft` conserva el borrador de la
      // ficha anterior mientras el hook esta pausado, y limpiarlo dejaba que se
      // aplicara ese al reabrir sobre otra ficha. La identidad ya cubre el
      // reabrir: la re-lectura devuelve un objeto nuevo.
      setAppliedDraft(null)
      return
    }
    // El latch se toca DESPUES de saber que hay algo que aplicar. Marcarlo
    // antes dejaba el formulario "con el borrador ya aplicado" sin haberlo
    // aplicado: si mas tarde aparecia uno para la misma key (otra pestana
    // escribiendola, el token de frescura resolviendo), el hook lo contaba como
    // restaurado y este efecto no lo tocaba nunca, asi que se pisaba en
    // silencio con lo que hubiera en pantalla y el aviso no salia.
    if (!draftReady || !draft || draftAppliedRef.current === draft) return
    draftAppliedRef.current = draft
    try {
      // El borrador se aplica ENCIMA del prefill, no en su lugar: los campos
      // que la proyeccion deja afuera (documento, CUIT, email, direccion) no
      // faltan porque esten vacios, faltan porque no se guardan. Aplicarlo tal
      // cual los pondria en blanco, y el PUT de edicion manda el registro
      // entero: el documento del cliente se borraria de la ficha.
      reset({ ...clienteFormDefaults(cliente), ...draft })
      setAppliedDraft(draft)
    } catch (error) {
      // Un borrador de otra forma (cambio de campos sin bump de version) no
      // puede tumbar el dialog: la excepcion correria dentro de un efecto y se
      // llevaria el arbol entero.
      console.error("Borrador de cliente invalido, se descarta:", error)
      clearDraft()
      setAppliedDraft(null)
      reset(clienteFormDefaults(cliente))
    }
    // `cliente` se lee adentro (base del prefill y rescate del catch) pero no va
    // en las dependencias: volveria a correr el efecto en cada revalidacion de
    // SWR. El efecto corre por borrador nuevo y ahi lee la ficha del render en
    // curso, que es la que corresponde.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, draftReady, draft, reset, clearDraft])

  const discardDraft = () => {
    // El aviso se apaga solo: `clearDraft` deja `draft` en null en este mismo
    // commit y de ahi se deriva (ver draftNoticeVisible).
    clearDraft()
    reset(clienteFormDefaults(cliente))
  }

  const onSubmit = async (data: ClienteFormData) => {
    setLoading(true)
    try {
      const url = cliente ? `/api/clientes/${cliente.id}` : "/api/clientes"
      const method = cliente ? "PUT" : "POST"

      const payload: any = { ...data }
      // Teléfono oculto: no se manda, así el servidor conserva el que tiene.
      if (telefonoOcultoEn(cliente)) delete payload.telefono
      if (data.tipoCliente === "INDIVIDUAL") {
        payload.razonSocial = ""
        payload.cuit = ""
      }
      if (isAdmin) {
        // Mismo patrón que razonSocial/cuit arriba: al volver a MINORISTA se
        // limpia el % explícitamente (REQ-5.2), no queda un descuento
        // fantasma guardado detrás de un tier que ya no lo usa.
        if (data.tipoPrecio === "MINORISTA") {
          payload.descuentoPct = null
        }
      } else {
        // Los campos ni siquiera se renderizan para no-ADMIN, pero el estado
        // por defecto del form ("MINORISTA") no debe reenviarse — el back
        // ya lo ignora si viene undefined, pero si viniera un valor previo
        // de un cliente MAYORISTA (edición sin tocar el tier) reenviar
        // tipoPrecio dispararía el gate 403 aunque el usuario no tocó nada.
        delete payload.tipoPrecio
        delete payload.descuentoPct
      }

      const isCreating = !cliente
      const enviar = (body: Record<string, unknown>) => {
        const options = {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
        return isCreating
          ? offlineFetch(url, options, { store: STORES.CLIENTS, description: `Cliente - ${data.nombre}` })
          : fetch(url, options)
      }

      let res = await enviar(payload)

      // Teléfono de otro cliente: el servidor no guardó nada y espera que la
      // persona decida. Si vuelve, el formulario queda como estaba.
      if (res.status === 409) {
        const aviso = await res.clone().json().catch(() => null)
        if (aviso?.code === TELEFONO_REPETIDO) {
          const seguir = await confirm({
            title: "Ese teléfono ya está registrado",
            description: `El número ya está en la ficha de ${aviso.quienes || "otro cliente"}. ${
              isCreating
                ? "¿Querés agregar este cliente igual?"
                : "¿Querés guardar los cambios igual?"
            }`,
            confirmText: isCreating ? "Agregar igual" : "Guardar igual",
            cancelText: "Volver",
            variant: "warning",
          })
          if (!seguir) return
          res = await enviar({ ...payload, permitirTelefonoRepetido: true })
        }
      }

      if (res.status === 202) {
        clearDraft()
        await showInfo("Cliente guardado sin conexión. Se va a sincronizar automáticamente cuando vuelva la conexión. Hasta entonces no se puede asignar a la operación actual.")
        onSuccess(undefined, { queuedOffline: true })
        return
      }

      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "Error al guardar cliente")
        return
      }

      let createdCliente: Cliente | undefined
      try {
        createdCliente = await res.json()
      } catch {
        createdCliente = undefined
      }
      clearDraft()
      onSuccess(createdCliente)
    } catch (error) {
      console.error("Error saving cliente:", error)
      await showError("Error al guardar cliente")
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{cliente ? "Editar cliente" : "Nuevo cliente"}</DialogTitle>
        </DialogHeader>
        <form ref={formRef} onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          {/* Primero el conflicto: el borrador se conserva, pero guardarlo
              reemplaza lo que guardo la otra persona. */}
          {recordChangedWhileEditing && <RecordChangedNotice />}
          {draftNoticeVisible && (
            <DraftRestoredNotice onDiscard={discardDraft} />
          )}

          {/* Tipo de cliente */}
          <div>
            <Label>Tipo de cliente</Label>
            <div className="grid grid-cols-2 gap-2 mt-1.5">
              <button
                type="button"
                onClick={() => setValue("tipoCliente", "INDIVIDUAL")}
                className={`flex items-center gap-2 px-3 py-2.5 rounded-md border text-sm font-medium transition-colors ${
                  tipoCliente === "INDIVIDUAL"
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-input bg-background hover:bg-accent"
                }`}
              >
                <User className="h-4 w-4" />
                Individual
              </button>
              <button
                type="button"
                onClick={() => setValue("tipoCliente", "EMPRESA")}
                className={`flex items-center gap-2 px-3 py-2.5 rounded-md border text-sm font-medium transition-colors ${
                  tipoCliente === "EMPRESA"
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-input bg-background hover:bg-accent"
                }`}
              >
                <Building2 className="h-4 w-4" />
                Empresa
              </button>
            </div>
          </div>

          <div>
            <Label htmlFor="nombre">
              {tipoCliente === "EMPRESA" ? "Nombre de contacto *" : "Nombre *"}
            </Label>
            <Input
              id="nombre"
              {...register("nombre")}
              placeholder={tipoCliente === "EMPRESA" ? "Nombre del contacto" : "Nombre completo"}
            />
            {errors.nombre && (
              <p className="text-sm text-destructive-text mt-1">
                {errors.nombre.message}
              </p>
            )}
          </div>

          {/* Campos de empresa */}
          {tipoCliente === "EMPRESA" && (
            <>
              <div>
                <Label htmlFor="razonSocial">Razón social</Label>
                <Input
                  id="razonSocial"
                  {...register("razonSocial")}
                  placeholder="Razón social de la empresa"
                />
              </div>

              <div>
                <Label htmlFor="cuit">{countryConfig.taxIdLabel}</Label>
                <Input
                  id="cuit"
                  inputMode={countryConfig.taxIdInputMode}
                  autoCapitalize={countryConfig.taxIdInputMode === "text" ? "characters" : undefined}
                  {...register("cuit")}
                  placeholder={countryConfig.taxIdPlaceholder}
                />
                {errors.cuit && (
                  <p className="text-sm text-destructive-text mt-1">
                    {errors.cuit.message}
                  </p>
                )}
              </div>
            </>
          )}

          {telefonoOcultoEn(cliente) ? (
            <p className="text-sm text-muted-foreground">
              El teléfono de este cliente está oculto por el administrador. No se modifica al guardar.
            </p>
          ) : (
          <div>
            <Label htmlFor="telefono">Teléfono *</Label>
            <Input
              id="telefono"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              {...register("telefono")}
              placeholder="1123456789"
              maxLength={15}
            />
            {errors.telefono && (
              <p className="text-sm text-destructive-text mt-1">
                {errors.telefono.message}
              </p>
            )}
          </div>
          )}

          <div>
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              {...register("email")}
              placeholder="cliente@email.com"
            />
            {errors.email && (
              <p className="text-sm text-destructive-text mt-1">
                {errors.email.message}
              </p>
            )}
          </div>

          <div>
            <Label htmlFor="dni">
              {tipoCliente === "EMPRESA" ? `${countryConfig.personalIdLabel} del contacto` : countryConfig.personalIdLabel}
            </Label>
            <Input
              id="dni"
              inputMode={countryConfig.personalIdInputMode}
              autoCapitalize={countryConfig.personalIdInputMode === "text" ? "characters" : undefined}
              {...register("dni")}
              placeholder={countryConfig.personalIdPlaceholder}
            />
            {errors.dni && (
              <p className="text-sm text-destructive-text mt-1">
                {errors.dni.message}
              </p>
            )}
          </div>

          <div>
            <Label htmlFor="direccion">Dirección</Label>
            <Input
              id="direccion"
              autoComplete="street-address"
              {...register("direccion")}
              placeholder="Dirección completa"
            />
          </div>

          {/* Precio mayorista — solo ADMIN puede definirlo (design ADR-7) */}
          {isAdmin && (
            <div>
              <Label>Precio</Label>
              <div className="grid grid-cols-2 gap-2 mt-1.5">
                <button
                  type="button"
                  onClick={() => setValue("tipoPrecio", "MINORISTA")}
                  className={`px-3 py-2.5 rounded-md border text-sm font-medium transition-colors ${
                    tipoPrecio === "MINORISTA"
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-input bg-background hover:bg-accent"
                  }`}
                >
                  Minorista
                </button>
                <button
                  type="button"
                  onClick={() => setValue("tipoPrecio", "MAYORISTA")}
                  className={`px-3 py-2.5 rounded-md border text-sm font-medium transition-colors ${
                    tipoPrecio === "MAYORISTA"
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-input bg-background hover:bg-accent"
                  }`}
                >
                  Mayorista
                </button>
              </div>
              {tipoPrecio === "MAYORISTA" && (
                <div className="mt-2">
                  <Label htmlFor="descuentoPct">Descuento mayorista (%)</Label>
                  <Input
                    id="descuentoPct"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={100}
                    step="0.01"
                    {...register("descuentoPct", {
                      setValueAs: (v) => (v === "" || v === null ? undefined : Number(v)),
                    })}
                    placeholder="15"
                  />
                  {errors.descuentoPct && (
                    <p className="text-sm text-destructive-text mt-1">
                      {errors.descuentoPct.message}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-muted-foreground">
                    Se completa solo en el punto de venta, los presupuestos y las órdenes de este cliente. Siempre lo podés cambiar.
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between rounded-md border p-3">
            <div className="space-y-0.5">
              <Label htmlFor="aceptaWhatsapp" className="flex items-center gap-1.5">
                <WhatsAppIcon className="h-4 w-4 text-success-text" />
                Acepta notificaciones por WhatsApp
              </Label>
              <p className="text-xs text-muted-foreground">
                Desactivar para no enviar mensajes automáticos de WhatsApp a este cliente.
              </p>
            </div>
            <Switch
              id="aceptaWhatsapp"
              checked={watch("aceptaWhatsapp") ?? true}
              onCheckedChange={(checked) => setValue("aceptaWhatsapp", checked)}
            />
          </div>

          <FormActionBar inDialog>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? "Guardando..." : "Guardar"}
            </Button>
          </FormActionBar>
        </form>
      </DialogContent>
    </Dialog>
  )
}
