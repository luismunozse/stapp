import { supabaseAdmin } from "@/lib/supabase"
import { getCountryConfig, getIvaGeneral } from "@/lib/countries"
import { tipoEmisionOrganizacion } from "@/lib/facturacion/tipo-emision"

export const IVA_NO_ADMITIDO = "Tasa de IVA no admitida"

export const IVA_SIN_TASAS = "Elegí al menos una tasa de IVA"
export const IVA_POR_DEFECTO_NO_MARCADA = "La tasa por defecto tiene que estar entre las que usás"

/**
 * Tasas de IVA que usa el negocio (`organizations.iva_tasas`), en el orden del
 * país. Sin elección (NULL), o si ninguna de las elegidas es del país, son
 * todas las del país.
 */
export function tasasIvaDelNegocio(org: { pais?: string | null; iva_tasas?: unknown } | null | undefined): number[] {
  const delPais = getCountryConfig(org?.pais).ivaOptions
  if (!Array.isArray(org?.iva_tasas)) return delPais
  const elegidas = new Set(org.iva_tasas.map(Number))
  const tasas = delPais.filter((t) => elegidas.has(t))
  return tasas.length > 0 ? tasas : delPais
}

/**
 * Valida la elección de Configuración: al menos una tasa, todas del país y la
 * de por defecto entre las marcadas. Devuelve el mensaje de error, o null.
 */
export function validarTasasNegocio(pais: string | null | undefined, tasas: number[], porDefecto: number): string | null {
  if (tasas.length === 0) return IVA_SIN_TASAS
  const delPais = getCountryConfig(pais).ivaOptions
  if (tasas.some((t) => !delPais.includes(t))) return IVA_NO_ADMITIDO
  if (!tasas.includes(porDefecto)) return IVA_POR_DEFECTO_NO_MARCADA
  return null
}

/** Tasas de IVA admitidas en un producto: las que usa el negocio. */
export async function tasasIvaOrganizacion(organizationId: string): Promise<number[]> {
  const { data: org, error } = await supabaseAdmin
    .from("organizations")
    .select("pais, iva_tasas")
    .eq("id", organizationId)
    .single()
  if (!error) return tasasIvaDelNegocio(org)
  // Sin la migración 452 la columna no existe: quedan las del país.
  const { data: soloPais } = await supabaseAdmin
    .from("organizations")
    .select("pais")
    .eq("id", organizationId)
    .single()
  return getCountryConfig(soloPais?.pais).ivaOptions
}

/**
 * Valida la tasa de un producto contra las tasas ya leídas (`tasasIvaOrganizacion`).
 * `null` (usa la del negocio) y `undefined` (no se toca) siempre sirven.
 * Devuelve el mensaje de error, o null si la tasa sirve.
 */
export function validarTasaIva(opciones: number[], ivaTasa: number | null | undefined): string | null {
  if (ivaTasa === null || ivaTasa === undefined) return null
  return opciones.includes(ivaTasa) ? null : IVA_NO_ADMITIDO
}

/**
 * Valida la tasa de IVA de un producto contra las del país de la organización.
 * Sin tasa que validar no hace consulta. Para varias tasas usá `tasasIvaOrganizacion`
 * una vez y `validarTasaIva` por cada una.
 */
export async function validarTasaIvaProducto(
  organizationId: string,
  ivaTasa: number | null | undefined
): Promise<string | null> {
  if (ivaTasa === null || ivaTasa === undefined) return null
  return validarTasaIva(await tasasIvaOrganizacion(organizationId), ivaTasa)
}

/**
 * Si la carga de la tasa por producto tiene sentido para el negocio: con IVA
 * activo (incluido o aditivo), o con régimen EXENTO pero facturando como
 * Responsable Inscripto (Factura B), porque ahí la tasa igual viaja a ARCA.
 * Un fallo al leer las credenciales cuenta como "sin credenciales".
 */
export async function ivaPorProductoVisible(organizationId: string, ivaRegimen: string | null | undefined): Promise<boolean> {
  if ((ivaRegimen ?? "EXENTO") !== "EXENTO") return true
  return (await tipoEmisionOrganizacion(organizationId)) === "B"
}

/** Tasa efectiva del negocio: la propia o, sin ella, la general del país. */
export function ivaTasaDelNegocio(org: { iva_tasa?: unknown; pais?: string | null }): number {
  return Number(org.iva_tasa ?? getIvaGeneral(org.pais))
}

const pct = (t: number) => `${String(t).replace(".", ",")}%`

/**
 * Valida y guarda las tasas que usa el negocio (Configuración). Sin elección
 * (`tasas` undefined) no hace nada. No deja quitar una tasa que use un producto
 * activo del negocio. `paisNuevo` y `porDefectoNueva` son lo que trae el mismo
 * guardado; sin ellos valen los del negocio.
 */
export async function guardarTasasNegocio(
  organizationId: string,
  tasas: unknown,
  paisNuevo: string | undefined,
  porDefectoNueva: number | undefined
): Promise<{ error: string; status: number } | null> {
  if (tasas === undefined) return null
  if (!Array.isArray(tasas) || tasas.some((t) => typeof t !== "number" || !Number.isFinite(t))) {
    return { error: IVA_NO_ADMITIDO, status: 400 }
  }
  const { data: org } = await supabaseAdmin
    .from("organizations")
    .select("pais, iva_tasa, iva_tasas")
    .eq("id", organizationId)
    .single()
  const pais = paisNuevo ?? org?.pais
  const porDefecto = porDefectoNueva ?? ivaTasaDelNegocio({ iva_tasa: org?.iva_tasa, pais })
  const elegidas = [...new Set(tasas as number[])]
  const invalida = validarTasasNegocio(pais, elegidas, porDefecto)
  if (invalida) return { error: invalida, status: 400 }

  const quitadas = tasasIvaDelNegocio(org).filter((t) => !elegidas.includes(t))
  const enUso: string[] = []
  for (const t of quitadas) {
    const { count } = await supabaseAdmin
      .from("inventario")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("iva_tasa", t)
      .is("deleted_at", null)
    if (count) enUso.push(`${count} ${count === 1 ? "producto usa" : "productos usan"} ${pct(t)}`)
  }
  if (enUso.length > 0) {
    return { error: `${enUso.join(" y ")}. Cambiales la tasa antes de quitarla.`, status: 409 }
  }

  const ordenadas = getCountryConfig(pais).ivaOptions.filter((t) => elegidas.includes(t))
  const { error } = await supabaseAdmin
    .from("organizations")
    .update({ iva_tasas: ordenadas })
    .eq("id", organizationId)
  if (error) return { error: "No se pudieron guardar las tasas de IVA", status: 500 }
  return null
}
