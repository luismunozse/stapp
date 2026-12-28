/**
 * Lo que va debajo de los productos en el comprobante de una venta: cómo se
 * llega al total, qué se pagó y qué falta. Lo comparten el PDF (A4 y ticket) y
 * la imagen que se manda por WhatsApp, para que los tres digan lo mismo que la
 * pantalla. Los datos son los de `formatVenta`.
 */
import { lineasIva } from "./lineas-iva"
import { METODO_LABELS } from "./metodo-pago-labels"
import type { IvaPorTasa } from "./totales"

export interface VentaParaCierre {
  subtotal: number
  descuento: number
  total: number
  metodoPago: string
  estado?: string | null
  ivaRegimen?: string | null
  ivaTasa?: number | null
  ivaMonto?: number | null
  ivaPorTasa?: IvaPorTasa[] | null
  redondeoMonto?: number | null
  pagos?: ReadonlyArray<{ metodoPago: string; monto: number }> | null
  saldoPendiente?: number | null
}

/** `monto` lleva su signo: un descuento viene en negativo. */
export interface FilaCierre {
  label: string
  monto: number
}

export interface CierreComprobante {
  anulada: boolean
  /** Filas anteriores al total; sumadas dan el total. */
  sumas: FilaCierre[]
  /** IVA contenido en el total: se informa, no se suma. */
  ivaIncluido: FilaCierre[]
  /** Cómo se pagó, en pocas palabras; null si la venta está anulada. */
  pago: string | null
  /** Detalle de lo pagado; vacío si se pagó todo con un solo medio. */
  pagos: FilaCierre[]
  /** Lo que falta pagar, o null si no se debe nada. */
  saldo: number | null
}

const redondear = (n: number) => Math.round(n * 100) / 100

const nombreMetodo = (metodo: string) => METODO_LABELS[metodo] || metodo

function filasIva(venta: VentaParaCierre): FilaCierre[] {
  const monto = Number(venta.ivaMonto) || 0
  if (monto <= 0) return []
  if (venta.ivaPorTasa?.length) return lineasIva(venta.ivaPorTasa)
  const tasa = venta.ivaTasa ? ` (${String(venta.ivaTasa).replace(".", ",")}%)` : ""
  return [{ label: `IVA${tasa}`, monto }]
}

export function cierreComprobante(venta: VentaParaCierre): CierreComprobante {
  const anulada = venta.estado === "ANULADA"
  const iva = filasIva(venta)

  const sumas: FilaCierre[] = [{ label: "Subtotal", monto: venta.subtotal }]
  if (venta.descuento > 0) sumas.push({ label: "Descuento", monto: -venta.descuento })
  if (venta.ivaRegimen === "ADITIVO") sumas.push(...iva)
  if (venta.redondeoMonto) sumas.push({ label: "Redondeo", monto: venta.redondeoMonto })

  const ivaIncluido =
    venta.ivaRegimen === "INCLUIDO"
      ? iva.map((f) => ({ ...f, label: f.label.replace(/^IVA/, "IVA incluido") }))
      : []

  if (anulada) return { anulada, sumas, ivaIncluido, pago: null, pagos: [], saldo: null }

  const cobros = venta.pagos ?? []
  const saldo = redondear(Number(venta.saldoPendiente) || 0)
  const debe = saldo > 0

  const pagos: FilaCierre[] = []
  if (debe || cobros.length > 1) {
    pagos.push(...cobros.map((p) => ({ label: `Pagado (${nombreMetodo(p.metodoPago)})`, monto: p.monto })))
  }
  if (debe) {
    // Una devolución de una venta fiada baja la deuda sin que entre plata.
    const devuelto = redondear(venta.total - cobros.reduce((s, p) => s + p.monto, 0) - saldo)
    if (devuelto > 0) pagos.push({ label: "Descontado por devolución", monto: devuelto })
  }

  const pago = debe
    ? cobros.length > 0
      ? "Parcial"
      : "Pendiente"
    : cobros.length > 1
      ? "Varios medios"
      : nombreMetodo(cobros[0]?.metodoPago ?? venta.metodoPago)

  return { anulada, sumas, ivaIncluido, pago, pagos, saldo: debe ? saldo : null }
}
