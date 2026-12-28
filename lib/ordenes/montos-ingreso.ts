/**
 * Los tres montos de la hoja de ingreso de una orden (total, pagado, saldo).
 * Los comparten la A4, la de dos hojas, la A5/A6 y el PDF que recibe el
 * cliente: una hoja reimpresa después de un pago tiene que decir lo mismo que
 * la ficha de la orden.
 *
 * El costo final sale recién cuando el seguimiento también lo muestra (equipo
 * listo para retirar); antes todavía puede cambiar, así que el saldo se calcula
 * sobre el presupuesto y es estimado.
 */
import { ESTADOS_PAGO_INFORMADO, redondearMonto } from "./pagos-informados"
import { pendienteOrden } from "./pendiente"

export interface OrdenParaMontos {
  estado?: string | null
  presupuesto?: number | null
  costoFinal?: number | null
  descuentoCobro?: number | null
  totalCobrado?: number | null
  aplicadoNotasCredito?: number | null
  sena?: number | null
  metodoPagoSena?: string | null
}

export interface MontosIngreso {
  /** true: `total` es el total final con el descuento ya restado; false: es el presupuesto. */
  final: boolean
  total: number
  /** Lo que ya no se debe: pagos y, con el total final, notas de crédito. */
  cobrado: number
  /** Cómo nombrar a `cobrado` para que la cuenta se entienda. */
  etiquetaCobrado: string
  /** Nunca negativo. */
  saldo: number
}

export function montosIngreso(orden: OrdenParaMontos): MontosIngreso {
  const sena = Number(orden.sena) || 0
  const cobrado = Math.max(Number(orden.totalCobrado) || 0, sena)
  const costoFinal = Number(orden.costoFinal) || 0
  const descuento = Number(orden.descuentoCobro) || 0
  const presupuesto = Number(orden.presupuesto) || 0
  const final = costoFinal > 0 && ESTADOS_PAGO_INFORMADO.includes((orden.estado ?? "").toUpperCase())

  const notaCredito = final ? Number(orden.aplicadoNotasCredito) || 0 : 0

  const saldo = final
    ? pendienteOrden({ costoFinal, descuentoCobro: descuento, totalCobrado: cobrado, aplicadoNotasCredito: notaCredito })
    : presupuesto - cobrado

  return {
    final,
    total: final ? costoFinal - descuento : presupuesto,
    cobrado: redondearMonto(cobrado + notaCredito),
    etiquetaCobrado:
      notaCredito > 0
        ? "Pagado + nota de crédito"
        : cobrado > sena
          ? "Pagado"
          : `Seña abonada${orden.metodoPagoSena ? ` · ${orden.metodoPagoSena}` : ""}`,
    saldo: Math.max(redondearMonto(saldo), 0),
  }
}
