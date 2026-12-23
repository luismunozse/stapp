import { saldoPendienteVenta } from "@/lib/db-utils"
import { round2 } from "@/lib/ventas/totales"

/**
 * Las cuentas de un conjunto de ventas, en un solo lugar: las usan el resumen y
 * la lista de Ventas y el asistente, para que los tres den el mismo número.
 */

/** Lo que quedó vendido de cada venta: total menos lo devuelto. */
export function totalNetoVenta(v: any): number {
  const devuelto = ((v.devoluciones_venta || []) as any[]).reduce(
    (s, d) => s + (Number(d.monto_devolucion) || 0),
    0
  )
  return Math.max((Number(v.total) || 0) - devuelto, 0)
}

export interface TotalesDeVentas {
  cantidad: number
  total: number
  cobrado: number
  pendiente: number
  anuladas: number
}

/**
 * Cuántas ventas hay, cuánto suman (antes de devoluciones), cuánto se cobró y
 * cuánto falta. Las anuladas solo se cuentan aparte.
 */
export function totalizarVentas(filas: any[]): TotalesDeVentas {
  let cantidad = 0
  let total = 0
  let cobrado = 0
  let pendiente = 0
  let anuladas = 0
  for (const v of filas) {
    if (v.estado === "ANULADA") {
      anuladas++
      continue
    }
    cantidad++
    total += Number(v.total) || 0
    cobrado += Number(v.monto_abonado) || 0
    pendiente += saldoPendienteVenta(v)
  }
  return { cantidad, total: round2(total), cobrado: round2(cobrado), pendiente: round2(pendiente), anuladas }
}
