/**
 * ESC/POS command generator for 58mm thermal printers
 * Generates raw byte commands for silent printing via WebUSB
 *
 * 58mm printer = ~32 chars per line (normal font)
 * 80mm printer = ~48 chars per line (normal font)
 */

import { resolveTerminologia, t, type Terminologia } from "@/lib/terminologia"
import { formatCurrencyValue, type CurrencyCode } from "@/lib/currency"
import type { IvaPorTasa } from "@/lib/ventas/totales"

function tasaConComa(tasa: number): string {
  return String(tasa).replace(".", ",")
}

const CHARS_PER_LINE_58 = 32
const CHARS_PER_LINE_80 = 48

// ESC/POS command constants
const ESC = 0x1b
const GS = 0x1d
const LF = 0x0a

const CMD = {
  INIT: [ESC, 0x40], // Initialize printer
  CHARSET_LATIN: [ESC, 0x74, 0x13], // Code page 858 (Latin with €)
  ALIGN_LEFT: [ESC, 0x61, 0x00],
  ALIGN_CENTER: [ESC, 0x61, 0x01],
  ALIGN_RIGHT: [ESC, 0x61, 0x02],
  BOLD_ON: [ESC, 0x45, 0x01],
  BOLD_OFF: [ESC, 0x45, 0x00],
  DOUBLE_ON: [ESC, 0x21, 0x30], // Double width + height
  DOUBLE_OFF: [ESC, 0x21, 0x00],
  UNDERLINE_ON: [ESC, 0x2d, 0x01],
  UNDERLINE_OFF: [ESC, 0x2d, 0x00],
  CUT: [GS, 0x56, 0x41, 0x03], // Partial cut with minimal feed for cutter clearance
  FEED_1: [ESC, 0x64, 0x01], // Feed 1 line
  FEED_2: [ESC, 0x64, 0x02], // Feed 2 lines
  FEED_3: [ESC, 0x64, 0x03], // Feed 3 lines
  FEED_5: [ESC, 0x64, 0x05], // Feed 5 lines
}

// Mapa Unicode → byte de code page 858 (la page en la que se inicializa la
// impresora, ver CMD.CHARSET_LATIN). Antes se emitían los code points Latin-1
// crudos (á=0xE1…), que en CP858 son otros glifos (0xE1='ß'), así que los
// acentos salían garabateados. CP858 = CP850 + € en 0xD5.
const CP858: Record<string, number> = {
  "á": 0xa0, "é": 0x82, "í": 0xa1, "ó": 0xa2, "ú": 0xa3, "ñ": 0xa4, "Ñ": 0xa5,
  "Á": 0xb5, "É": 0x90, "Í": 0xd6, "Ó": 0xe0, "Ú": 0xe9,
  "ü": 0x81, "Ü": 0x9a, "ç": 0x87, "Ç": 0x80,
  "¿": 0xa8, "¡": 0xad, "°": 0xf8, "º": 0xa7, "ª": 0xa6, "€": 0xd5,
  "à": 0x85, "è": 0x8a, "ì": 0x8d, "ò": 0x95, "ù": 0x97,
  "â": 0x83, "ê": 0x88, "î": 0x8c, "ô": 0x93, "û": 0x96,
  "ä": 0x84, "ë": 0x89, "ï": 0x8b, "ö": 0x94,
  "«": 0xae, "»": 0xaf,
}

// Convierte texto a bytes de code page 858 (los acentos españoles mapean a su
// byte de CP858; el ASCII pasa igual; lo no mapeado se reemplaza por '?').
export function textToBytes(text: string): number[] {
  const bytes: number[] = []
  for (const ch of text) {
    const mapped = CP858[ch]
    if (mapped !== undefined) {
      bytes.push(mapped)
      continue
    }
    const code = ch.charCodeAt(0)
    if (ch === "\u2013" || ch === "\u2014") {
      bytes.push(0x2d) // guiones largos -> '-'
    } else if (code <= 0x7f) {
      bytes.push(code) // ASCII == CP858
    } else {
      bytes.push(0x3f) // '?' para lo no mapeado
    }
  }
  return bytes
}

function line(text: string): number[] {
  return [...textToBytes(text), LF]
}

function separator(charCount: number, char = "-"): number[] {
  return line(char.repeat(charCount))
}

function doubleSeparator(charCount: number): number[] {
  return line("=".repeat(charCount))
}

// Pad text to fill line: left text ... right text
function columns(left: string, right: string, width: number): number[] {
  const gap = width - left.length - right.length
  if (gap <= 0) {
    return line(left.substring(0, width - right.length - 1) + " " + right)
  }
  return line(left + " ".repeat(gap) + right)
}

// Right-align text within width
function rightAlign(text: string, width: number): number[] {
  const pad = Math.max(0, width - text.length)
  return line(" ".repeat(pad) + text)
}

interface TicketItem {
  descripcion: string
  cantidad: number
  precioUnitario: number
  subtotal: number
  diasGarantia: number
}

export interface TicketData {
  numeroVenta: number
  fecha: string
  cliente: { nombre: string; telefono?: string | null }
  vendedor: string
  items: TicketItem[]
  subtotal: number
  descuento: number
  total: number
  metodoPago: string
  nombreEmpresa?: string
  telefonoEmpresa?: string | null
  direccionEmpresa?: string | null
  /** Snapshot fiscal de la venta (mismo criterio que el ticket HTML). */
  ivaRegimen?: string | null
  ivaTasa?: number | null
  ivaMonto?: number | null
  /** IVA por tasa; con más de un grupo se imprime una línea por tasa. */
  ivaPorTasa?: IvaPorTasa[] | null
  redondeoMonto?: number | null
  /** Pagos cobrados en la venta; con más de uno se listan. */
  pagos?: Array<{ metodoPago: string; monto: number }>
  /** Lo que queda a pagar (venta fiada o pago parcial). */
  saldoPendiente?: number | null
}

const METODO_LABELS: Record<string, string> = {
  EFECTIVO: "Efectivo",
  TRANSFERENCIA: "Transferencia",
  TARJETA: "Tarjeta",
  TARJETA_DEBITO: "T. Débito",
  TARJETA_CREDITO: "T. Crédito",
  MERCADOPAGO: "MercadoPago",
  CUENTA_CORRIENTE: "Cta. Cte.",
  OTRO: "Otro",
}

function formatMoney(amount: number): string {
  return "$" + amount.toLocaleString("es-AR", { minimumFractionDigits: 0, maximumFractionDigits: 2 })
}

/**
 * Generate ESC/POS native QR code commands (GS ( k).
 * Most thermal printers support this. Renders crisp QR.
 */
function qrCommands(data: string, size: number = 7): number[] {
  const out: number[] = []
  // Model 2
  out.push(GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00)
  // Size (1-16, default 7 ~ medium)
  const s = Math.max(1, Math.min(16, size))
  out.push(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, s)
  // Error correction M (49)
  out.push(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x49)
  // Store data
  const bytes = textToBytes(data)
  const len = bytes.length + 3
  const pL = len & 0xff
  const pH = (len >> 8) & 0xff
  out.push(GS, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30, ...bytes)
  // Print
  out.push(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30)
  return out
}

// Wrap text into lines of max `width` chars
function wrapText(text: string, width: number): string[] {
  const words = text.split(" ")
  const lines: string[] = []
  let current = ""
  for (const word of words) {
    if (word.length > width) {
      if (current) { lines.push(current); current = "" }
      for (let i = 0; i < word.length; i += width) lines.push(word.slice(i, i + width))
    } else if ((current + (current ? " " : "") + word).length <= width) {
      current = current ? current + " " + word : word
    } else {
      if (current) lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  return lines
}

export interface OrdenTicketData {
  numeroOrden: number
  codigoOrden?: string | null
  fechaIngreso: string
  estado: string
  cliente: { nombre: string; telefono?: string | null }
  dispositivo: string
  tipo?: string | null
  marca?: string | null
  color?: string | null
  imei?: string | null
  accesorios?: string | null
  /** Líneas de texto del estado físico al ingreso (lineasEstadoFisico). */
  estadoFisico?: string[] | null
  problemaReportado: string
  presupuesto?: number | null
  costoFinal?: number | null
  fechaPrometida?: string | null
  observaciones?: string | null
  nombreEmpresa?: string
  telefonoEmpresa?: string | null
  direccionEmpresa?: string | null
  /** Pre-rasterized logo bytes (use imageUrlToRaster from lib/escpos-image.ts) */
  logoRaster?: Uint8Array | null
  /** URL for tracking QR (printed near footer) */
  qrUrl?: string | null
  /** Custom terms and conditions printed at the bottom */
  terminosCondiciones?: string | null
}

export function generateOrdenTicketCommands(
  data: OrdenTicketData,
  printerWidth: 58 | 80 = 80,
  terminologia?: Terminologia,
): Uint8Array {
  const term = terminologia ?? resolveTerminologia(null)
  const W = printerWidth === 58 ? CHARS_PER_LINE_58 : CHARS_PER_LINE_80
  const buf: number[] = []

  const add = (...cmds: number[][]) => { for (const cmd of cmds) buf.push(...cmd) }

  add(CMD.INIT, CMD.CHARSET_LATIN)

  // === LOGO (optional) ===
  if (data.logoRaster && data.logoRaster.length > 0) {
    buf.push(...Array.from(data.logoRaster))
  }

  // === HEADER ===
  add(CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.DOUBLE_ON)
  add(line((data.nombreEmpresa || "Servicio Técnico").substring(0, W / 2)))
  add(CMD.DOUBLE_OFF, CMD.BOLD_OFF)
  if (data.telefonoEmpresa) add(line(`Tel: ${data.telefonoEmpresa}`))
  if (data.direccionEmpresa) add(line(data.direccionEmpresa.substring(0, W)))
  add(doubleSeparator(W))

  // === ORDEN NUMBER ===
  add(CMD.BOLD_ON, CMD.DOUBLE_ON)
  add(line(t(term, "orden").toUpperCase()))
  add(CMD.DOUBLE_OFF, CMD.BOLD_OFF)

  const ordenCode = data.codigoOrden || `#${String(data.numeroOrden).padStart(4, "0")}`
  add(CMD.BOLD_ON)
  add(line(ordenCode))
  add(CMD.BOLD_OFF)
  add(line(data.fechaIngreso))
  add(columns("Estado:", data.estado.substring(0, W - 9), W))
  add(separator(W))

  // === CLIENTE ===
  add(CMD.BOLD_ON)
  add(line("CLIENTE"))
  add(CMD.BOLD_OFF)
  add(line(data.cliente.nombre.substring(0, W)))
  if (data.cliente.telefono) add(columns("Tel:", data.cliente.telefono, W))
  add(separator(W))

  // === DISPOSITIVO ===
  add(CMD.BOLD_ON)
  add(line(t(term, "equipo").toUpperCase()))
  add(CMD.BOLD_OFF)
  // Custom terminologia labels have no length cap: when the label leaves no
  // reasonable room for the value, print it on its own line instead.
  const field = (label: string, value: string): number[] => {
    const room = W - label.length - 1
    if (room >= 8) return columns(label, value.substring(0, room), W)
    const out = line(label.substring(0, W))
    for (const l of wrapText(value, W - 1)) out.push(...line(" " + l))
    return out
  }
  if (data.tipo) add(field("Tipo:", data.tipo))
  if (data.marca) add(field(t(term, "marca") + ":", data.marca))
  add(field(t(term, "modelo") + ":", data.dispositivo))
  if (data.color) add(field("Color:", data.color))
  if (data.imei) add(field(t(term, "serie") + ":", data.imei))
  if (data.accesorios) {
    add(line("Accesorios:"))
    for (const l of wrapText(data.accesorios, W)) add(line(" " + l))
  }
  if (data.estadoFisico && data.estadoFisico.length > 0) {
    add(line("Estado fisico:"))
    for (const e of data.estadoFisico) for (const l of wrapText(e, W)) add(line(" " + l))
  }
  add(separator(W))

  // === PROBLEMA ===
  add(CMD.BOLD_ON)
  add(line("PROBLEMA REPORTADO"))
  add(CMD.BOLD_OFF)
  for (const l of wrapText(data.problemaReportado, W)) add(line(l))

  if (data.observaciones) {
    add(separator(W, "-"))
    add(CMD.BOLD_ON)
    add(line("Observaciones:"))
    add(CMD.BOLD_OFF)
    for (const l of wrapText(data.observaciones, W)) add(line(l))
  }
  add(separator(W))

  // === PRESUPUESTO / FECHAS ===
  const hasBudget = data.presupuesto != null || data.costoFinal != null
  const hasFecha = !!data.fechaPrometida

  if (hasBudget || hasFecha) {
    if (data.presupuesto != null) {
      add(CMD.BOLD_ON)
      add(columns("Presupuesto:", formatMoney(data.presupuesto), W))
      add(CMD.BOLD_OFF)
    }
    if (data.costoFinal != null) {
      add(CMD.BOLD_ON)
      add(columns("Costo final:", formatMoney(data.costoFinal), W))
      add(CMD.BOLD_OFF)
    }
    if (hasFecha) {
      add(columns("Entrega est.:", data.fechaPrometida!.substring(0, W - 14), W))
    }
    add(separator(W))
  }

  // === QR SEGUIMIENTO (optional) ===
  if (data.qrUrl) {
    add(CMD.ALIGN_CENTER)
    add(CMD.BOLD_ON)
    add(line("SEGUIMIENTO ONLINE"))
    add(CMD.BOLD_OFF)
    add(line("Escanea para ver el estado"))
    buf.push(...qrCommands(data.qrUrl, 7))
    add(separator(W))
  }

  // === TERMINOS Y CONDICIONES ===
  if (data.terminosCondiciones) {
    add(CMD.ALIGN_CENTER)
    add(CMD.BOLD_ON)
    add(line("TERMINOS Y CONDICIONES"))
    add(CMD.BOLD_OFF)
    for (const l of wrapText(data.terminosCondiciones, W)) add(line(l))
    add(separator(W))
  }

  // === FOOTER ===
  add(CMD.ALIGN_CENTER)
  add(CMD.BOLD_ON)
  add(line("Conserve este comprobante"))
  add(CMD.BOLD_OFF)
  if (data.telefonoEmpresa) add(line(`Consultas: ${data.telefonoEmpresa}`))

  add(CMD.CUT)
  return new Uint8Array(buf)
}

export function generateTicketCommands(data: TicketData, printerWidth: 58 | 80 = 58): Uint8Array {
  const W = printerWidth === 58 ? CHARS_PER_LINE_58 : CHARS_PER_LINE_80
  const buf: number[] = []

  const add = (...cmds: number[][]) => {
    for (const cmd of cmds) buf.push(...cmd)
  }

  // Initialize
  add(CMD.INIT, CMD.CHARSET_LATIN)

  // === HEADER: Empresa ===
  add(CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.DOUBLE_ON)
  add(line((data.nombreEmpresa || "Servicio Técnico").substring(0, W / 2)))
  add(CMD.DOUBLE_OFF, CMD.BOLD_OFF)

  if (data.telefonoEmpresa) {
    add(line(`Tel: ${data.telefonoEmpresa}`))
  }
  if (data.direccionEmpresa) {
    add(line(data.direccionEmpresa.substring(0, W)))
  }

  add(doubleSeparator(W))

  // === VENTA NUMBER ===
  add(CMD.BOLD_ON, CMD.DOUBLE_ON)
  add(line(`VENTA #${String(data.numeroVenta).padStart(4, "0")}`))
  add(CMD.DOUBLE_OFF, CMD.BOLD_OFF)
  add(line(data.fecha))
  add(separator(W))

  // === CLIENTE + VENDEDOR ===
  const clienteName = data.cliente.nombre || "Consumidor Final"
  add(columns("Cliente:", clienteName.substring(0, W - 10), W))
  if (data.cliente.telefono) {
    add(columns("Tel:", data.cliente.telefono, W))
  }
  add(columns("Vendedor:", data.vendedor.substring(0, W - 11), W))
  add(separator(W))

  // === ITEMS ===
  add(CMD.BOLD_ON)
  add(columns("PRODUCTO", "TOTAL", W))
  add(CMD.BOLD_OFF)
  add(separator(W, "-"))

  for (const item of data.items) {
    // Product name (truncate to fit)
    const name = item.descripcion.substring(0, W)
    add(CMD.BOLD_ON)
    add(line(name))
    add(CMD.BOLD_OFF)

    // Quantity x price = subtotal
    const detail = ` ${item.cantidad} x ${formatMoney(item.precioUnitario)}`
    const sub = formatMoney(item.subtotal)
    add(columns(detail, sub, W))

    // Warranty
    if (item.diasGarantia > 0) {
      add(line(` Garantía: ${item.diasGarantia} días`))
    }
  }

  add(doubleSeparator(W))

  // === TOTALES ===
  add(columns("Subtotal:", formatMoney(data.subtotal), W))

  if (data.descuento > 0) {
    add(columns("Descuento:", `-${formatMoney(data.descuento)}`, W))
  }

  const ivaMonto = data.ivaMonto ?? 0
  const gruposIva = (data.ivaPorTasa?.length ?? 0) > 1 ? data.ivaPorTasa!.filter((g) => g.iva !== 0) : null
  // Con un solo grupo, el rótulo sale de la tasa del grupo (la que va a ARCA).
  const tasaRotulo =
    data.ivaPorTasa?.length === 1 ? tasaConComa(data.ivaPorTasa[0].tasa) : String(data.ivaTasa ?? 0)
  if (data.ivaRegimen === "ADITIVO" && ivaMonto > 0) {
    if (gruposIva) {
      for (const g of gruposIva) add(columns(`IVA (${tasaConComa(g.tasa)}%):`, formatMoney(g.iva), W))
    } else {
      add(columns(`IVA (${tasaRotulo}%):`, formatMoney(ivaMonto), W))
    }
  }
  const redondeo = data.redondeoMonto ?? 0
  if (redondeo !== 0) {
    add(columns("Redondeo:", `${redondeo > 0 ? "+" : "-"}${formatMoney(Math.abs(redondeo))}`, W))
  }

  add(CMD.BOLD_ON, CMD.DOUBLE_ON)
  const totalStr = formatMoney(data.total)
  add(columns("TOTAL:", totalStr, W / 2))
  add(CMD.DOUBLE_OFF, CMD.BOLD_OFF)

  if (data.ivaRegimen === "INCLUIDO" && ivaMonto > 0) {
    if (gruposIva) {
      for (const g of gruposIva) add(columns(`IVA incluido (${tasaConComa(g.tasa)}%):`, formatMoney(g.iva), W))
    } else {
      add(columns(`IVA incluido (${tasaRotulo}%):`, formatMoney(ivaMonto), W))
    }
  }

  add(separator(W))

  // Metodo de pago: con varios pagos se lista cada uno
  const pagos = data.pagos ?? []
  if (pagos.length > 1) {
    add(line("Pagos:"))
    for (const p of pagos) {
      add(columns(` ${METODO_LABELS[p.metodoPago] || p.metodoPago}`, formatMoney(p.monto), W))
    }
  } else {
    const metodoLabel = METODO_LABELS[data.metodoPago] || data.metodoPago
    add(columns("Pago:", metodoLabel, W))
  }
  if ((data.saldoPendiente ?? 0) > 0) {
    add(CMD.BOLD_ON)
    add(columns("Saldo pendiente:", formatMoney(data.saldoPendiente!), W))
    add(CMD.BOLD_OFF)
  }

  add(doubleSeparator(W))

  // === FOOTER ===
  add(CMD.ALIGN_CENTER)
  add(CMD.BOLD_ON)
  add(line("¡Gracias por tu compra!"))
  add(CMD.BOLD_OFF)
  add(line("Conservá este ticket"))
  add(line("como comprobante"))

  // Cut (cut command provides minimal feed for cutter clearance)
  add(CMD.CUT)

  return new Uint8Array(buf)
}

/**
 * Plata para el ticket con la moneda de la organización. Intl separa el
 * símbolo con espacios no separables (U+00A0 / U+202F), que la code page 858
 * no tiene: textToBytes los mandaría como '?'. Se cambian por espacios
 * comunes. Los tickets de venta y de orden siguen con su "$" fijo
 * (formatMoney); este es el primero que respeta la moneda.
 */
export function formatMontoTicket(monto: number, moneda: string | null | undefined): string {
  const codigo = (moneda || "ARS") as CurrencyCode
  return formatCurrencyValue(monto, codigo).replace(/[\u00a0\u202f]/g, " ")
}

export interface NotaCreditoTicketData {
  numero: string
  /** Ya formateada en la zona de la organización. */
  fecha: string
  /** Fecha de impresión, para el renglón del pendiente. */
  hoy: string
  origen: "VENTA" | "ORDEN"
  /** "Venta V0042" | "Orden CEL099". */
  operacion: string
  cliente: string
  motivo: string
  items: Array<{ descripcion: string; cantidad: number; subtotal: number }>
  monto: number
  montoAplicadoDeuda: number
  montoReembolso: number
  etiquetaReintegro: string
  pendienteActual: number | null
  anulada: boolean
  moneda: string | null
  nombreEmpresa?: string | null
  telefonoEmpresa?: string | null
  direccionEmpresa?: string | null
}

/**
 * Ticket de una nota de crédito (58 u 80 mm). Lo lee el cliente: mismas
 * palabras que el PDF ("Te devolvimos", "tu saldo") y la leyenda no fiscal.
 */
export function generateNotaCreditoTicketCommands(
  data: NotaCreditoTicketData,
  ancho: 58 | 80 = 58
): Uint8Array {
  const W = ancho === 58 ? CHARS_PER_LINE_58 : CHARS_PER_LINE_80
  const buf: number[] = []
  const add = (...cmds: number[][]) => { for (const cmd of cmds) buf.push(...cmd) }
  const plata = (n: number) => formatMontoTicket(n, data.moneda)
  // Un renglón "etiqueta ... monto"; si la etiqueta no entra al lado del
  // monto, va sola y el monto abajo a la derecha (nunca se corta el número).
  const fila = (label: string, monto: string): number[] => {
    if (label.length + 1 + monto.length <= W) return columns(label, monto, W)
    const out: number[] = []
    for (const l of wrapText(label, W)) out.push(...line(l))
    out.push(...rightAlign(monto, W))
    return out
  }
  const parrafo = (texto: string) => { for (const l of wrapText(texto, W)) add(line(l)) }

  add(CMD.INIT, CMD.CHARSET_LATIN)

  // === EMPRESA ===
  add(CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.DOUBLE_ON)
  add(line((data.nombreEmpresa || "Servicio Técnico").substring(0, W / 2)))
  add(CMD.DOUBLE_OFF, CMD.BOLD_OFF)
  if (data.telefonoEmpresa) add(line(`Tel: ${data.telefonoEmpresa}`.substring(0, W)))
  if (data.direccionEmpresa) add(line(data.direccionEmpresa.substring(0, W)))
  add(doubleSeparator(W))

  // === DOCUMENTO ===
  add(CMD.BOLD_ON, CMD.DOUBLE_ON)
  add(line("NOTA DE CRÉDITO".substring(0, W / 2)))
  add(CMD.DOUBLE_OFF)
  add(line(data.numero.substring(0, W)))
  add(CMD.BOLD_OFF)
  add(line(data.fecha.substring(0, W)))
  if (data.anulada) {
    add(CMD.BOLD_ON, CMD.DOUBLE_ON)
    add(line("ANULADA"))
    add(CMD.DOUBLE_OFF, CMD.BOLD_OFF)
  }
  add(separator(W))

  // === DATOS ===
  add(CMD.ALIGN_LEFT)
  parrafo(data.operacion)
  parrafo(`Cliente: ${data.cliente}`)
  parrafo(`Motivo: ${data.motivo}`)
  add(separator(W))

  // === ITEMS ===
  if (data.items.length > 0) {
    for (const item of data.items) {
      add(CMD.BOLD_ON)
      add(line(item.descripcion.substring(0, W)))
      add(CMD.BOLD_OFF)
      add(fila(` ${item.cantidad} u.`, plata(item.subtotal)))
    }
    add(separator(W))
  }

  // === IMPORTES ===
  if (data.montoAplicadoDeuda > 0) add(fila("Descontado de tu saldo:", plata(data.montoAplicadoDeuda)))
  if (data.montoReembolso > 0) add(fila(data.etiquetaReintegro, plata(data.montoReembolso)))
  add(CMD.BOLD_ON, CMD.DOUBLE_ON)
  add(columns("TOTAL:", plata(data.monto), W / 2))
  add(CMD.DOUBLE_OFF, CMD.BOLD_OFF)
  if (data.pendienteActual !== null) {
    const operacion = data.origen === "VENTA" ? "venta" : "orden"
    parrafo(
      data.pendienteActual > 0
        ? `Saldo pendiente de la ${operacion} al ${data.hoy}: ${plata(data.pendienteActual)}`
        : `Al ${data.hoy} la ${operacion} no tiene saldo pendiente.`
    )
  }
  add(doubleSeparator(W))

  // === PIE ===
  add(CMD.ALIGN_CENTER)
  add(line("Nota de crédito interna"))
  parrafo("No válido como comprobante fiscal")
  if (data.telefonoEmpresa) add(line(`Consultas: ${data.telefonoEmpresa}`.substring(0, W)))

  add(CMD.CUT)
  return new Uint8Array(buf)
}
