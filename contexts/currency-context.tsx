"use client"

import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from "react"
import { useSession } from "next-auth/react"
import {
  formatCurrencyValue,
  CURRENCIES,
  DEFAULT_CURRENCY,
  type CurrencyCode,
} from "@/lib/currency"
import {
  formatDateValue,
  formatDateTimeValue,
  DEFAULT_TIMEZONE,
} from "@/lib/timezone"
import { DEFAULT_COUNTRY, getCountryConfig, type CountryCode } from "@/lib/countries"
import { resolveTerminologia, t as tLookup, type Terminologia } from "@/lib/terminologia"
import { ORDEN_PAPEL_DEFAULT, normalizeOrdenPapel, type OrdenPapel } from "@/lib/orden-papel"

interface CurrencyContextType {
  currency: CurrencyCode
  timezone: string
  pais: CountryCode
  organizationName: string
  terminologia: Terminologia
  /** Rubro de la org (id del pack de lib/rubros), null si el servidor no lo informa. */
  rubro: string | null
  /** La org tiene la agenda de turnos prendida. */
  moduloAgenda: boolean
  /** Hoja en la que la organización imprime las órdenes (A4 si el servidor no la informa). */
  ordenFormatoPapel: OrdenPapel
  /** La organización exige marcar el estado físico al recibir un equipo (false si el servidor no lo informa). */
  danosRecepcionObligatorio: boolean
  /** La organización cuenta como ingreso solo los servicios (false si el servidor no lo informa). */
  ingresosSoloServicios: boolean
  /** Tiene sentido cargar la tasa de IVA por producto (false si el servidor no lo informa). */
  ivaPorProductoVisible: boolean
  /** Tasa de IVA efectiva del negocio (null si el servidor no la informa). */
  ivaTasaNegocio: number | null
  /** Tasas de IVA que usa el negocio, para el selector de cada producto (null si el servidor no las informa). */
  ivaTasasNegocio: number[] | null
  formatPrice: (amount: number | string | null | undefined) => string
  formatDate: (date: Date | string | null | undefined) => string
  formatDateTime: (date: Date | string | null | undefined) => string
  /** Re-reads /api/configuracion/operativa (e.g. after the rubro changed the vocabulary). */
  refreshConfig: () => void
}

const CurrencyContext = createContext<CurrencyContextType>({
  currency: DEFAULT_CURRENCY,
  timezone: DEFAULT_TIMEZONE,
  pais: DEFAULT_COUNTRY,
  organizationName: "",
  terminologia: resolveTerminologia(null),
  rubro: null,
  moduloAgenda: false,
  ordenFormatoPapel: ORDEN_PAPEL_DEFAULT,
  danosRecepcionObligatorio: false,
  ingresosSoloServicios: false,
  ivaPorProductoVisible: false,
  ivaTasaNegocio: null,
  ivaTasasNegocio: null,
  formatPrice: (amount) => formatCurrencyValue(amount, DEFAULT_CURRENCY),
  formatDate: (date) => formatDateValue(date, DEFAULT_TIMEZONE),
  formatDateTime: (date) => formatDateTimeValue(date, DEFAULT_TIMEZONE),
  refreshConfig: () => {},
})

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const { data: session } = useSession()
  const [currency, setCurrency] = useState<CurrencyCode>(DEFAULT_CURRENCY)
  const [timezone, setTimezone] = useState<string>(DEFAULT_TIMEZONE)
  const [pais, setPais] = useState<CountryCode>(DEFAULT_COUNTRY)
  const [organizationName, setOrganizationName] = useState<string>("")
  const [terminologia, setTerminologia] = useState<Terminologia>(resolveTerminologia(null))
  const [rubro, setRubro] = useState<string | null>(null)
  const [moduloAgenda, setModuloAgenda] = useState(false)
  const [ordenFormatoPapel, setOrdenFormatoPapel] = useState<OrdenPapel>(ORDEN_PAPEL_DEFAULT)
  const [danosRecepcionObligatorio, setDanosRecepcionObligatorio] = useState(false)
  const [ingresosSoloServicios, setIngresosSoloServicios] = useState(false)
  const [ivaPorProductoVisible, setIvaPorProductoVisible] = useState(false)
  const [ivaTasaNegocio, setIvaTasaNegocio] = useState<number | null>(null)
  const [ivaTasasNegocio, setIvaTasasNegocio] = useState<number[] | null>(null)
  const [configVersion, setConfigVersion] = useState(0)
  const refreshConfig = useCallback(() => setConfigVersion((v) => v + 1), [])

  useEffect(() => {
    if (!session?.user?.organizationId) return
    const controller = new AbortController()

    const fetchConfig = async () => {
      try {
        // /api/configuracion/operativa la puede leer cualquier rol. Con
        // /api/configuracion (solo ADMIN) los demás recibían 403 y quedaban con
        // ARS y hora de Buenos Aires aunque la org fuera de otro país.
        const res = await fetch("/api/configuracion/operativa", { signal: controller.signal })
        if (!res.ok) return
        const contentType = res.headers.get("content-type") || ""
        if (!contentType.includes("application/json")) return
        const data = await res.json()
        if (data.moneda && data.moneda in CURRENCIES) {
          setCurrency(data.moneda as CurrencyCode)
        }
        if (data.zonaHoraria) {
          setTimezone(data.zonaHoraria)
        }
        if (data.pais) {
          setPais(data.pais as CountryCode)
        }
        if (data.nombreEmpresa) {
          setOrganizationName(data.nombreEmpresa)
        }
        if (data.terminologia) {
          setTerminologia(data.terminologia as Terminologia)
        }
        setRubro(typeof data.rubro === "string" ? data.rubro : null)
        setModuloAgenda(data.moduloAgenda === true)
        setOrdenFormatoPapel(normalizeOrdenPapel(data.ordenFormatoPapel))
        setDanosRecepcionObligatorio(data.danosRecepcionObligatorio === true)
        setIngresosSoloServicios(data.ingresosSoloServicios === true)
        setIvaPorProductoVisible(data.ivaPorProductoVisible === true)
        setIvaTasaNegocio(typeof data.ivaTasaNegocio === "number" ? data.ivaTasaNegocio : null)
        setIvaTasasNegocio(
          Array.isArray(data.ivaTasasNegocio) && data.ivaTasasNegocio.every((t: unknown) => typeof t === "number")
            ? data.ivaTasasNegocio
            : null
        )
      } catch (error) {
        if (controller.signal.aborted) return
        if (error instanceof SyntaxError) return
        console.error("Error fetching config:", error)
      }
    }

    fetchConfig()
    return () => controller.abort()
  }, [session?.user?.organizationId, configVersion])

  const formatPrice = useCallback(
    (amount: number | string | null | undefined) => {
      return formatCurrencyValue(amount, currency)
    },
    [currency]
  )

  const locale = getCountryConfig(pais).locale

  const formatDate = useCallback(
    (date: Date | string | null | undefined) => {
      return formatDateValue(date, timezone, locale)
    },
    [timezone, locale]
  )

  const formatDateTime = useCallback(
    (date: Date | string | null | undefined) => {
      return formatDateTimeValue(date, timezone, locale)
    },
    [timezone, locale]
  )

  return (
    <CurrencyContext.Provider value={{ currency, timezone, pais, organizationName, terminologia, rubro, moduloAgenda, ordenFormatoPapel, danosRecepcionObligatorio, ingresosSoloServicios, ivaPorProductoVisible, ivaTasaNegocio, ivaTasasNegocio, formatPrice, formatDate, formatDateTime, refreshConfig }}>
      {children}
    </CurrencyContext.Provider>
  )
}

export function useCurrency() {
  return useContext(CurrencyContext)
}

export function useTerminologia() {
  const { terminologia } = useContext(CurrencyContext)
  return (key: string) => tLookup(terminologia, key)
}
