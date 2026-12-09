/**
 * Armado de los pedidos de /superadmin/suscripciones (funciones puras, para test).
 */
import { DEFAULT_TIMEZONE, dayRangeUtc } from "@/lib/timezone"

/**
 * Fecha de fin personalizada ("YYYY-MM-DD") → instante ISO del FINAL de ese día
 * en Argentina. `new Date("2026-12-31").toISOString()` es medianoche UTC: las
 * 21:00 del 30 en Argentina, así que la suscripción perdía el último día.
 */
export function finDeDiaPersonalizado(fecha: string, timeZone: string = DEFAULT_TIMEZONE): string {
  return dayRangeUtc(fecha, timeZone).hasta
}

export const CAMPOS_LIMITE = [
  "limite_ordenes",
  "limite_tecnicos",
  "limite_clientes",
  "limite_storage_mb",
] as const
export type CampoLimite = (typeof CAMPOS_LIMITE)[number]

export type LimitesForm = Record<CampoLimite, string> & { motivo: string }

/**
 * Cuerpo del POST de límites personalizados.
 *
 * Con `vaciosBorran` (el formulario mostró los overrides vigentes) un campo
 * vacío viaja como `null` y borra ese override: es lo que promete el diálogo
 * ("Dejar vacío para usar los del plan"). Antes los vacíos no se mandaban, el
 * override viejo seguía vigente y la pantalla decía "Límites actualizados".
 * Sin `vaciosBorran` (no se pudieron leer los vigentes) los vacíos se omiten
 * para no borrar a ciegas.
 */
export function cuerpoLimites(
  organizationId: string,
  form: LimitesForm,
  vaciosBorran: boolean
): Record<string, unknown> {
  const body: Record<string, unknown> = { organizationId }
  for (const campo of CAMPOS_LIMITE) {
    const texto = form[campo].trim()
    const numero = parseInt(texto, 10)
    if (texto !== "" && Number.isFinite(numero)) body[campo] = numero
    else if (vaciosBorran) body[campo] = null
  }
  if (form.motivo) body.motivo = form.motivo
  return body
}

/** Overrides vigentes (respuesta de la API) → valores del formulario. */
export function limitesAFormulario(
  overrides: Partial<Record<CampoLimite, number | null>> & { motivo?: string | null } | null | undefined
): LimitesForm {
  const texto = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v))
  return {
    limite_ordenes: texto(overrides?.limite_ordenes),
    limite_tecnicos: texto(overrides?.limite_tecnicos),
    limite_clientes: texto(overrides?.limite_clientes),
    limite_storage_mb: texto(overrides?.limite_storage_mb),
    motivo: overrides?.motivo ?? "",
  }
}
