import { getZonedParts } from "@/lib/timezone"

/** Tope de filas que devuelve una herramienta (spec del asistente con datos). */
export const MAX_FILAS = 20

const METODOS_PAGO: Record<string, string> = {
  EFECTIVO: "Efectivo",
  TRANSFERENCIA: "Transferencia",
  TARJETA: "Tarjeta",
  TARJETA_DEBITO: "Tarjeta de débito",
  TARJETA_CREDITO: "Tarjeta de crédito",
  MERCADOPAGO: "Mercado Pago",
  CUENTA_CORRIENTE: "Cuenta corriente",
  OTRO: "Otro",
}

export function etiquetaMetodoPago(metodo: string | null | undefined): string {
  return METODOS_PAGO[metodo ?? "OTRO"] ?? String(metodo)
}

/** Un embed de PostgREST puede llegar como objeto o como lista de uno. */
export function unoDe<T>(embed: T | T[] | null | undefined): T | null {
  return (Array.isArray(embed) ? embed[0] : embed) ?? null
}

/** "14:05": la hora de un instante en la zona de la organización, siempre en 24 h. */
export function horaLocal(instante: string, zonaHoraria: string): string {
  const { hour, minute } = getZonedParts(new Date(instante), zonaHoraria)
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
}
