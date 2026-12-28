"use client"

import { useState, useEffect, useRef } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { CredencialesArca, type EstadoCredencialesArca } from "@/components/configuracion/credenciales-arca"
import { CredencialesArcaDelegado, type EstadoDelegacion } from "@/components/configuracion/credenciales-arca-delegado"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Upload, Trash2, Save, ImageIcon } from "lucide-react"
import { compressImageToDataUrl } from "@/lib/images/compress-image"
import { toast } from "sonner"
import { useModal } from "@/contexts/modal-context"
import { MonedaConfig } from "@/components/configuracion/moneda-config"
import { ComisionesConfig } from "@/components/configuracion/comisiones-config"
import { NotificationSettings } from "@/components/configuracion/notification-settings"
import { DanosConfig } from "@/components/configuracion/danos-config"
import { CajaConfig } from "@/components/configuracion/caja-config"
import { IngresosConfig } from "@/components/configuracion/ingresos-config"
import { GarantiasConfig, type GarantiasConfigValor } from "@/components/configuracion/garantias-config"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CONFIG_TABS, CONFIG_TAB_SHORT, FORM_TABS, parseConfigTab, type ConfigTab } from "@/components/configuracion/config-tabs"
import { MOSTRAR_AJUSTE_EVENT, ancla, anclaDeAjuste, resaltarAncla, type Ajuste } from "@/components/configuracion/ajustes"
import { CURRENCY_OPTIONS } from "@/lib/currency"
import { TIMEZONE_OPTIONS } from "@/lib/timezone"
import { COUNTRY_OPTIONS, getCountryConfig, getIvaGeneral } from "@/lib/countries"
import { ignoreSelectEcho } from "@/lib/radix-select-echo"
import { ORDEN_PAPEL_OPCIONES, normalizeOrdenPapel, type OrdenPapel } from "@/lib/orden-papel"
import { useCurrency } from "@/contexts/currency-context"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"
import { STAppSpinner } from "@/components/shared/stapp-spinner"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"
import { useCambiosSinGuardar } from "@/hooks/use-cambios-sin-guardar"

// Condición frente al IVA del emisor: texto libre (organizations.condicion_iva
// es TEXT, sin enum en DB) impreso tal cual en el remito — a diferencia de
// components/proveedores/proveedor-form.tsx, que sí persiste códigos porque
// proveedores.condicion_iva está validado contra un enum de Zod.
const CONDICION_IVA_OPTIONS = [
  "Responsable Inscripto",
  "Monotributo",
  "Exento",
  "Consumidor Final",
] as const
const CONDICION_IVA_NONE = "__none__"

interface Config {
  logoData: string | null
  logoMime: string | null
  logoUrl: string | null
  nombreEmpresa: string
  telefono: string | null
  direccion: string | null
  moneda: string
  zonaHoraria: string
}

interface ConfiguracionFormProps {
  allowEdit?: boolean
  /** Pestaña inicial (viene de `?tab=` en la página server). */
  initialTab?: string
  /** Contenido server-rendered de la pestaña "Secciones" (tarjetas de navegación). */
  secciones?: React.ReactNode
  /** Contenido server-rendered de la pestaña "Seguridad" (2FA + cookies). */
  seguridad?: React.ReactNode
}

/** Tarjetas del formulario que se leen y se guardan por su propia ruta. */
type TarjetaAparte = "garantias" | "danos" | "caja" | "ingresos"

// Todos los paneles quedan montados (ocultos si están inactivos) para que lo
// editado en una pestaña no se pierda al cambiar a otra antes de guardar.
const PANEL_CLASS = "space-y-4 sm:space-y-6 max-w-2xl"

export function ConfiguracionForm({
  allowEdit = true,
  initialTab,
  secciones,
  seguridad,
}: ConfiguracionFormProps) {
  const { confirm } = useModal()
  // El proveedor lee /api/configuracion/operativa una sola vez: sin esto, lo guardado acá (la hoja
  // de las órdenes) no llega a las pantallas que ya están montadas hasta recargar.
  const { refreshConfig, ivaTasasNegocio, ivaPorProductoVisible, rubro } = useCurrency()
  const te = useTextosEquipo()
  // Un celular guarda datos; un auto, cosas en la guantera.
  const sinResponsabilidad =
    rubro === "electronica"
      ? "No nos hacemos responsables por datos perdidos: hacé una copia de seguridad antes."
      : "No nos hacemos responsables por objetos no declarados al ingresar."
  const [tab, setTab] = useState<ConfigTab>(() => parseConfigTab(initialTab))
  const [config, setConfig] = useState<Config | null>(null)
  const [loading, setLoading] = useState(true)
  // Sin datos reales no hay formulario ni guardado: los valores de abajo son de relleno y
  // guardarlos borraría los del negocio.
  const [errorCarga, setErrorCarga] = useState<unknown>(null)
  const [erroresAparte, setErroresAparte] = useState<Partial<Record<TarjetaAparte, unknown>>>({})
  const [saving, setSaving] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  const [logoGuardado, setLogoGuardado] = useState<string | null>(null)
  const [nombreEmpresa, setNombreEmpresa] = useState("Servicio Técnico")
  const [telefono, setTelefono] = useState("")
  const [direccion, setDireccion] = useState("")
  const [ciudad, setCiudad] = useState("")
  const [provincia, setProvincia] = useState("")
  const [codigoPostal, setCodigoPostal] = useState("")
  const [moneda, setMoneda] = useState("ARS")
  const [zonaHoraria, setZonaHoraria] = useState("America/Argentina/Buenos_Aires")
  const [pais, setPais] = useState("AR")
  const [ivaPorcentaje, setIvaPorcentaje] = useState("0")
  const [cotizacionValidezDias, setCotizacionValidezDias] = useState("30")
  const [cotizacionTerminos, setCotizacionTerminos] = useState("")
  const [recepcionTerminos, setRecepcionTerminos] = useState("")
  // Hoja en la que se imprimen las órdenes. A4 es lo de siempre; A4 en 2 hojas, A5 y A6 son opt-in.
  const [ordenFormatoPapel, setOrdenFormatoPapel] = useState<OrdenPapel>("A4")
  const [comprobanteTerminos, setComprobanteTerminos] = useState("")
  const [garantiaDiasDefault, setGarantiaDiasDefault] = useState("30")
  // Términos, ventana "por vencer" y aviso (402): van a /api/configuracion/garantias.
  const [garantiasConfig, setGarantiasConfig] = useState<GarantiasConfigValor>({
    terminos: "",
    ventanaPorVencer: "7",
    avisoVencimiento: false,
    exclusionesDefault: [],
  })
  // Lo último que confirmó el servidor (JSON). null = no se pudo leer: no se
  // guarda (pisaría lo guardado con los valores de arriba). Igual = sin cambios.
  const garantiasConfigGuardada = useRef<string | null>(null)
  // Estado físico obligatorio al crear una orden (408): va a /api/configuracion/danos.
  // Mismo criterio que garantías: null = no se pudo leer, no se guarda.
  const [danosObligatorio, setDanosObligatorio] = useState(false)
  const danosObligatorioGuardado = useRef<boolean | null>(null)
  const [exigeCajaAbierta, setExigeCajaAbierta] = useState(false)
  const exigeCajaAbiertaGuardado = useRef<boolean | null>(null)
  // Contar como ingreso solo los servicios (migración 457): mismo manejo que la caja.
  const [ingresosSoloServicios, setIngresosSoloServicios] = useState(false)
  const ingresosSoloServiciosGuardado = useRef<boolean | null>(null)
  const [politicaAbandonoDiasDefault, setPoliticaAbandonoDiasDefault] = useState("60")
  const [anticipoPorcentajeDefault, setAnticipoPorcentajeDefault] = useState("50")
  const [moduloAgenda, setModuloAgenda] = useState(false)
  // Arranca en true: el POS agrupa las variantes salvo que el taller pida la lista plana.
  const [posAgrupaVariantes, setPosAgrupaVariantes] = useState(true)
  const [ivaRegimen, setIvaRegimen] = useState<"EXENTO" | "INCLUIDO" | "ADITIVO">("EXENTO")
  const [ivaTasa, setIvaTasa] = useState("")
  // Tasas de IVA que usa el negocio (452). null = sin tocar: se muestran las
  // guardadas (contexto) y no se mandan.
  const [ivaTasasElegidas, setIvaTasasElegidas] = useState<number[] | null>(null)
  const [redondeoEfectivo, setRedondeoEfectivo] = useState("0")
  const ivaTasasDelPais = getCountryConfig(pais).ivaOptions
  const ivaTasasMarcadas = (() => {
    const marcadas = (ivaTasasElegidas ?? ivaTasasNegocio ?? ivaTasasDelPais).filter((t) => ivaTasasDelPais.includes(t))
    return marcadas.length > 0 ? marcadas : ivaTasasDelPais
  })()
  const alternarTasaIva = (tasa: number) => {
    const siguiente = ivaTasasMarcadas.includes(tasa)
      ? ivaTasasMarcadas.filter((t) => t !== tasa)
      : ivaTasasDelPais.filter((t) => t === tasa || ivaTasasMarcadas.includes(t))
    if (siguiente.length === 0) return
    setIvaTasasElegidas(siguiente)
    // Si la tasa por defecto se desmarca queda sin elegir: pasarla sola a otra
    // (la primera es 0%) cambiaría sin aviso el IVA de todos los productos que
    // usan la del negocio. El servidor no guarda hasta que se elija una.
    if (!siguiente.includes(Number(ivaTasa))) setIvaTasa("")
  }
  // Datos fiscales y de cobro (migración 295) — alimentan el remito.
  const [cuit, setCuit] = useState("")
  const [condicionIva, setCondicionIva] = useState("")
  const [domicilioFiscal, setDomicilioFiscal] = useState("")
  const [ingresosBrutos, setIngresosBrutos] = useState("")
  const [inicioActividades, setInicioActividades] = useState("")
  const [cbuAlias, setCbuAlias] = useState("")
  const [mediosPagoTexto, setMediosPagoTexto] = useState("")
  const [plazoPagoDias, setPlazoPagoDias] = useState("")
  const [facturacionDisponible, setFacturacionDisponible] = useState(false)
  const [facturacionHabilitada, setFacturacionHabilitada] = useState(false)
  const [guardandoFacturacion, setGuardandoFacturacion] = useState(false)
  // Último valor que el servidor confirmó: si un guardado falla se vuelve a este,
  // no a la negación del click (dos fallos seguidos dejarían el estado al revés).
  const facturacionPersistida = useRef(false)
  // Impar = guardado del toggle en vuelo; cambia al empezar y al terminar. Un
  // fetchConfig que arrancó antes trae el valor viejo y no debe pisar el toggle.
  const facturacionEpoch = useRef(0)
  // `provider` decide que formulario se muestra: el certificado propio solo
  // para quien ya lo tiene cargado; todo lo demas va por delegacion.
  const [feProvider, setFeProvider] = useState<"arca" | "arca_delegado" | null>(null)
  const [feCuitPlataforma, setFeCuitPlataforma] = useState<string | null>(null)
  const [feEstadoDelegacion, setFeEstadoDelegacion] = useState<EstadoDelegacion>({
    conectado: false,
    cuit: null,
    puntoVenta: null,
    condicionFiscal: null,
  })
  const [feEstadoArca, setFeEstadoArca] = useState<EstadoCredencialesArca>({
    conectado: false,
    cuit: null,
    puntoVenta: null,
    certSubject: null,
    certNotAfter: null,
    estado: null,
    condicionFiscal: null,
  })
  // Sin esto, una lectura fallida se veía como "sin conectar" e invitaba a cargar todo de nuevo.
  const [errorCredenciales, setErrorCredenciales] = useState<unknown>(null)
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Horizontal tab strip: keeps the active tab visible when it starts off-screen on a phone.
  const tabStripRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const strip = tabStripRef.current
    if (!strip || strip.scrollWidth <= strip.clientWidth) return
    const active = strip.querySelector<HTMLElement>('[role="tab"][data-state="active"]')
    if (!active) return
    const left = active.getBoundingClientRect().left - strip.getBoundingClientRect().left + strip.scrollLeft
    const right = left + active.offsetWidth
    if (left < strip.scrollLeft) strip.scrollLeft = left - 16
    else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth + 16
  }, [tab])

  // La pestaña activa vive en la URL (?tab=) para sobrevivir al refresh y poder
  // compartirse. replaceState evita el salto de scroll y no ensucia el historial.
  const handleTabChange = (value: string) => {
    const next = parseConfigTab(value)
    setTab(next)
    const url = new URL(window.location.href)
    url.searchParams.set("tab", next)
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`)
  }

  // La página server re-renderiza con otro `?tab=` al navegar (ej. link del menú a
  // /configuracion): sin esto el estado se queda en la pestaña anterior. No usar
  // key={tab}: remontaría el form, volvería a pedir la config y perdería lo editado.
  useEffect(() => {
    setTab(parseConfigTab(initialTab))
  }, [initialTab])

  // El buscador y la paleta piden una tarjeta estando ya en esta pantalla.
  useEffect(() => {
    const alPedir = (e: Event) => {
      const ajuste = (e as CustomEvent<Ajuste>).detail
      if (!ajuste.tab) return
      handleTabChange(ajuste.tab)
      requestAnimationFrame(() => resaltarAncla(anclaDeAjuste(ajuste)))
    }
    window.addEventListener(MOSTRAR_AJUSTE_EVENT, alPedir)
    return () => window.removeEventListener(MOSTRAR_AJUSTE_EVENT, alPedir)
  }, [])

  // Al llegar con #ajuste-… hay que esperar a que la tarjeta exista.
  useEffect(() => {
    if (!loading) resaltarAncla(window.location.hash.slice(1))
  }, [loading])

  // Lo que se manda al guardar (menos el logo). También es la referencia para saber si hay cambios.
  const camposDelForm = { nombreEmpresa, telefono, direccion, ciudad, provincia, codigoPostal, moneda, zonaHoraria, ivaPorcentaje, cotizacionValidezDias, cotizacionTerminos, recepcionTerminos, comprobanteTerminos, garantiaDiasDefault, politicaAbandonoDiasDefault, anticipoPorcentajeDefault, pais, moduloAgenda, posAgrupaVariantes, ordenFormatoPapel, ivaRegimen, ivaTasa, ...(ivaTasasElegidas !== null ? { ivaTasas: ivaTasasMarcadas } : {}), redondeoEfectivo, cuit, condicionIva, domicilioFiscal, ingresosBrutos, inicioActividades, cbuAlias, mediosPagoTexto, plazoPagoDias }
  const huella = JSON.stringify(camposDelForm)
  const [huellaGuardada, setHuellaGuardada] = useState<string | null>(null)
  // `config` cambia en el mismo render que los campos leídos: acá la huella es la del servidor.
  useEffect(() => {
    if (config) setHuellaGuardada(huella)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config])
  const logoSinGuardar = !!preview && preview.startsWith("data:") && preview !== logoGuardado
  useCambiosSinGuardar(
    allowEdit &&
      ((huellaGuardada !== null && huella !== huellaGuardada) ||
        logoSinGuardar ||
        (garantiasConfigGuardada.current !== null && garantiasConfigGuardada.current !== JSON.stringify(garantiasConfig)) ||
        (danosObligatorioGuardado.current !== null && danosObligatorioGuardado.current !== danosObligatorio) ||
        (exigeCajaAbiertaGuardado.current !== null && exigeCajaAbiertaGuardado.current !== exigeCajaAbierta) ||
        (ingresosSoloServiciosGuardado.current !== null &&
          ingresosSoloServiciosGuardado.current !== ingresosSoloServicios))
  )

  const showSaveBar = !loading && config !== null && FORM_TABS.includes(tab)

  const leerAparte = async (tarjeta: TarjetaAparte, aplicar: (data: any) => void) => {
    try {
      aplicar(await leerApi(`/api/configuracion/${tarjeta}`))
      setErroresAparte((prev) => ({ ...prev, [tarjeta]: null }))
    } catch (error) {
      console.error(`Error al leer la configuración de ${tarjeta}:`, error)
      // null = ya se leyó una vez: lo que está a la vista es lo último guardado y se deja.
      setErroresAparte((prev) => (prev[tarjeta] === null ? prev : { ...prev, [tarjeta]: error }))
    }
  }

  const fetchGarantiasConfig = () =>
    leerAparte("garantias", (data) => {
      const valor: GarantiasConfigValor = {
        terminos: data.terminos ?? "",
        ventanaPorVencer: String(data.ventanaPorVencer ?? 7),
        avisoVencimiento: data.avisoVencimiento === true,
        exclusionesDefault: Array.isArray(data.exclusionesDefault) ? data.exclusionesDefault : [],
      }
      setGarantiasConfig(valor)
      garantiasConfigGuardada.current = JSON.stringify(valor)
    })

  /** Guarda la configuración de garantías. Devuelve el error para mostrar, o null. */
  const saveGarantiasConfig = async (): Promise<string | null> => {
    if (garantiasConfigGuardada.current === null) return null
    if (garantiasConfigGuardada.current === JSON.stringify(garantiasConfig)) return null
    try {
      const res = await fetch("/api/configuracion/garantias", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          terminos: garantiasConfig.terminos,
          ventanaPorVencer: Number(garantiasConfig.ventanaPorVencer.trim() || "7"),
          avisoVencimiento: garantiasConfig.avisoVencimiento,
          exclusionesDefault: garantiasConfig.exclusionesDefault,
        }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        return data?.error || "No se pudo guardar la configuración de garantías"
      }
      return null
    } catch {
      return "No se pudo guardar la configuración de garantías"
    }
  }

  const fetchDanosConfig = () =>
    leerAparte("danos", (data) => {
      const valor = data.obligatorio === true
      setDanosObligatorio(valor)
      danosObligatorioGuardado.current = valor
    })

  /** Guarda "exigir estado físico". Devuelve el error para mostrar, o null. */
  const saveDanosConfig = async (): Promise<string | null> => {
    if (danosObligatorioGuardado.current === null) return null
    if (danosObligatorioGuardado.current === danosObligatorio) return null
    try {
      const res = await fetch("/api/configuracion/danos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ obligatorio: danosObligatorio }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        return data?.error || "No se pudo guardar la configuración del estado físico"
      }
      return null
    } catch {
      return "No se pudo guardar la configuración del estado físico"
    }
  }

  const fetchCajaConfig = () =>
    leerAparte("caja", (data) => {
      const valor = data.exigeCajaAbierta === true
      setExigeCajaAbierta(valor)
      exigeCajaAbiertaGuardado.current = valor
    })

  /** Guarda "exigir caja abierta para vender". Devuelve el error para mostrar, o null. */
  const saveCajaConfig = async (): Promise<string | null> => {
    if (exigeCajaAbiertaGuardado.current === null) return null
    if (exigeCajaAbiertaGuardado.current === exigeCajaAbierta) return null
    try {
      const res = await fetch("/api/configuracion/caja", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exigeCajaAbierta }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        return data?.error || "No se pudo guardar la configuración de caja"
      }
      return null
    } catch {
      return "No se pudo guardar la configuración de caja"
    }
  }

  const fetchIngresosConfig = () =>
    leerAparte("ingresos", (data) => {
      const valor = data.soloServicios === true
      setIngresosSoloServicios(valor)
      ingresosSoloServiciosGuardado.current = valor
    })

  /** Guarda "contar como ingreso solo los servicios". Devuelve el error para mostrar, o null. */
  const saveIngresosConfig = async (): Promise<string | null> => {
    if (ingresosSoloServiciosGuardado.current === null) return null
    if (ingresosSoloServiciosGuardado.current === ingresosSoloServicios) return null
    try {
      const res = await fetch("/api/configuracion/ingresos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ soloServicios: ingresosSoloServicios }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        return data?.error || "No se pudo guardar la configuración de ingresos"
      }
      return null
    } catch {
      return "No se pudo guardar la configuración de ingresos"
    }
  }

  useEffect(() => {
    fetchConfig()
  }, [])

  const fetchConfig = async () => {
    const epochAlIniciar = facturacionEpoch.current
    // Términos, ventana y aviso de garantías: endpoint propio, en paralelo.
    void fetchGarantiasConfig()
    void fetchDanosConfig()
    void fetchCajaConfig()
    void fetchIngresosConfig()
    try {
      const data = await leerApi("/api/configuracion")
      setConfig(data)
      setErrorCarga(null)
      setNombreEmpresa(data.nombreEmpresa || "Servicio Técnico")
      setTelefono(data.telefono || "")
      setDireccion(data.direccion || "")
      setCiudad(data.ciudad || "")
      setProvincia(data.provincia || "")
      setCodigoPostal(data.codigoPostal || "")
      setPais(data.pais || "AR")
      setMoneda(data.moneda || "ARS")
      setZonaHoraria(data.zonaHoraria || "America/Argentina/Buenos_Aires")
      setIvaPorcentaje(String(data.ivaPorcentaje ?? 0))
      setCotizacionValidezDias(String(data.cotizacionValidezDias ?? 30))
      setCotizacionTerminos(data.cotizacionTerminos || "")
      setRecepcionTerminos(data.recepcionTerminos || "")
      setOrdenFormatoPapel(normalizeOrdenPapel(data.ordenFormatoPapel))
      setComprobanteTerminos(data.comprobanteTerminos || "")
      setGarantiaDiasDefault(String(data.garantiaDiasDefault ?? 30))
      setPoliticaAbandonoDiasDefault(String(data.politicaAbandonoDiasDefault ?? 60))
      setAnticipoPorcentajeDefault(String(data.anticipoPorcentajeDefault ?? 50))
      setModuloAgenda(!!data.moduloAgenda)
      setPosAgrupaVariantes(data.posAgrupaVariantes !== false)
      setIvaRegimen(data.ivaRegimen ?? "EXENTO")
      setIvaTasa(String(data.ivaTasa ?? getIvaGeneral(data.pais)))
      setRedondeoEfectivo(String(data.redondeoEfectivo ?? 0))
      setCuit(data.cuit || "")
      setCondicionIva(data.condicionIva || "")
      setDomicilioFiscal(data.domicilioFiscal || "")
      setIngresosBrutos(data.ingresosBrutos || "")
      setInicioActividades(data.inicioActividades || "")
      setCbuAlias(data.cbuAlias || "")
      setMediosPagoTexto(data.mediosPagoTexto || "")
      setPlazoPagoDias(data.plazoPagoDias != null ? String(data.plazoPagoDias) : "")
      setFacturacionDisponible(!!data.facturacionElectronicaDisponible)
      if (facturacionEpoch.current === epochAlIniciar && epochAlIniciar % 2 === 0) {
        facturacionPersistida.current = !!data.facturacionElectronicaHabilitada
        setFacturacionHabilitada(!!data.facturacionElectronicaHabilitada)
      }
      if (data.facturacionElectronicaDisponible) {
        fetchCredencialesFE()
      }
      // Usar logoUrl si existe, o logoData para compatibilidad
      const logo = data.logoUrl || (data.logoData && data.logoMime ? `data:${data.logoMime};base64,${data.logoData}` : null)
      if (logo) {
        setPreview(logo)
        setLogoGuardado(logo)
      }
    } catch (error) {
      console.error("Error fetching config:", error)
      setErrorCarga(error)
    } finally {
      setLoading(false)
    }
  }

  const fetchCredencialesFE = async () => {
    try {
      const data = await leerApi("/api/facturacion-electronica/credenciales")
      setErrorCredenciales(null)
      // Un proveedor que no sea ARCA (fila vieja) se trata como sin configurar.
      setFeProvider(data.provider === "arca" || data.provider === "arca_delegado" ? data.provider : null)
      setFeCuitPlataforma(data.cuitPlataforma ?? null)
      setFeEstadoDelegacion({
        conectado: data.provider === "arca_delegado" && !!data.conectado,
        cuit: data.cuit ?? null,
        puntoVenta: data.puntoVenta ?? null,
        condicionFiscal: data.condicionFiscal ?? null,
        pendienteVerificacion: data.estado === "pendiente_verificacion",
      })
      setFeEstadoArca({
        conectado: !!data.conectado,
        cuit: data.cuit ?? null,
        puntoVenta: data.puntoVenta ?? null,
        certSubject: data.certSubject ?? null,
        certNotAfter: data.certNotAfter ?? null,
        estado: data.estado ?? null,
        condicionFiscal: data.condicionFiscal ?? null,
      })
    } catch (error) {
      console.error("Error fetching credenciales de facturación electrónica:", error)
      setErrorCredenciales(error)
    }
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    if (!file.type.startsWith("image/")) {
      setMessage({ type: "error", text: "Elegí una imagen válida" })
      return
    }

    if (file.size > 5 * 1024 * 1024) {
      setMessage({ type: "error", text: "La imagen es demasiado grande (máximo 5MB)" })
      return
    }

    try {
      const compressed = await compressImageToDataUrl(file)
      setPreview(compressed)
      setMessage(null)
    } catch {
      setMessage({ type: "error", text: "Error al procesar la imagen" })
    }
  }

  // El toggle se guarda solo: las tarjetas de credenciales ya guardan por su
  // cuenta, y atarlo al "Guardar Cambios" global lo dejaba apagado en la base
  // aunque el cliente hubiera cargado las credenciales. Es el único dueño de
  // este campo (handleSave ya no lo manda).
  const handleToggleFacturacion = async (valor: boolean) => {
    setFacturacionHabilitada(valor)
    setGuardandoFacturacion(true)
    facturacionEpoch.current++
    try {
      const res = await fetch("/api/configuracion", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ facturacionElectronicaHabilitada: valor }),
      })
      if (!res.ok) throw new Error()
      const data = await res.json()
      // Si el servidor descartó la columna (degradación) responde 200 con el
      // valor viejo: eso no es un guardado.
      if (data?.facturacionElectronicaHabilitada !== valor) throw new Error()
      facturacionPersistida.current = valor
      toast.success(valor ? "Facturación electrónica activada" : "Facturación electrónica desactivada")
    } catch {
      setFacturacionHabilitada(facturacionPersistida.current)
      toast.error("No se pudo guardar la facturación electrónica. Probá de nuevo.")
    } finally {
      facturacionEpoch.current++
      setGuardandoFacturacion(false)
    }
  }

  const handleSave = async () => {
    if (!config) return
    setSaving(true)
    setMessage(null)
    try {
      let logoData = null
      let logoMime = null

      if (preview && preview.startsWith("data:")) {
        const [header, data] = preview.split(",")
        logoMime = header.split(":")[1].split(";")[0]
        logoData = data
      }

      const res = await fetch("/api/configuracion", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logoData, logoMime, ...camposDelForm }),
      })

      if (res.ok) {
        setHuellaGuardada(huella)
        setLogoGuardado(preview)
        const errorGarantias = await saveGarantiasConfig()
        const errorDanos = await saveDanosConfig()
        const errorCaja = await saveCajaConfig()
        const errorIngresos = await saveIngresosConfig()
        const errorAparte = errorGarantias || errorDanos || errorCaja || errorIngresos
        if (errorAparte) {
          setMessage({ type: "error", text: errorAparte })
        } else {
          setMessage({ type: "success", text: "Configuración guardada exitosamente" })
        }
        fetchConfig()
        refreshConfig()
        // Notificar al sidebar que las features de la org cambiaron
        // (ej: activar/desactivar módulo agenda muestra/oculta el item del menú)
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("stapp:org-features-updated"))
        }
      } else {
        const error = await res.json()
        setMessage({ type: "error", text: error.error || "Error al guardar" })
      }
    } catch (error) {
      console.error("Error saving config:", error)
      setMessage({ type: "error", text: "Error al guardar configuración" })
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteLogo = async () => {
    const confirmed = await confirm({
      title: "Eliminar logo",
      description: "¿Estás seguro de eliminar el logo? Se mostrará el texto por defecto.",
      confirmText: "Eliminar",
      cancelText: "Cancelar",
      variant: "warning",
    })

    if (!confirmed) return

    setSaving(true)
    setMessage(null)
    try {
      const res = await fetch("/api/configuracion", { method: "DELETE" })
      if (res.ok) {
        // Sin releer la configuración: pisaría lo que se haya escrito en los otros campos.
        setPreview(null)
        setLogoGuardado(null)
        setMessage({ type: "success", text: "Logo eliminado" })
      } else {
        setMessage({ type: "error", text: "Error al eliminar logo" })
      }
    } catch (error) {
      console.error("Error deleting logo:", error)
      setMessage({ type: "error", text: "Error al eliminar logo" })
    } finally {
      setSaving(false)
    }
  }

  const spinner = (
    <div className="flex items-center justify-center p-8">
      <STAppSpinner />
    </div>
  )

  // Lo que va en lugar del formulario mientras no están los datos reales (null = ya están).
  const sinDatos = loading ? (
    spinner
  ) : config === null ? (
    <ErrorDeCarga
      que="la configuración"
      error={errorCarga}
      onReintentar={() => {
        setLoading(true)
        void fetchConfig()
      }}
    />
  ) : null

  /** La tarjeta, o el error si no se pudo leer: con los valores de relleno parecería apagada. */
  const tarjetaAparte = (tarjeta: TarjetaAparte, que: string, leer: () => Promise<void>, nodo: React.ReactNode) => (
    <div {...ancla(tarjeta)}>
      {erroresAparte[tarjeta] ? (
        <Card>
          <CardContent className="p-2">
            <ErrorDeCarga que={que} error={erroresAparte[tarjeta]} onReintentar={() => void leer()} />
          </CardContent>
        </Card>
      ) : (
        nodo
      )}
    </div>
  )

  return (
    <Tabs value={tab} onValueChange={handleTabChange} className="space-y-3 sm:space-y-4">
      {/* Phones: edge-to-edge swipeable strip pinned under the app header, so switching
          section never needs a scroll back up. */}
      <div
        ref={tabStripRef}
        className="overflow-x-auto max-sm:sticky max-sm:top-[var(--app-sticky-top,0px)] max-sm:z-20 max-sm:-mx-4 max-sm:bg-background max-sm:px-4 max-sm:py-1 max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden"
      >
        <TabsList className="inline-flex h-10 w-auto min-w-full sm:min-w-0">
          {CONFIG_TABS.map((t) => {
            const short = CONFIG_TAB_SHORT[t.value]
            return (
              <TabsTrigger key={t.value} value={t.value} className="min-h-8 px-2.5 text-xs sm:min-h-9 sm:px-3 sm:text-sm">
                {short ? (
                  <>
                    <span className="sm:hidden" aria-hidden>{short}</span>
                    <span className="max-sm:sr-only">{t.label}</span>
                  </>
                ) : (
                  t.label
                )}
              </TabsTrigger>
            )
          })}
        </TabsList>
      </div>

      <TabsContent value="secciones" forceMount>
        {secciones}
      </TabsContent>

      <TabsContent value="empresa" forceMount className={PANEL_CLASS}>
        {sinDatos ?? (
          <>
          <Card {...ancla("logo")}>
            <CardHeader className="p-4 sm:p-6">
              <CardTitle className="text-base sm:text-lg">Logo de la Empresa</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Se mostrará en el login, navegación y comprobantes PDF.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 sm:p-6 pt-0 space-y-4">
              <div className="flex items-center gap-3 sm:gap-4">
                <div className="w-16 h-16 sm:w-24 sm:h-24 border-2 border-dashed border-border rounded-lg flex items-center justify-center overflow-hidden bg-muted shrink-0">
                  {preview ? (
                    <img
                      src={preview}
                      alt="Logo preview"
                      className="max-w-full max-h-full object-contain"
                    />
                  ) : (
                    <ImageIcon className="h-6 w-6 sm:h-8 sm:w-8 text-muted-foreground" />
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleFileChange}
                    accept="image/png,image/jpeg,image/gif,image/webp"
                    className="hidden"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={!allowEdit}
                  >
                    <Upload className="mr-2 h-4 w-4" />
                    Subir logo
                  </Button>
                  {preview && (
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      onClick={handleDeleteLogo}
                      disabled={saving || !allowEdit}
                    >
                      <Trash2 className="mr-2 h-4 w-4" />
                      Eliminar
                    </Button>
                  )}
                </div>
              </div>
              <p className="text-xs sm:text-sm text-muted-foreground">
                PNG, JPG, GIF, WebP. Máximo 2MB.
              </p>
            </CardContent>
          </Card>

          <Card {...ancla("datos")}>
            <CardHeader className="p-4 sm:p-6">
              <CardTitle className="text-base sm:text-lg">Datos de la Empresa</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Se mostrarán en la app y en los comprobantes PDF.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 sm:p-6 pt-0 space-y-4">
              <div>
                <Label htmlFor="nombreEmpresa" className="text-sm">Nombre de la Empresa</Label>
                <Input
                  id="nombreEmpresa"
                  value={nombreEmpresa}
                  onChange={(e) => setNombreEmpresa(e.target.value)}
                  placeholder="Servicio Técnico"
                  disabled={!allowEdit}
                />
              </div>
              <div>
                <Label htmlFor="telefono" className="text-sm">Teléfono</Label>
                <Input
                  id="telefono"
                  value={telefono}
                  onChange={(e) => setTelefono(e.target.value)}
                  placeholder="+54 11 1234-5678"
                  disabled={!allowEdit}
                />
                <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                  Se mostrará en los comprobantes PDF
                </p>
              </div>
              <div>
                <Label htmlFor="direccion" className="text-sm">Dirección</Label>
                <Input
                  id="direccion"
                  value={direccion}
                  onChange={(e) => setDireccion(e.target.value)}
                  placeholder="Av. Principal 123"
                  disabled={!allowEdit}
                />
                <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                  Se mostrará en los comprobantes PDF
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <Label htmlFor="ciudad" className="text-sm">Ciudad</Label>
                  <Input
                    id="ciudad"
                    value={ciudad}
                    onChange={(e) => setCiudad(e.target.value)}
                    placeholder="Córdoba"
                    disabled={!allowEdit}
                  />
                </div>
                <div>
                  <Label htmlFor="provincia" className="text-sm">Provincia / Estado</Label>
                  <Input
                    id="provincia"
                    value={provincia}
                    onChange={(e) => setProvincia(e.target.value)}
                    placeholder="Córdoba"
                    disabled={!allowEdit}
                  />
                </div>
                <div>
                  <Label htmlFor="codigoPostal" className="text-sm">Código postal</Label>
                  <Input
                    id="codigoPostal"
                    value={codigoPostal}
                    onChange={(e) => setCodigoPostal(e.target.value)}
                    placeholder="5000"
                    disabled={!allowEdit}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card {...ancla("pais")}>
            <CardHeader className="p-4 sm:p-6">
              <CardTitle className="text-base sm:text-lg">País</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                El país determina la moneda, zona horaria, formato de teléfono e identificación fiscal por defecto.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 sm:p-6 pt-0">
              <div>
                <Label htmlFor="pais" className="text-sm">País</Label>
                <Select
                  value={pais}
                  onValueChange={(val) => {
                    setPais(val)
                    // Auto-completar defaults del país
                    const countryConfig = getCountryConfig(val)
                    setMoneda(countryConfig.defaultCurrency)
                    setZonaHoraria(countryConfig.defaultTimezone)
                  }}
                  disabled={!allowEdit}
                >
                  <SelectTrigger id="pais">
                    <SelectValue placeholder="Seleccionar país" />
                  </SelectTrigger>
                  <SelectContent>
                    {COUNTRY_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          <Card {...ancla("moneda-local")}>
            <CardHeader className="p-4 sm:p-6">
              <CardTitle className="text-base sm:text-lg">Moneda</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Moneda utilizada para montos, remitos y comprobantes.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 sm:p-6 pt-0">
              <div>
                <Label htmlFor="moneda" className="text-sm">Moneda</Label>
                <Select value={moneda} onValueChange={setMoneda} disabled={!allowEdit}>
                  <SelectTrigger id="moneda">
                    <SelectValue placeholder="Seleccionar moneda" />
                  </SelectTrigger>
                  <SelectContent>
                    {CURRENCY_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                  Se utilizará en toda la app, PDFs y notificaciones
                </p>
              </div>
            </CardContent>
          </Card>

          <Card {...ancla("zona-horaria")}>
            <CardHeader className="p-4 sm:p-6">
              <CardTitle className="text-base sm:text-lg">Zona horaria</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Zona horaria del taller. Se utiliza para mostrar fechas y horas correctamente.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 sm:p-6 pt-0">
              <div>
                <Label htmlFor="zonaHoraria" className="text-sm">Zona horaria</Label>
                <Select value={zonaHoraria} onValueChange={setZonaHoraria} disabled={!allowEdit}>
                  <SelectTrigger id="zonaHoraria">
                    <SelectValue placeholder="Seleccionar zona horaria" />
                  </SelectTrigger>
                  <SelectContent>
                    {TIMEZONE_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label} ({opt.offset})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                  Se utilizará en toda la app, PDFs y notificaciones
                </p>
              </div>
            </CardContent>
          </Card>

          <Card {...ancla("modulos")}>
            <CardHeader className="p-4 sm:p-6">
              <CardTitle className="text-base sm:text-lg">Módulos opcionales</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Activá funcionalidades específicas según tu rubro.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 sm:p-6 pt-0">
              <label className="flex items-start gap-3 cursor-pointer p-3 rounded-lg border hover:bg-accent/40 transition-colors">
                <input
                  type="checkbox"
                  checked={moduloAgenda}
                  onChange={(e) => setModuloAgenda(e.target.checked)}
                  disabled={!allowEdit}
                  className="mt-1 h-4 w-4 rounded border-border text-primary focus:ring-primary"
                />
                <div className="flex-1">
                  <div className="text-sm font-medium">Agenda de turnos</div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    Para servicios on-site (gastronomía, refrigeración, heladería, fabricadoras de helado).
                    Permite agendar visitas, retiros y entregas antes de crear la orden.
                    Al activarse, aparece la sección <strong>Agenda</strong> en el menú.
                  </div>
                </div>
              </label>
              <p className="text-xs text-muted-foreground mt-3">
                Las reglas de comisiones, incluido el pago en órdenes entregadas sin reparar, se configuran en la pestaña Comisiones.
              </p>
              <p className="text-xs text-muted-foreground mt-3">
                Los permisos de técnicos y vendedores se configuran en{" "}
                <Link href="/configuracion/roles" className="underline underline-offset-2 hover:text-foreground">
                  Roles y permisos
                </Link>
                .
              </p>
              <label className="flex items-start gap-3 cursor-pointer p-3 rounded-lg border hover:bg-accent/40 transition-colors mt-2">
                <input
                  type="checkbox"
                  checked={posAgrupaVariantes}
                  onChange={(e) => setPosAgrupaVariantes(e.target.checked)}
                  disabled={!allowEdit}
                  className="mt-1 h-4 w-4 rounded border-border text-primary focus:ring-primary"
                />
                <div className="flex-1">
                  <div className="text-sm font-medium">Agrupar variantes en el punto de venta</div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    Viene activado. En el punto de venta, los productos con variantes (por ejemplo, el mismo artículo en varios colores o medidas) aparecen en una sola tarjeta y al tocarla elegís cuál vender. Si lo desactivás, cada variante aparece como un producto aparte en la lista.
                  </div>
                </div>
              </label>
            </CardContent>
          </Card>

          {tarjetaAparte(
            "caja",
            "la configuración de caja",
            fetchCajaConfig,
            <CajaConfig exigeCajaAbierta={exigeCajaAbierta} onChange={setExigeCajaAbierta} allowEdit={allowEdit} />
          )}

          {tarjetaAparte(
            "ingresos",
            "la configuración de ingresos",
            fetchIngresosConfig,
            <IngresosConfig soloServicios={ingresosSoloServicios} onChange={setIngresosSoloServicios} allowEdit={allowEdit} />
          )}
          </>
        )}
      </TabsContent>

      <TabsContent value="facturacion" forceMount className={PANEL_CLASS}>
        {sinDatos ?? (
          <>
          <Card {...ancla("iva")}>
            <CardHeader className="p-4 sm:p-6">
              <CardTitle className="text-base sm:text-lg">IVA</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Configuración fiscal para el punto de venta. Afecta cómo se calcula y muestra el IVA en tickets y totales.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 sm:p-6 pt-0 space-y-4">
              <div>
                <Label htmlFor="ivaRegimen" className="text-sm">Régimen de IVA</Label>
                <Select
                  value={ivaRegimen}
                  onValueChange={(val) => setIvaRegimen(val as "EXENTO" | "INCLUIDO" | "ADITIVO")}
                  disabled={!allowEdit}
                >
                  <SelectTrigger id="ivaRegimen">
                    <SelectValue placeholder="Seleccionar régimen" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="EXENTO">Exento</SelectItem>
                    <SelectItem value="INCLUIDO">IVA incluido en el precio</SelectItem>
                    <SelectItem value="ADITIVO">IVA se suma</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                  IVA incluido = el precio ya tiene IVA, se discrimina en el ticket. IVA se suma = se agrega al total.
                </p>
              </div>
              {(ivaRegimen !== "EXENTO" || ivaPorProductoVisible) && (
                <>
                  <fieldset>
                    <legend className="text-sm font-medium">Tasas que usás</legend>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {ivaTasasDelPais.map((t) => {
                        const marcada = ivaTasasMarcadas.includes(t)
                        const nombre = t === 0 ? "0% (Sin IVA)" : `${String(t).replace(".", ",")}%`
                        return (
                          <label
                            key={t}
                            className="flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-sm"
                          >
                            <input
                              type="checkbox"
                              checked={marcada}
                              onChange={() => alternarTasaIva(t)}
                              disabled={!allowEdit || (marcada && ivaTasasMarcadas.length === 1)}
                              className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
                            />
                            {nombre}
                          </label>
                        )
                      })}
                    </div>
                  </fieldset>
                  <div>
                    <Label htmlFor="ivaTasa" className="text-sm">Tasa por defecto</Label>
                    <Select
                      value={ivaTasa !== "" && ivaTasasMarcadas.includes(Number(ivaTasa)) ? String(Number(ivaTasa)) : ""}
                      onValueChange={ignoreSelectEcho(setIvaTasa)}
                      disabled={!allowEdit}
                    >
                      <SelectTrigger id="ivaTasa">
                        <SelectValue placeholder="Elegí la tasa por defecto" />
                      </SelectTrigger>
                      <SelectContent>
                        {ivaTasasMarcadas.map((t) => (
                          <SelectItem key={t} value={String(t)}>
                            {t === 0 ? "0% (Sin IVA)" : `${String(t).replace(".", ",")}%`}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                      Los productos usan la tasa por defecto salvo que tengan otra en Inventario.
                    </p>
                  </div>
                </>
              )}
              <div>
                <Label htmlFor="redondeoEfectivo" className="text-sm">Redondeo de efectivo</Label>
                <Select
                  value={redondeoEfectivo}
                  onValueChange={setRedondeoEfectivo}
                  disabled={!allowEdit}
                >
                  <SelectTrigger id="redondeoEfectivo">
                    <SelectValue placeholder="Sin redondeo" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">Sin redondeo</SelectItem>
                    <SelectItem value="10">$ 10</SelectItem>
                    <SelectItem value="50">$ 50</SelectItem>
                    <SelectItem value="100">$ 100</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                  Redondea el total al múltiplo más cercano cuando el pago es en efectivo.
                </p>
              </div>
            </CardContent>
          </Card>

          {facturacionDisponible && (
            <Card {...ancla("arca")}>
              <CardHeader className="p-4 sm:p-6">
                <CardTitle className="text-base sm:text-lg">Facturación electrónica (AFIP/ARCA)</CardTitle>
                <CardDescription className="text-xs sm:text-sm">
                  Emití comprobantes electrónicos ante AFIP/ARCA usando tus propias credenciales.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-4 sm:p-6 pt-0 space-y-4">
                <label className="flex items-start gap-3 cursor-pointer p-3 rounded-lg border hover:bg-accent/40 transition-colors">
                  <input
                    type="checkbox"
                    checked={facturacionHabilitada}
                    onChange={(e) => handleToggleFacturacion(e.target.checked)}
                    disabled={!allowEdit || guardandoFacturacion}
                    className="mt-1 h-4 w-4 rounded border-border text-primary focus:ring-primary"
                  />
                  <div className="flex-1">
                    <div className="text-sm font-medium">Activar facturación electrónica</div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      Al activarse, se pueden emitir comprobantes electrónicos válidos ante AFIP/ARCA para las órdenes y ventas.
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">Se guarda al tocarlo.</div>
                  </div>
                </label>

                {facturacionHabilitada && (
                  <div className="space-y-4 pt-2 border-t">
                    {errorCredenciales ? (
                      <ErrorDeCarga
                        que="tus datos de ARCA"
                        error={errorCredenciales}
                        onReintentar={() => void fetchCredencialesFE()}
                      />
                    ) : feProvider === "arca" ? (
                      // BYO: solo para la org que YA tiene su propio certificado
                      // cargado. Una org nueva no puede elegir este camino — son
                      // seis pasos tecnicos y la adopcion real tiende a cero.
                      <CredencialesArca
                        allowEdit={allowEdit}
                        estadoInicial={feEstadoArca}
                        onConectado={(nuevo) => {
                          setFeEstadoArca(nuevo)
                          setFeProvider("arca")
                        }}
                      />
                    ) : (
                      <CredencialesArcaDelegado
                        allowEdit={allowEdit}
                        cuitPlataforma={feCuitPlataforma}
                        estadoInicial={feEstadoDelegacion}
                        onGuardado={(nuevo) => {
                          setFeEstadoDelegacion(nuevo)
                          setFeProvider("arca_delegado")
                        }}
                      />
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          <Card {...ancla("fiscales")}>
            <CardHeader className="p-4 sm:p-6">
              <CardTitle className="text-base sm:text-lg">Datos fiscales y de cobro</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Datos del emisor y condiciones de cobro que se muestran en el remito.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 sm:p-6 pt-0 space-y-4">
              <div>
                <Label htmlFor="cuit" className="text-sm">{getCountryConfig(pais).taxIdLabel}</Label>
                <Input
                  id="cuit"
                  value={cuit}
                  onChange={(e) => setCuit(e.target.value)}
                  placeholder={getCountryConfig(pais).taxIdPlaceholder}
                  disabled={!allowEdit}
                />
              </div>
              <div>
                <Label htmlFor="condicionIva" className="text-sm">Condición frente al IVA</Label>
                <Select
                  value={condicionIva || CONDICION_IVA_NONE}
                  onValueChange={(val) => setCondicionIva(val === CONDICION_IVA_NONE ? "" : val)}
                  disabled={!allowEdit}
                >
                  <SelectTrigger id="condicionIva">
                    <SelectValue placeholder="Sin especificar" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={CONDICION_IVA_NONE}>Sin especificar</SelectItem>
                    {CONDICION_IVA_OPTIONS.map((opt) => (
                      <SelectItem key={opt} value={opt}>{opt}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="domicilioFiscal" className="text-sm">Domicilio fiscal</Label>
                <Input
                  id="domicilioFiscal"
                  value={domicilioFiscal}
                  onChange={(e) => setDomicilioFiscal(e.target.value)}
                  placeholder="Av. Principal 123, Córdoba"
                  disabled={!allowEdit}
                />
              </div>
              <div>
                <Label htmlFor="ingresosBrutos" className="text-sm">Ingresos brutos</Label>
                <Input
                  id="ingresosBrutos"
                  value={ingresosBrutos}
                  onChange={(e) => setIngresosBrutos(e.target.value)}
                  placeholder="902-123456-7"
                  disabled={!allowEdit}
                />
              </div>
              <div>
                <Label htmlFor="inicioActividades" className="text-sm">Inicio de actividades</Label>
                <Input
                  id="inicioActividades"
                  value={inicioActividades}
                  onChange={(e) => setInicioActividades(e.target.value)}
                  placeholder="01/2020"
                  disabled={!allowEdit}
                />
              </div>
              <div>
                <Label htmlFor="cbuAlias" className="text-sm">CBU o alias</Label>
                <Input
                  id="cbuAlias"
                  value={cbuAlias}
                  onChange={(e) => setCbuAlias(e.target.value)}
                  placeholder="mi.alias.mp"
                  disabled={!allowEdit}
                />
                <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                  Se muestra en el remito para pagos por transferencia
                </p>
              </div>
              <div>
                <Label htmlFor="mediosPagoTexto" className="text-sm">Medios de pago aceptados</Label>
                <Input
                  id="mediosPagoTexto"
                  value={mediosPagoTexto}
                  onChange={(e) => setMediosPagoTexto(e.target.value)}
                  placeholder="Efectivo, transferencia, tarjeta"
                  disabled={!allowEdit}
                />
              </div>
              <div>
                <Label htmlFor="plazoPagoDias" className="text-sm">Plazo de pago (días)</Label>
                <Input
                  id="plazoPagoDias"
                  type="number"
                  min="0"
                  value={plazoPagoDias}
                  onChange={(e) => setPlazoPagoDias(e.target.value)}
                  placeholder="Ej: 30"
                  disabled={!allowEdit}
                />
                <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                  Si se completa, el remito muestra la fecha de vencimiento calculada desde la emisión
                </p>
              </div>
            </CardContent>
          </Card>
          </>
        )}
      </TabsContent>

      <TabsContent value="comprobantes" forceMount className={PANEL_CLASS}>
        {sinDatos ?? (
          <>
          <Card {...ancla("presupuestos")}>
            <CardHeader className="p-4 sm:p-6">
              <CardTitle className="text-base sm:text-lg">Presupuestos</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Valores por defecto al crear nuevos presupuestos.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 sm:p-6 pt-0 space-y-4">
              <div>
                <Label htmlFor="ivaPorcentaje" className="text-sm">IVA (%)</Label>
                <Select value={ivaPorcentaje} onValueChange={setIvaPorcentaje} disabled={!allowEdit}>
                  <SelectTrigger id="ivaPorcentaje">
                    <SelectValue placeholder="Seleccionar IVA" />
                  </SelectTrigger>
                  <SelectContent>
                    {getCountryConfig(pais).ivaOptions.map((opt) => (
                      <SelectItem key={opt} value={String(opt)}>
                        {opt === 0 ? "0% (Sin IVA)" : `${opt}%`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                  Se aplicará por defecto en los nuevos presupuestos
                </p>
              </div>
              <div>
                <Label htmlFor="cotizacionValidezDias" className="text-sm">Validez por defecto (días)</Label>
                <Input
                  id="cotizacionValidezDias"
                  type="number"
                  min="1"
                  value={cotizacionValidezDias}
                  onChange={(e) => setCotizacionValidezDias(e.target.value)}
                  placeholder="30"
                  disabled={!allowEdit}
                />
                <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                  Días de validez que se asignan automáticamente
                </p>
              </div>
              <div>
                <Label htmlFor="cotizacionTerminos" className="text-sm">Términos y condiciones</Label>
                <Textarea
                  id="cotizacionTerminos"
                  value={cotizacionTerminos}
                  onChange={(e) => setCotizacionTerminos(e.target.value)}
                  placeholder="Ej: Los precios no incluyen repuestos adicionales. Garantía de 30 días sobre mano de obra..."
                  rows={4}
                  disabled={!allowEdit}
                />
                <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                  Se incluirán por defecto en los nuevos presupuestos y PDFs
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t">
                <div>
                  <Label htmlFor="garantiaDiasDefault" className="text-sm">Garantía por defecto (días)</Label>
                  <Input
                    id="garantiaDiasDefault"
                    type="number"
                    min="0"
                    value={garantiaDiasDefault}
                    onChange={(e) => setGarantiaDiasDefault(e.target.value)}
                    placeholder="30"
                    disabled={!allowEdit}
                  />
                </div>
                <div>
                  <Label htmlFor="anticipoPorcentajeDefault" className="text-sm">Anticipo por defecto (%)</Label>
                  <Input
                    id="anticipoPorcentajeDefault"
                    type="number"
                    min="0"
                    max="100"
                    value={anticipoPorcentajeDefault}
                    onChange={(e) => setAnticipoPorcentajeDefault(e.target.value)}
                    placeholder="50"
                    disabled={!allowEdit}
                  />
                </div>
                <div>
                  <Label htmlFor="politicaAbandonoDiasDefault" className="text-sm">Plazo de retiro (días)</Label>
                  <Input
                    id="politicaAbandonoDiasDefault"
                    type="number"
                    min="0"
                    value={politicaAbandonoDiasDefault}
                    onChange={(e) => setPoliticaAbandonoDiasDefault(e.target.value)}
                    placeholder="60"
                    disabled={!allowEdit}
                  />
                </div>
                <p className="text-xs sm:text-sm text-muted-foreground sm:col-span-3 mt-1">
                  Defaults técnicos sugeridos al crear nuevos presupuestos.
                </p>
              </div>
            </CardContent>
          </Card>

          {tarjetaAparte(
            "garantias",
            "la configuración de garantías",
            fetchGarantiasConfig,
            <GarantiasConfig valor={garantiasConfig} onChange={setGarantiasConfig} allowEdit={allowEdit} />
          )}

          {tarjetaAparte(
            "danos",
            "la configuración del estado físico",
            fetchDanosConfig,
            <DanosConfig obligatorio={danosObligatorio} onChange={setDanosObligatorio} allowEdit={allowEdit} />
          )}

          <Card {...ancla("recepcion")}>
            <CardHeader className="p-4 sm:p-6">
              <CardTitle className="text-base sm:text-lg">Comprobante de recepción</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Términos y condiciones que aparecen en el comprobante PDF al recibir {te.un}.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 sm:p-6 pt-0 space-y-4">
              <div>
                <Label htmlFor="ordenFormatoPapel" className="text-sm">Tamaño de hoja para las órdenes</Label>
                {/* <select> nativo a propósito: un Select de Radix devuelve valor vacío si se lo
                    setea con el dropdown cerrado y blanquea el campo. Se guarda con el resto del form. */}
                <select
                  id="ordenFormatoPapel"
                  value={ordenFormatoPapel}
                  onChange={(e) => setOrdenFormatoPapel(normalizeOrdenPapel(e.target.value))}
                  disabled={!allowEdit}
                  className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {ORDEN_PAPEL_OPCIONES.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                  Con A4 en 2 hojas, la orden de ingreso sale en una hoja para el cliente, con los términos completos en letra grande, y otra para el taller, con el código de acceso. Imprimila en una sola cara. En A4 de una hoja entran 6 renglones de términos.
                </p>
                <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                  A6 es un cuarto de una hoja A4. Con A5 y A6 la orden sale en una sola columna y con letra más grande, y la orden de ingreso suma una segunda página, la copia para el local, con el código de acceso del equipo. Igual podés elegir otro tamaño cada vez que imprimís.
                </p>
              </div>
              <div>
                <Label htmlFor="recepcionTerminos" className="text-sm">Términos y condiciones</Label>
                <Textarea
                  id="recepcionTerminos"
                  value={recepcionTerminos}
                  onChange={(e) => setRecepcionTerminos(e.target.value)}
                  placeholder={`1. Conservá este comprobante para retirar tu ${te.equipo}. El plazo de retiro es de 30 días.\n2. ${sinResponsabilidad}\n3. Al firmar, el cliente declara haber revisado el estado ${te.del} al momento de la entrega.\n4. El presupuesto puede variar según el diagnóstico final.`}
                  rows={5}
                  disabled={!allowEdit}
                />
                <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                  Escribí cada término en una línea separada. Si lo dejás vacío, se usan los términos por defecto.
                </p>
              </div>
            </CardContent>
          </Card>

          <Card {...ancla("termico")}>
            <CardHeader className="p-4 sm:p-6">
              <CardTitle className="text-base sm:text-lg">Comprobante térmico (impresora)</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Términos y condiciones que se imprimen al pie del ticket térmico de la orden de servicio.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 sm:p-6 pt-0 space-y-4">
              <div>
                <Label htmlFor="comprobanteTerminos" className="text-sm">Términos y condiciones</Label>
                <Textarea
                  id="comprobanteTerminos"
                  value={comprobanteTerminos}
                  onChange={(e) => setComprobanteTerminos(e.target.value)}
                  placeholder={`1. Conservá este comprobante para retirar tu ${te.equipo}.\n2. ${sinResponsabilidad}\n3. El presupuesto puede variar según el diagnóstico.\n4. Pasados 60 días sin retirar, se considera abandono.`}
                  rows={5}
                  disabled={!allowEdit}
                />
                <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                  Se imprime al final del ticket. Si lo dejás vacío, no aparece ninguna sección de términos.
                </p>
              </div>
            </CardContent>
          </Card>
          </>
        )}
      </TabsContent>

      <TabsContent value="comisiones" forceMount className={PANEL_CLASS}>
        {/* Se guarda por separado (botón propio), por eso esta pestaña no tiene la barra de guardado */}
        <div {...ancla("comisiones")}>
          <ComisionesConfig allowEdit={allowEdit} />
        </div>
      </TabsContent>

      <TabsContent value="moneda" forceMount className={PANEL_CLASS}>
        {/* Se guarda por separado (botón propio), por eso esta pestaña no tiene la barra de guardado */}
        <div {...ancla("moneda")}>
          <MonedaConfig allowEdit={allowEdit} />
        </div>
      </TabsContent>

      <TabsContent value="avisos" forceMount className={PANEL_CLASS}>
        {/* Se guarda por separado (botón propio), por eso esta pestaña no tiene la barra de guardado */}
        <div {...ancla("avisos")}>
          <NotificationSettings allowEdit={allowEdit} />
        </div>
      </TabsContent>

      <TabsContent value="seguridad" forceMount className="space-y-4 sm:space-y-6">
        <div {...ancla("seguridad")}>{seguridad}</div>
      </TabsContent>

      {/* Barra de guardado: queda pegada abajo para no tener que scrollear hasta el final.
          En mobile se corre por encima de la barra de navegación inferior (fixed, 4rem). */}
      {showSaveBar && (
        <div
          data-testid="config-save-bar"
          className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] lg:bottom-0 z-30 -mx-4 lg:-mx-8 border-t bg-background/95 backdrop-blur-sm px-4 lg:px-8 py-3"
        >
          <div className="flex max-w-2xl flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
            <Button onClick={handleSave} disabled={saving || !allowEdit} className="w-full sm:w-auto">
              <Save className="mr-2 h-4 w-4" />
              {saving ? "Guardando..." : "Guardar cambios"}
            </Button>
            {message && (
              <div
                role={message.type === "error" ? "alert" : "status"}
                className={`min-w-0 flex-1 px-3 sm:px-4 py-2 rounded text-sm ${
                  message.type === "success"
                    ? "bg-success-50 dark:bg-success/15 border border-success-200 dark:border-success/30 text-success-text"
                    : "bg-destructive/10 border border-destructive/30 text-destructive-text"
                }`}
              >
                {message.text}
              </div>
            )}
          </div>
        </div>
      )}
    </Tabs>
  )
}
