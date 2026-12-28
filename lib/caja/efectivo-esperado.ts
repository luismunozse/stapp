import { round2 } from "@/lib/ventas/totales"

/**
 * Efectivo que tendría que haber en el cajón: lo que compara el arqueo al cerrar. Lo usan el
 * cierre (servidor y diálogo) y el asistente. No importa nada de servidor.
 */
export function efectivoEsperado(
  saldoInicial: number,
  totales: { totalIngresosEfectivo: number; totalEgresosEfectivo: number }
): number {
  return round2(saldoInicial + totales.totalIngresosEfectivo - totales.totalEgresosEfectivo)
}
