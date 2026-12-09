/**
 * Cuándo toca mandar el recordatorio de retiro de una orden REPARADO.
 *
 * Antes salía todos los días sin tope: un equipo abandonado tres meses juntaba
 * noventa mensajes al mismo cliente. Ahora son como mucho TRES, espaciados:
 *  1. al cumplirse `dias_recordatorio` (lo decide el cron al elegir la orden);
 *  2. a los 7 días del primero;
 *  3. a los 15 días del primero.
 *
 * No hay columna para esto: se cuenta sobre los `notification_logs` de tipo
 * RECORDATORIO_RETIRO que ya tiene la orden. Función pura, para testearla.
 */
import { diaCalendario, diasEntre } from "@/lib/garantias/estado"

export const MAX_RECORDATORIOS_RETIRO = 3

/** Días desde el PRIMER recordatorio para el segundo y el tercero. */
export const DIAS_DESDE_PRIMER_RECORDATORIO = [7, 15] as const

/**
 * Tope de días con intento (salga o falle). Sin esto, un teléfono inválido
 * reintentaba todos los días para siempre porque nunca llega a contar tres.
 */
export const MAX_DIAS_CON_INTENTO_RETIRO = 6

export interface LogRecordatorio {
  estado: string
  created_at: string
}

/** Un recordatorio "hecho": salió, o quedó el link para que el taller lo mande. */
const cuenta = (estado: string) => estado === "ENVIADO" || estado === "PENDIENTE"

export function tocaRecordatorioRetiro(logs: LogRecordatorio[], hoy: string, zonaHoraria: string): boolean {
  const diasConIntento = new Set<string>()
  const diasHechos = new Set<string>()
  for (const log of logs) {
    const dia = diaCalendario(log.created_at, zonaHoraria)
    diasConIntento.add(dia)
    // Email y WhatsApp del mismo día son UN recordatorio.
    if (cuenta(log.estado)) diasHechos.add(dia)
  }

  // Un intento por día, haya salido o no: la corrida de la hora siguiente no repite.
  if (diasConIntento.has(hoy)) return false
  if (diasHechos.size >= MAX_RECORDATORIOS_RETIRO) return false
  if (diasConIntento.size >= MAX_DIAS_CON_INTENTO_RETIRO) return false
  if (diasHechos.size === 0) return true

  const primero = [...diasHechos].sort()[0]
  return diasEntre(primero, hoy) >= DIAS_DESDE_PRIMER_RECORDATORIO[diasHechos.size - 1]
}
