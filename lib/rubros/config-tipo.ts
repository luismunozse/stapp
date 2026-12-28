import type { TipoDispositivoConfig } from "@/types"
import { DEFAULT_TIPO_CONFIG, FALLBACK_CONFIG } from "@/lib/tipos-dispositivo-defaults"
import { getRubro, RUBROS } from "./index"

const POR_CODIGO = new Map<string, TipoDispositivoConfig>(
  RUBROS.flatMap((rubro) => rubro.tipos.map((tipo) => [tipo.codigo, tipo.config] as const))
)

interface TipoConConfig {
  codigo: string
  config?: TipoDispositivoConfig | null
}

/**
 * Configuración de un tipo ya elegido. Si el negocio no la tiene (la lista
 * todavía carga, el tipo está desactivado o se guardó vacío) va la del rubro
 * que define ese código; así una orden vieja de "AUTO" sigue mostrando la
 * patente y nunca se pide un PIN de más.
 */
export function configDeTipo(codigo: string, tipos: TipoConConfig[]): TipoDispositivoConfig {
  const propia = tipos.find((t) => t.codigo === codigo)?.config
  if (propia && Object.keys(propia).length > 0) return propia
  return POR_CODIGO.get(codigo) ?? FALLBACK_CONFIG
}

/**
 * Configuración con la que nace un tipo creado por el negocio. Fuera de
 * electrónica lleva los datos que se piden en su rubro (la patente, el número
 * de cuadro) y arranca sin fallas ni accesorios: los de una computadora no le
 * sirven a un cuatriciclo.
 */
export function configTipoNuevo(rubro: string | null | undefined): TipoDispositivoConfig {
  const pack = getRubro(rubro)
  if (pack.id === "electronica") return DEFAULT_TIPO_CONFIG as TipoDispositivoConfig
  return {
    campos: pack.tipos[0]?.config.campos ?? FALLBACK_CONFIG.campos,
    camposExtra: [],
    accesorios: [],
    problemasComunes: [],
    marcas: [],
  }
}
