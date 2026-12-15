import { ESTADOS_ORDEN } from "@/lib/ordenes/filtros-url"
import type { EstadoOrden } from "@/types"

/**
 * Estados de la orden que la org puede elegir no avisarle al cliente
 * (organizations.avisos_estado_omitidos, mig. 447). Se guarda la lista de los
 * omitidos: vacía = se avisa en todos, como antes de la 447.
 */
export const ESTADOS_AVISABLES: readonly EstadoOrden[] = ESTADOS_ORDEN

const AVISABLES = new Set<string>(ESTADOS_AVISABLES)

/** Limpia lo que llega de la base o del cliente: solo estados válidos, sin repetidos. */
export function normalizarOmitidos(valor: unknown): EstadoOrden[] {
  if (!Array.isArray(valor)) return []
  return [...new Set(valor.filter((e): e is EstadoOrden => typeof e === "string" && AVISABLES.has(e)))]
}

/**
 * true si este aviso al cliente no se manda: solo aplica al aviso automático de
 * cambio de estado. El presupuesto con monto, la garantía, etc. salen siempre.
 */
export function esAvisoDeEstadoOmitido(
  tipo: string,
  estado: string | null | undefined,
  omitidos: unknown,
): boolean {
  if (tipo !== "CAMBIO_ESTADO" || !estado) return false
  return normalizarOmitidos(omitidos).includes(estado as EstadoOrden)
}
