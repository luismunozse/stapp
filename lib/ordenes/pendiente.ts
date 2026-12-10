/**
 * Pendiente de cobro de una orden: lo facturado (costo final menos el
 * descuento de cobro) menos lo cobrado y menos lo que bajaron la deuda las
 * notas de crédito activas.
 *
 * Espejo TS de `pendiente_orden()` (migración 360). Devuelve el valor crudo,
 * sin redondear ni recortar en 0: cada consumidor sigue redondeando o
 * recortando como lo hacía antes de existir este helper.
 */
export interface MontosPendienteOrden {
  costoFinal: number
  descuentoCobro: number
  totalCobrado: number
  aplicadoNotasCredito: number
}

export function pendienteOrden(m: MontosPendienteOrden): number {
  return m.costoFinal - m.descuentoCobro - m.totalCobrado - m.aplicadoNotasCredito
}

/**
 * Lo que `saldar_ordenes_cuenta_corriente` (migración 430) marcó como cobrado
 * en una orden, leído de la respuesta de `cargar_deuda_cuenta_corriente` o
 * `depositar_cuenta_corriente` (`ordenesSaldadas`). Sin la migración da 0.
 */
export function montoSaldadoDeOrden(resultado: unknown, ordenId: string): number {
  const saldadas = (resultado as { ordenesSaldadas?: unknown } | null | undefined)?.ordenesSaldadas
  if (!Array.isArray(saldadas)) return 0
  const total = saldadas.reduce((suma: number, s: any) => {
    if (s?.ordenId !== ordenId) return suma
    return suma + (Number(s.monto) || 0)
  }, 0)
  return Math.round(total * 100) / 100
}

/**
 * Embed de PostgREST que trae lo que necesita `aplicadoNotasCreditoDeOrden`.
 * Va en la misma query que ya lee la orden: sin un SELECT aparte.
 */
export const NOTAS_CREDITO_APLICADO_EMBED = "notas_credito (monto_aplicado_deuda, anulada)"

interface NotaCreditoAplicada {
  monto_aplicado_deuda: string | number | null
  anulada: boolean | null
}

/**
 * Lo que bajaron la deuda las NC activas de una fila de `ordenes_servicio`
 * leída con `NOTAS_CREDITO_APLICADO_EMBED`. Sin el embed da 0.
 */
export function aplicadoNotasCreditoDeOrden(
  orden: { notas_credito?: ReadonlyArray<NotaCreditoAplicada> | null } | null | undefined
): number {
  const total = (orden?.notas_credito ?? []).reduce((suma, nc) => {
    if (nc.anulada) return suma
    return suma + (Number(nc.monto_aplicado_deuda) || 0)
  }, 0)
  return Math.round(total * 100) / 100
}
