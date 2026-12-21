import { supabaseAdmin } from "@/lib/supabase"
import { getCountryConfig, getIvaGeneral } from "@/lib/countries"
import { tipoEmisionOrganizacion } from "@/lib/facturacion/tipo-emision"

export const IVA_NO_ADMITIDO = "Tasa de IVA no admitida"

/**
 * Valida la tasa de IVA de un producto contra las del país de la organización.
 * `null` (usa la del negocio) y `undefined` (no se toca) no necesitan consulta.
 * Devuelve el mensaje de error, o null si la tasa sirve.
 */
export async function validarTasaIvaProducto(
  organizationId: string,
  ivaTasa: number | null | undefined
): Promise<string | null> {
  if (ivaTasa === null || ivaTasa === undefined) return null
  const { data: org } = await supabaseAdmin
    .from("organizations")
    .select("pais")
    .eq("id", organizationId)
    .single()
  return getCountryConfig(org?.pais).ivaOptions.includes(ivaTasa) ? null : IVA_NO_ADMITIDO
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
