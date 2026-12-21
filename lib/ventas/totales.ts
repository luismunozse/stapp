/**
 * Totales de una venta: una sola implementación para el POS (navegador) y para
 * POST /api/ventas. No importa nada de servidor.
 *
 * Antes cada lado tenía su fórmula y aplicaban el recargo por método de pago en
 * distinto orden: el POS hacía (precios − descuentos) × factor y el server
 * precios × factor − descuentos. Con un descuento en monto fijo no coincidían:
 * $10.000 con $1.000 de descuento y tarjeta +10% → el POS cobraba $9.900 y el
 * server esperaba $10.000 y rechazaba la venta (o, si era fiada, cargaba $100
 * de más en la cuenta del cliente). También divergían por centavos.
 *
 * Reglas:
 * - El recargo del método se aplica al precio unitario (redondeado a centavos;
 *   es el precio que se guarda en items_venta) y los descuentos en monto se
 *   escalan igual. Así el recargo cae sobre el precio ya descontado, que es lo
 *   que el cajero le dice al cliente.
 * - Orden: descuento por línea → descuento global sobre el neto → IVA según
 *   régimen → redondeo de efectivo.
 * - El método que fija el recargo y si el cobro es en efectivo se deciden sobre
 *   los pagos que se cobran en el momento (monto > 0), los mismos que viajan en
 *   el payload.
 */

export type TipoDescuento = "MONTO" | "PORCENTAJE"
export type IvaRegimen = "EXENTO" | "INCLUIDO" | "ADITIVO"

export interface FiscalConfig {
  regimen: IvaRegimen
  tasa: number // p.ej. 21
  /** Unidad de redondeo de efectivo (0 = sin redondeo). */
  redondeoEfectivo: number
}

export interface DescuentoConfig {
  tipo: TipoDescuento
  valor: number
}

export interface LineaVenta {
  cantidad: number
  /** Precio de lista (sin recargo del método). */
  precioUnitario: number
  tipoDescuento?: TipoDescuento
  /** MONTO: $ off de la línea, a precio de lista. */
  descuento?: number
  /** PORCENTAJE: % sobre el bruto de la línea. */
  porcentajeDescuento?: number
  /** Tasa de IVA de la línea (%). Ausente = la del negocio (`fiscal.tasa`). */
  ivaTasa?: number
}

/** Base, neto e IVA de las líneas que comparten una tasa. */
export interface IvaPorTasa {
  tasa: number
  /** Base post-descuentos de la tasa (Σ de las bases = VentaTotales.base). */
  base: number
  neto: number
  iva: number
}

export interface VentaTotales {
  subtotal: number // bruto (Σ cantidad×precio)
  descuentoItems: number
  descuentoGlobal: number
  descuentoTotal: number
  /** Base post-descuento, pre-IVA y pre-redondeo (= subtotal − descuentoTotal). */
  base: number
  /** Neto sin IVA. EXENTO/ADITIVO: = base. INCLUIDO: base/(1+tasa). */
  neto: number
  iva: number
  /**
   * Desglose por tasa, de mayor a menor, sin grupos de base 0 (salvo una venta
   * toda en 0: un grupo con la tasa del negocio).
   */
  porTasa: IvaPorTasa[]
  /** Ajuste por redondeo de efectivo (0 si no aplica). */
  redondeo: number
  /** Total final cobrado (con IVA aditivo + redondeo aplicados). */
  total: number
}

export interface PagoMonto {
  metodo: string
  monto: number
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/**
 * Reparte un total en centavos enteros proporcionalmente a los pesos. La suma
 * da siempre el total: el resto va al peso mayor (empate => el primero).
 */
export function repartirProporcional(totalCentavos: number, pesos: number[]): number[] {
  const suma = pesos.reduce((a, b) => a + b, 0)
  if (pesos.length === 0 || suma <= 0) return pesos.map(() => 0)
  const partes = pesos.map((p) => Math.floor((totalCentavos * p) / suma))
  let mayor = 0
  pesos.forEach((p, i) => {
    if (p > pesos[mayor]) mayor = i
  })
  partes[mayor] += totalCentavos - partes.reduce((a, b) => a + b, 0)
  return partes
}

/** Factor multiplicador del precio para un método: 1 + %/100. Sin config => 1. */
export function factorRecargo(recargos: Record<string, number>, metodo: string): number {
  return 1 + (recargos[metodo] ?? 0) / 100
}

/**
 * Método que fija el precio de la venta: el pago de mayor monto (empate => el
 * primero). Sin pagos => el fallback.
 */
export function metodoCondicion(pagos: PagoMonto[] | undefined | null, fallback: string): string {
  if (!pagos || pagos.length === 0) return fallback
  let elegido = pagos[0]
  for (const p of pagos) {
    if (p.monto > elegido.monto) elegido = p
  }
  return elegido.metodo
}

/** Pagos que se cobran en el momento: los de monto mayor a cero. */
export function pagosCobrados<T extends PagoMonto>(pagos: T[] | undefined | null): T[] {
  return (pagos ?? []).filter((p) => p.monto > 0)
}

/**
 * El redondeo de efectivo aplica solo si todo lo que se cobra ahora es
 * efectivo. Sin pagos (venta fiada) no hay vuelto que redondear.
 */
export function esCobroEnEfectivo(pagos: PagoMonto[]): boolean {
  return pagos.length > 0 && pagos.every((p) => p.metodo === "EFECTIVO")
}

/**
 * metodo_pago de la cabecera de la venta: el primer pago cobrado. Una venta
 * fiada (a pagar después, sin cobro ahora) queda como CUENTA_CORRIENTE: antes
 * quedaba "EFECTIVO" y así salía en el ticket y en los reportes por método.
 */
export function metodoPagoCabecera(pagos: PagoMonto[] | undefined | null, parcial = false): string {
  const primero = pagosCobrados(pagos)[0]?.metodo
  if (primero) return primero
  return parcial ? "CUENTA_CORRIENTE" : "EFECTIVO"
}

/**
 * Pagos que deciden el precio. Son los que se cobran ahora; si no viene
 * ninguno, una venta que no es a pagar después es el pago total con
 * `metodoPago` (camino viejo, sin array de pagos) y una fiada no cobra nada.
 */
function pagosDeCondicion(
  pagos: PagoMonto[] | undefined | null,
  metodoPago: string,
  parcial: boolean
): PagoMonto[] {
  const cobrados = pagosCobrados(pagos)
  if (cobrados.length > 0) return cobrados
  return parcial ? [] : [{ metodo: metodoPago, monto: 0 }]
}

export interface CondicionCobro {
  /** Método que fija el recargo (el pago de mayor monto). */
  metodo: string
  /** Porcentaje de recargo de ese método (0 si no tiene). */
  porcentaje: number
  factor: number
  /** Si corresponde el redondeo de efectivo. */
  efectivo: boolean
}

/**
 * Recargo y redondeo que corresponden a un cobro. El POS y el servidor lo
 * calculan con los mismos datos que viajan en el payload: los pagos, el
 * metodoPago de la cabecera y si es a pagar después.
 */
export function condicionDeCobro(
  pagos: PagoMonto[] | undefined | null,
  metodoPago: string,
  parcial: boolean,
  recargos: Record<string, number>
): CondicionCobro {
  const base = pagosDeCondicion(pagos, metodoPago, parcial)
  // Venta fiada: no se cobra nada ahora, va a precio de lista
  if (base.length === 0) return { metodo: metodoPago, porcentaje: 0, factor: 1, efectivo: false }
  const metodo = metodoCondicion(base, metodoPago)
  return {
    metodo,
    porcentaje: recargos[metodo] ?? 0,
    factor: factorRecargo(recargos, metodo),
    efectivo: esCobroEnEfectivo(base),
  }
}

/** Precio unitario con el recargo del método: es el que se guarda en items_venta. */
export function precioConRecargo(precio: number, factor: number): number {
  return round2(precio * factor)
}

function descuentoLinea(l: LineaVenta, lineaBruto: number, factor: number): number {
  if (l.tipoDescuento === "PORCENTAJE") {
    return lineaBruto * ((l.porcentajeDescuento || 0) / 100)
  }
  return Math.min(round2((l.descuento || 0) * factor), lineaBruto)
}

/**
 * Precio y descuento de la línea tal como se guardan en items_venta: con el
 * recargo aplicado, para que la línea sume lo mismo que el total de la venta
 * (las devoluciones calculan el reintegro desde estos valores).
 */
export function lineaConRecargo(l: LineaVenta, factor: number): { precioUnitario: number; descuento: number } {
  const precioUnitario = precioConRecargo(l.precioUnitario, factor)
  if (l.tipoDescuento === "PORCENTAJE") return { precioUnitario, descuento: 0 }
  return { precioUnitario, descuento: round2(descuentoLinea(l, l.cantidad * precioUnitario, factor)) }
}

export function calcularTotalesVenta(
  lineas: LineaVenta[],
  global?: DescuentoConfig | null,
  fiscal?: FiscalConfig | null,
  roundCash = false,
  factor = 1
): VentaTotales {
  const regimen = fiscal?.regimen ?? "EXENTO"
  const tasa = fiscal?.tasa ?? 0
  let subtotalBruto = 0
  let descuentoItems = 0
  // Importe post-descuento de línea por tasa: pesos para repartir el global
  const pesoPorTasa = new Map<number, number>()
  for (const l of lineas) {
    const lineaBruto = l.cantidad * precioConRecargo(l.precioUnitario, factor)
    const descLinea = descuentoLinea(l, lineaBruto, factor)
    subtotalBruto += lineaBruto
    descuentoItems += descLinea
    const t = l.ivaTasa ?? tasa
    pesoPorTasa.set(t, (pesoPorTasa.get(t) ?? 0) + (lineaBruto - descLinea))
  }
  const subtotalNeto = subtotalBruto - descuentoItems

  let descuentoGlobal = 0
  if (global && global.valor > 0) {
    descuentoGlobal =
      global.tipo === "PORCENTAJE"
        ? subtotalNeto * (global.valor / 100)
        : round2(global.valor * factor)
  }
  descuentoGlobal = Math.min(Math.max(descuentoGlobal, 0), subtotalNeto)

  const base = round2(Math.max(subtotalBruto - descuentoItems - descuentoGlobal, 0))

  // La base total no cambia; solo se reparte entre las tasas según el peso de cada una
  const tasasOrdenadas = Array.from(pesoPorTasa.keys()).sort((x, y) => y - x)
  const bases = repartirProporcional(
    Math.round(base * 100),
    tasasOrdenadas.map((t) => Math.round((pesoPorTasa.get(t) ?? 0) * 100))
  )
  const porTasa: IvaPorTasa[] = []
  tasasOrdenadas.forEach((t, i) => {
    const b = round2(bases[i] / 100)
    if (b <= 0) return
    let netoT = b
    let ivaT = 0
    if (regimen === "INCLUIDO" && t > 0) {
      netoT = round2(b / (1 + t / 100))
      ivaT = round2(b - netoT)
    } else if (regimen === "ADITIVO" && t > 0) {
      ivaT = round2(b * (t / 100))
    }
    porTasa.push({ tasa: t, base: b, neto: netoT, iva: ivaT })
  })
  if (porTasa.length === 0) porTasa.push({ tasa, base: 0, neto: 0, iva: 0 })

  const neto = round2(porTasa.reduce((a, g) => a + g.neto, 0))
  const iva = round2(porTasa.reduce((a, g) => a + g.iva, 0))
  const totalPreRound = regimen === "ADITIVO" ? round2(base + iva) : base

  let redondeo = 0
  let total = totalPreRound
  const unidad = fiscal?.redondeoEfectivo ?? 0
  if (roundCash && unidad > 0) {
    const rounded = Math.round(totalPreRound / unidad) * unidad
    redondeo = round2(rounded - totalPreRound)
    total = round2(rounded)
  }

  return {
    subtotal: round2(subtotalBruto),
    descuentoItems: round2(descuentoItems),
    descuentoGlobal: round2(descuentoGlobal),
    descuentoTotal: round2(descuentoItems + descuentoGlobal),
    base,
    neto,
    iva,
    porTasa,
    redondeo,
    total: round2(total),
  }
}

/**
 * Concilia los pagos con el total antes de crear la venta. Los montos se
 * comparan al centavo: $2,86 + $11,45 da 14,309999… en binario y antes el
 * servidor lo tomaba como saldo pendiente de una venta de $14,31.
 * - Si cubren el total con una diferencia de hasta un centavo, se ajusta el
 *   pago más grande (evitando el de cuenta corriente, que descuenta saldo a
 *   favor) para que sumen exacto y el SQL no deje $0,01 de deuda.
 * - Si no lo cubren, solo vale como pago parcial; si lo superan, es un error.
 * - Sin pagos: una fiada deja todo pendiente; sin pago parcial es el camino
 *   viejo, en el que el SQL registra un único pago por el total.
 * Devuelve el saldo que queda pendiente, redondeado a centavos.
 */
export function conciliarPagos<T extends PagoMonto>(
  pagos: T[],
  total: number,
  parcial: boolean
): { pagos: T[]; saldoPendiente: number; error?: string } {
  if (pagos.length === 0) {
    return { pagos, saldoPendiente: parcial ? Math.max(round2(total), 0) : 0 }
  }

  const suma = round2(pagos.reduce((s, p) => s + p.monto, 0))
  const diferencia = round2(total - suma)

  if (Math.abs(diferencia) <= 0.01) {
    if (diferencia === 0) return { pagos, saldoPendiente: 0 }
    let idx = -1
    pagos.forEach((p, i) => {
      if (p.metodo === "CUENTA_CORRIENTE") return
      if (idx === -1 || p.monto > pagos[idx].monto) idx = i
    })
    if (idx === -1) {
      idx = 0
      pagos.forEach((p, i) => {
        if (p.monto > pagos[idx].monto) idx = i
      })
    }
    const ajustados = pagos.map((p, i) => (i === idx ? { ...p, monto: round2(p.monto + diferencia) } : p))
    return { pagos: ajustados, saldoPendiente: 0 }
  }

  if (diferencia < 0) {
    return {
      pagos,
      saldoPendiente: 0,
      error: parcial
        ? "El total de pagos no puede exceder el total de la venta."
        : "El total de pagos no coincide con el total de la venta.",
    }
  }
  if (!parcial) {
    return { pagos, saldoPendiente: diferencia, error: "El total de pagos no coincide con el total de la venta." }
  }
  return { pagos, saldoPendiente: diferencia }
}

/**
 * Descuento global de una venta guardada. venta.descuento es el TOTAL de
 * descuentos (líneas + global): el global en monto es lo que queda después de
 * restar los descuentos por línea. Pasarlo entero como global (lo que hacía la
 * edición) descontaba dos veces los de línea.
 */
export function descuentoGlobalDeVenta(venta: {
  descuento: number
  tipoDescuento?: TipoDescuento | null
  porcentajeDescuento?: number | null
  items: LineaVenta[]
}): DescuentoConfig | null {
  if (venta.tipoDescuento === "PORCENTAJE") {
    const pct = venta.porcentajeDescuento || 0
    return pct > 0 ? { tipo: "PORCENTAJE", valor: pct } : null
  }
  const deLineas = calcularTotalesVenta(venta.items).descuentoItems
  const global = Math.max(round2((venta.descuento || 0) - deLineas), 0)
  return global > 0 ? { tipo: "MONTO", valor: global } : null
}
