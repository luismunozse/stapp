import { dateNumberInTimeZone } from "@/lib/timezone"

/**
 * Un presupuesto vale durante todo el día en que vence, en la zona horaria del taller. Comparar el
 * instante guardado (mediodía UTC) contra ahora lo daba por vencido a las 9 de la mañana.
 */
export function presupuestoVencido(
  fechaVencimiento: string | null | undefined,
  zonaHoraria?: string,
  ahora: Date = new Date(),
): boolean {
  return !!fechaVencimiento && dateNumberInTimeZone(ahora, zonaHoraria) > dateNumberInTimeZone(fechaVencimiento, zonaHoraria)
}
