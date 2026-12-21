import { supabaseAdmin } from "@/lib/supabase"
import { getCountryConfig, getIvaGeneral } from "@/lib/countries"
import { tipoEmisionOrganizacion } from "@/lib/facturacion/tipo-emision"

export const IVA_NO_ADMITIDO = "Tasa de IVA no admitida"

/** Tasas de IVA admitidas en un producto: las del país de la organización. */
export async function tasasIvaOrganizacion(organizationId: string): Promise<number[]> {
  const { data: org } = await supabaseAdmin
    .from("organizations")
    .select("pais")
    .eq("id", organizationId)
    .single()
  return getCountryConfig(org?.pais).ivaOptions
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
