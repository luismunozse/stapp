import { PDFDocument as PDFLib, rgb, type PDFFont, type PDFImage, type RGB } from "pdf-lib"
import fontkitModule from "@pdf-lib/fontkit"
import { readFile } from "fs/promises"
import { join } from "path"
import { formatCurrencyValue, type CurrencyCode, DEFAULT_CURRENCY } from "@/lib/currency"
import { formatDateValue, formatDateTimeValue, getZonedParts, DEFAULT_TIMEZONE } from "@/lib/timezone"
import { getTaxIdLabel, getPersonalIdLabel, getCombinedIdLabel } from "@/lib/countries"
import { parseRecepcionTerminos } from "@/lib/terminos"
import QRCode from "qrcode"
import { resolveTerminologia, t, type Terminologia } from "@/lib/terminologia"
import { TITULO_SIN_REVISAR, detalleSinRevisar } from "@/lib/cotizacion-sin-revisar"
import { MONO, TYPE, RULE_WIDTH, drawRule, drawSectionLabel, drawOutlinedBadge, measureBadgeWidth, drawPatternLock, isPatternLockCode } from "@/lib/pdf-style"
import { ESTADO_FLOW, ESTADOS_COMPLETADOS, MOTIVO_SIN_COBRO_LABELS, type MotivoSinCobro } from "@/lib/seguimiento-state"
import { esInforme } from "@/lib/cotizacion-informe"
import { lineasAvances, recortarAvances } from "@/lib/ordenes/avances"
import { normalizeOrdenPapel, type OrdenPapel } from "@/lib/orden-papel"
import { bloquesTerminosGarantia } from "@/lib/garantias/config"
import { textoCobertura } from "@/lib/garantias/cobertura"
import { fetchLogo, marcoLogo } from "@/lib/pdf-logo"
import { dibujarEstadoFisico, hayEstadoFisico, medirEstadoFisico, type EstadoFisicoPDF } from "@/lib/pdf-estado-fisico"
import { detallePresupuesto } from "@/lib/ordenes/trabajo-a-realizar"
import { cierreComprobante, type FilaCierre, type VentaParaCierre } from "@/lib/ventas/cierre-comprobante"
import { pendienteOrden } from "@/lib/ordenes/pendiente"
import { ESTADOS_PAGO_INFORMADO, redondearMonto } from "@/lib/ordenes/pagos-informados"

/** Renglones que puede ocupar la sección de avances en la hoja de entrega A4. */
const AVANCES_MAX_LINEAS_A4 = 6
/** Renglones del diagnóstico técnico en la hoja de entrega A4 (es lo que el cliente viene a leer). */
const DIAGNOSTICO_MAX_LINEAS_A4 = 5

/** Corta con "…" para que el texto entre en maxWidth puntos. */
function truncarAncho(font: PDFFont, text: string, size: number, maxWidth: number): string {
  if (maxWidth <= 0) return ""
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text
  let t = text
  while (t.length > 0 && font.widthOfTextAtSize(`${t}…`, size) > maxWidth) t = t.slice(0, -1)
  return `${t.trimEnd()}…`
}

/**
 * Nombre de la empresa en el encabezado: achica la letra desde `size` hasta
 * `minSize` para que entre al lado del bloque del documento (título, número,
 * fecha) y, si ni así entra, lo corta con "…". Antes un nombre largo se
 * dibujaba encima del título del documento.
 */
function ajustarNombreEncabezado(font: PDFFont, text: string, size: number, minSize: number, maxWidth: number) {
  let s = size
  while (s > minSize && font.widthOfTextAtSize(text, s) > maxWidth) s -= 0.5
  return { text: truncarAncho(font, text, s, maxWidth), size: s }
}

/**
 * Descarga, normaliza (EXIF, recorte de bordes, formato) y embebe el logo.
 * null si no hay logo o no se pudo cargar: el documento sale sin logo.
 */
async function embedLogo(pdfDoc: PDFLib, logoUrl: string | null | undefined): Promise<PDFImage | null> {
  const logo = await fetchLogo(logoUrl)
  if (!logo) return null
  try {
    return logo.format === "png" ? await pdfDoc.embedPng(logo.data) : await pdfDoc.embedJpg(logo.data)
  } catch {
    return null
  }
}

// Compatibilidad: algunos bundlers ponen el default dentro de .default
const fontkit = (fontkitModule as any).default || fontkitModule

// Cache de fuentes para no leer archivos en cada generación
let fontCache: { regular: Buffer; bold: Buffer } | null = null

async function loadFonts() {
  if (fontCache) return fontCache
  const fontsDir = join(process.cwd(), "lib", "fonts")
  const [regular, bold] = await Promise.all([
    readFile(join(fontsDir, "Inter-Regular.ttf")),
    readFile(join(fontsDir, "Inter-Bold.ttf")),
  ])
  fontCache = { regular, bold }
  return fontCache
}

async function embedCustomFonts(pdfDoc: PDFLib) {
  pdfDoc.registerFontkit(fontkit)
  const fonts = await loadFonts()
  const [regular, bold] = await Promise.all([
    pdfDoc.embedFont(fonts.regular, { subset: true }),
    pdfDoc.embedFont(fonts.bold, { subset: true }),
  ])
  return { regular, bold }
}

// ========================================
// FUENTES DEL EXPEDIENTE (orden expediente redesign)
// ========================================
// Loader separado de loadFonts/embedCustomFonts (Inter) para no tocar el
// path de las demás generadoras de PDF. Todas son TTF estáticas (SIL OFL,
// sin tabla `fvar`): pdf-lib/fontkit no aplica ejes de variación, así que
// una variable font solo renderiza en su instancia default — inaceptable
// para Archivo Condensed, que necesita el peso Bold/Black reales.
let expedienteFontCache: {
  archivoRegular: Buffer
  archivoBold: Buffer
  archivoBlack: Buffer
  archivoCondensedBold: Buffer
  archivoCondensedBlack: Buffer
  plexMonoRegular: Buffer
} | null = null

async function loadExpedienteFonts() {
  if (expedienteFontCache) return expedienteFontCache
  const fontsDir = join(process.cwd(), "lib", "fonts")
  const [
    archivoRegular,
    archivoBold,
    archivoBlack,
    archivoCondensedBold,
    archivoCondensedBlack,
    plexMonoRegular,
  ] = await Promise.all([
    readFile(join(fontsDir, "Archivo-Regular.ttf")),
    readFile(join(fontsDir, "Archivo-Bold.ttf")),
    readFile(join(fontsDir, "Archivo-Black.ttf")),
    readFile(join(fontsDir, "ArchivoCondensed-Bold.ttf")),
    readFile(join(fontsDir, "ArchivoCondensed-Black.ttf")),
    readFile(join(fontsDir, "IBMPlexMono-Regular.ttf")),
  ])
  expedienteFontCache = {
    archivoRegular,
    archivoBold,
    archivoBlack,
    archivoCondensedBold,
    archivoCondensedBlack,
    plexMonoRegular,
  }
  return expedienteFontCache
}

export async function embedExpedienteFonts(pdfDoc: PDFLib) {
  pdfDoc.registerFontkit(fontkit)
  const fonts = await loadExpedienteFonts()
  const [
    archivoRegular,
    archivoBold,
    archivoBlack,
    archivoCondensedBold,
    archivoCondensedBlack,
    plexMonoRegular,
  ] = await Promise.all([
    pdfDoc.embedFont(fonts.archivoRegular, { subset: true }),
    pdfDoc.embedFont(fonts.archivoBold, { subset: true }),
    pdfDoc.embedFont(fonts.archivoBlack, { subset: true }),
    pdfDoc.embedFont(fonts.archivoCondensedBold, { subset: true }),
    pdfDoc.embedFont(fonts.archivoCondensedBlack, { subset: true }),
    pdfDoc.embedFont(fonts.plexMonoRegular, { subset: true }),
  ])
  return {
    archivoRegular,
    archivoBold,
    archivoBlack,
    archivoCondensedBold,
    archivoCondensedBlack,
    plexMonoRegular,
  }
}

// ========================================
// COTIZACION PDF (pdf-lib)
// ========================================

interface CotizacionItem {
  descripcion: string
  cantidad: number
  precioUnitario: number
  precio_unitario?: number
  subtotal: number
  unidad?: string
  descuento_tipo?: string
  descuento_valor?: number
  descuentoTipo?: string
  descuentoValor?: number
  tipo_repuesto?: string
  tipoRepuesto?: string
}

interface CotizacionPDFData {
  numeroCotizacion: string
  fecha: Date
  // Llega como el string ISO de Postgres, no como Date; `fmtDate` acepta las
  // dos formas desde siempre y el tipo se quedó atrás.
  fechaVencimiento?: Date | string | null
  cliente: {
    nombre: string
    telefono: string
    email?: string | null
    direccion?: string | null
  }
  sector?: {
    nombre: string
  } | null
  orden?: {
    numeroOrden: number
    dispositivo: string
    problemaReportado: string
  }
  // Tipo de cotización. ORDEN (default) mantiene el layout histórico.
  // PRESUPUESTO dibuja un card de "Equipo" con más detalle y sección de checklist.
  tipo?: "ORDEN" | "PRESUPUESTO"
  equipo?: {
    dispositivo: string
    tipoDispositivo?: string | null
    marca?: string | null
    modelo?: string | null
    color?: string | null
    imei?: string | null
    numeroSerie?: string | null
    problemaReportado: string
  } | null
  checklist?: {
    items: Array<{ label: string; valor: string; categoria?: string | null }>
    notas?: string | null
  } | null
  condiciones?: {
    diagnostico: string | null
    plazoEstimadoDias: number | null
    anticipoTipo: string
    anticipoValor: number
    garantiaDias: number
    garantiaAlcance: string
    politicaAbandonoDias: number | null
  } | null
  /** PRESUPUESTO cuyo equipo no ingresó al taller: se imprime la aclaración. */
  sinRevisar?: boolean
  /** Terminología de la org ("Vehículo", "Patente"); sin dato, "Equipo" y "N° serie". */
  vocabulario?: { equipo: string; serie: string } | null
  // Dictamen tecnico. Con `items` vacio el documento se dibuja como informe:
  // sin tabla de items ni totales. Con items, el bloque se imprime igual, sobre
  // la tabla — es un presupuesto con dictamen.
  veredicto?: string | null
  diagnosticoTecnico?: string | null
  causaDano?: string | null
  presentadoAnte?: string | null
  items: CotizacionItem[]
  subtotal: number
  iva: number
  total: number
  notas?: string | null
  terminos?: string | null
  descuentoGlobalTipo?: string | null
  descuentoGlobalValor?: number | null
  ivaPorcentaje?: number | null
  nombreEmpresa?: string
  telefonoEmpresa?: string | null
  direccionEmpresa?: string | null
  logoUrl?: string | null
  moneda?: string
  zonaHoraria?: string
  firmaAprobacion?: string | null
  firmaMime?: string | null
  fechaAprobacion?: Date | null
}

export async function generateCotizacionPDF(data: CotizacionPDFData): Promise<Buffer> {
  const safe = (val: unknown): string => {
    if (val === null || val === undefined) return ""
    if (typeof val === "string") return val.replace(/[\r\n]+/g, " ").trim()
    if (typeof val === "number") return String(val)
    return ""
  }
  const fmtDate = (d: Date | string | null | undefined): string => {
    if (!d) return ""
    const parsed = new Date(d as string | number)
    if (Number.isNaN(parsed.getTime())) return ""
    return formatDateValue(parsed, data.zonaHoraria || DEFAULT_TIMEZONE)
  }
  const fmtCurrency = (amount: number | string | null | undefined): string => {
    return formatCurrencyValue(amount, (data.moneda as CurrencyCode) || DEFAULT_CURRENCY)
  }

  const empresaNombre = safe(data.nombreEmpresa) || "Servicio Técnico"
  const telefonoEmpresa = safe(data.telefonoEmpresa)
  const direccionEmpresa = safe(data.direccionEmpresa)
  const cotizacionNumber = safe(data.numeroCotizacion)
  const cotizacionDate = fmtDate(data.fecha)
  const clienteNombre = safe(data.cliente.nombre)
  const clienteTelefono = safe(data.cliente.telefono)
  const clienteEmail = safe(data.cliente.email)
  const clienteDireccion = safe(data.cliente.direccion)
  const sectorNombre = data.sector ? safe(data.sector.nombre) : ""
  const notas = safe(data.notas)
  const terminos = safe(data.terminos)
  const fechaVencimiento = fmtDate(data.fechaVencimiento)
  const descGlobalTipo = safe(data.descuentoGlobalTipo) || "porcentaje"
  const descGlobalValor = Number(data.descuentoGlobalValor) || 0
  const subtotalNum = Number(data.subtotal) || 0
  const ivaNum = Number(data.iva) || 0
  const totalNum = Number(data.total) || 0
  let descGlobalAmount = 0
  if (descGlobalValor > 0) {
    descGlobalAmount = descGlobalTipo === "fijo"
      ? Math.min(descGlobalValor, subtotalNum)
      : subtotalNum * (descGlobalValor / 100)
  }
  const ivaPct = Number(data.ivaPorcentaje) || 0
  const firmaAprobacion = safe(data.firmaAprobacion)
  const firmaMime = safe(data.firmaMime)
  const fechaAprobacion = fmtDate(data.fechaAprobacion)

  const pdfDoc = await PDFLib.create()
  const { regular: helvetica, bold: helveticaBold } = await embedCustomFonts(pdfDoc)

  const pageW = 595
  const pageH = 842
  const marginL = 45
  const marginR = 45
  const contentWidth = pageW - marginL - marginR
  const footerH = 55 // reserved for footer
  const minY = footerH + 10

  // Helper to right-align text
  const drawTextRight = (pg: ReturnType<typeof pdfDoc.addPage>, text: string, x: number, y: number, size: number, font: typeof helvetica, color: ReturnType<typeof rgb>) => {
    const w = font.widthOfTextAtSize(text, size)
    pg.drawText(text, { x: x - w, y, size, font, color })
  }

  // Draw footer on a page
  const drawFooter = (pg: ReturnType<typeof pdfDoc.addPage>, pageNum: number, totalPages: number) => {
    drawRule(pg, marginL, pageW - marginR, 45)
    pg.drawText(
      firmaAprobacion ? "Documento aprobado por el cliente" : "Gracias por tu confianza",
      { x: marginL, y: 32, size: TYPE.small, font: helvetica, color: MONO.faint }
    )
    const brandW = helveticaBold.widthOfTextAtSize(empresaNombre, TYPE.small)
    pg.drawText(empresaNombre, { x: pageW - marginR - brandW, y: 32, size: TYPE.small, font: helveticaBold, color: MONO.ink })
    if (totalPages > 1) {
      const pgText = `Página ${String(pageNum)} de ${String(totalPages)}`
      const pgW = helvetica.widthOfTextAtSize(pgText, TYPE.fine)
      pg.drawText(pgText, { x: (pageW - pgW) / 2, y: 20, size: TYPE.fine, font: helvetica, color: MONO.faint })
    }
  }

  // ====== PAGE 1 ======
  let page = pdfDoc.addPage([pageW, pageH])
  // Declarado aca (no dentro del bloque de items, que ahora es condicional en
  // el informe tecnico) porque el checklist, las condiciones y el footer lo
  // siguen usando mas abajo esté o no la tabla de items.
  const pages: (typeof page)[] = [page]

  let cursor = pageH - 35
  let logoOffset = 0

  // Logo + Company info - vertically centered together
  const embeddedLogo = await embedLogo(pdfDoc, data.logoUrl)
  let logoW = 0
  let logoH = 0
  if (embeddedLogo) {
    // Caja máxima 80x50 (antes 50x50): un logo horizontal ya no queda chico.
    const s = embeddedLogo.scale(1)
    const ratio = Math.min(50 / s.height, 80 / s.width)
    logoW = s.width * ratio
    logoH = s.height * ratio
    logoOffset = logoW + 12
  }

  // Calculate text block height: company name + details line + gap
  const nameSize = 16
  const detailSize = TYPE.small
  const companyDetails: string[] = []
  if (telefonoEmpresa) companyDetails.push(`Tel: ${telefonoEmpresa}`)
  if (direccionEmpresa) companyDetails.push(direccionEmpresa)
  const textBlockH = nameSize + (companyDetails.length > 0 ? detailSize + 6 : 0)

  // Vertically center logo with text block
  const blockH = Math.max(logoH, textBlockH)
  const logoY = cursor - (blockH - logoH) / 2 - logoH
  const textTopY = cursor - (blockH - textBlockH) / 2

  if (embeddedLogo) {
    page.drawImage(embeddedLogo, { x: marginL, y: logoY, width: logoW, height: logoH })
  }


  // Doc-title block (right side): título / número / fecha, como en los
  // demás comprobantes monocromos (REMITO / VENTA / NOTA DE CRÉDITO).
  // El titulo depende de la misma regla que usa la API (lib/cotizacion-informe):
  // cero items y un veredicto que cierra el caso sin presupuesto (IRREPARABLE /
  // SIN_FALLA). Un REPARABLE sin items, o un presupuesto con dictamen, sigue
  // siendo COTIZACIÓN.
  const esInformeTecnico = esInforme({
    cantidadItems: Array.isArray(data.items) ? data.items.length : 0,
    veredicto: data.veredicto,
  })
  const docTitleText = esInformeTecnico ? "INFORME TÉCNICO" : "PRESUPUESTO"
  const docTitleWidth = helveticaBold.widthOfTextAtSize(docTitleText, TYPE.docTitle)
  page.drawText(docTitleText, { x: pageW - marginR - docTitleWidth, y: pageH - 40, size: TYPE.docTitle, font: helveticaBold, color: MONO.ink })
  drawTextRight(page, cotizacionNumber, pageW - marginR, pageH - 62, TYPE.docNumber, helveticaBold, MONO.ink)
  drawTextRight(page, cotizacionDate, pageW - marginR, pageH - 78, TYPE.small, helvetica, MONO.label)

  // Company name and info - aligned to vertical center of logo. Va después
  // del bloque de la derecha: el nombre se achica (16 -> 11pt) y, si hace
  // falta, se corta con "…" para no pisar el título ni el número.
  const empresaX = marginL + logoOffset
  const empresaMaxW =
    pageW - marginR -
    Math.max(
      docTitleWidth,
      helveticaBold.widthOfTextAtSize(cotizacionNumber, TYPE.docNumber),
      helvetica.widthOfTextAtSize(cotizacionDate, TYPE.small),
    ) - 16 - empresaX
  const nombreAjustado = ajustarNombreEncabezado(helveticaBold, empresaNombre, nameSize, 11, empresaMaxW)
  page.drawText(nombreAjustado.text, { x: empresaX, y: textTopY, size: nombreAjustado.size, font: helveticaBold, color: MONO.ink })
  if (companyDetails.length > 0) {
    page.drawText(truncarAncho(helvetica, companyDetails.join("  |  "), detailSize, empresaMaxW), { x: empresaX, y: textTopY - nameSize - 2, size: detailSize, font: helvetica, color: MONO.label })
  }

  // Separator line
  cursor = pageH - 100
  drawRule(page, marginL, pageW - marginR, cursor)
  cursor -= 20

  // ---- Info cards (sin caja: heading tipográfico + columnas planas) ----
  // Si la cotización tiene equipo (PRESUPUESTO) lo dibujamos como card de equipo
  // reemplazando el mini-card de orden. Si es ORDEN ligada, sigue el layout original.
  const equipo = data.equipo
  const hasEquipo = !!equipo
  const hasOrden = !!data.orden && !hasEquipo
  const hasRightCard = hasEquipo || hasOrden
  const cardGap = 12
  const cardW = hasRightCard ? (contentWidth - cardGap) / 2 : contentWidth
  const infoRowH = 13

  // Calculate client card height
  const clienteLines = 2 + (clienteEmail ? 1 : 0) + (clienteDireccion ? 1 : 0) + (sectorNombre ? 1 : 0)
  const clienteCardH = 16 + clienteLines * infoRowH

  // Client column
  drawSectionLabel(page, helveticaBold, "CLIENTE", marginL + 10, cursor - 12)
  let cy = cursor - 28
  page.drawText(clienteNombre.substring(0, 40), { x: marginL + 10, y: cy, size: TYPE.body, font: helveticaBold, color: MONO.ink })
  cy -= infoRowH
  if (clienteTelefono) {
    page.drawText(`Tel: ${clienteTelefono}`, { x: marginL + 10, y: cy, size: TYPE.small, font: helvetica, color: MONO.label })
    cy -= infoRowH
  }
  if (clienteEmail) {
    page.drawText(clienteEmail.substring(0, 35), { x: marginL + 10, y: cy, size: TYPE.small, font: helvetica, color: MONO.label })
    cy -= infoRowH
  }
  if (clienteDireccion) {
    page.drawText(clienteDireccion.substring(0, 40), { x: marginL + 10, y: cy, size: TYPE.small, font: helvetica, color: MONO.label })
    cy -= infoRowH
  }
  if (sectorNombre) {
    page.drawText(`Sector: ${sectorNombre.substring(0, 30)}`, { x: marginL + 10, y: cy, size: TYPE.small, font: helveticaBold, color: MONO.ink })
  }

  // Equipo column (PRESUPUESTO) — tiene prioridad sobre el mini-card de orden.
  let rightCardH = 0
  if (hasEquipo && equipo) {
    const ox = marginL + cardW + cardGap
    const equipoDispositivo = safe(equipo.dispositivo)
    const equipoMarca = safe(equipo.marca)
    const equipoModelo = safe(equipo.modelo)
    const equipoColor = safe(equipo.color)
    const equipoImei = safe(equipo.imei)
    const equipoSerie = safe(equipo.numeroSerie)
    const equipoProblema = safe(equipo.problemaReportado)

    // Líneas: dispositivo + marca/modelo + color + imei/serie + problema (label + valor)
    const extraLines =
      (equipoMarca || equipoModelo ? 1 : 0) +
      (equipoColor ? 1 : 0) +
      (equipoImei || equipoSerie ? 1 : 0)
    const equipoCardH = Math.max(clienteCardH, 16 + (1 + extraLines + 2) * infoRowH)

    drawSectionLabel(page, helveticaBold, safe(data.vocabulario?.equipo || "Equipo").toUpperCase(), ox + 10, cursor - 12)
    let oy = cursor - 28
    page.drawText(equipoDispositivo.substring(0, 38), { x: ox + 10, y: oy, size: TYPE.body, font: helveticaBold, color: MONO.ink })
    oy -= infoRowH

    if (equipoMarca || equipoModelo) {
      const txt = [equipoMarca, equipoModelo].filter(Boolean).join(" · ")
      page.drawText(txt.substring(0, 40), { x: ox + 10, y: oy, size: TYPE.small, font: helvetica, color: MONO.label })
      oy -= infoRowH
    }
    if (equipoColor) {
      page.drawText(`Color: ${equipoColor}`.substring(0, 40), { x: ox + 10, y: oy, size: TYPE.small, font: helvetica, color: MONO.label })
      oy -= infoRowH
    }
    if (equipoImei || equipoSerie) {
      const txt = equipoImei ? `IMEI: ${equipoImei}` : `${safe(data.vocabulario?.serie || "N° serie")}: ${equipoSerie}`
      page.drawText(txt.substring(0, 40), { x: ox + 10, y: oy, size: TYPE.small, font: helvetica, color: MONO.label })
      oy -= infoRowH
    }

    page.drawText("Problema reportado", { x: ox + 10, y: oy, size: TYPE.small, font: helvetica, color: MONO.label })
    oy -= infoRowH
    page.drawText(equipoProblema.substring(0, 45), { x: ox + 10, y: oy, size: TYPE.body, font: helvetica, color: MONO.ink })

    rightCardH = equipoCardH
  } else if (data.orden) {
    const ox = marginL + cardW + cardGap
    const ordenCardH = Math.max(clienteCardH, 16 + 4 * infoRowH)

    drawSectionLabel(page, helveticaBold, `ORDEN #${safe(data.orden.numeroOrden)}`, ox + 10, cursor - 12)
    let oy = cursor - 28
    page.drawText("Equipo", { x: ox + 10, y: oy, size: TYPE.small, font: helvetica, color: MONO.label })
    oy -= infoRowH
    page.drawText(safe(data.orden.dispositivo).substring(0, 35), { x: ox + 10, y: oy, size: TYPE.body, font: helveticaBold, color: MONO.ink })
    oy -= infoRowH
    page.drawText("Problema reportado", { x: ox + 10, y: oy, size: TYPE.small, font: helvetica, color: MONO.label })
    oy -= infoRowH
    page.drawText(safe(data.orden.problemaReportado).substring(0, 45), { x: ox + 10, y: oy, size: TYPE.body, font: helvetica, color: MONO.ink })

    rightCardH = ordenCardH
  }

  cursor -= Math.max(clienteCardH, rightCardH || clienteCardH)
  drawRule(page, marginL, pageW - marginR, cursor, { dotted: true })
  cursor -= 12

  // ====== PRESUPUESTO SIN REVISAR ======
  // El equipo no ingresó al taller: el cliente tiene que leer, antes que los
  // precios, que son estimativos.
  if (data.sinRevisar) {
    const detalle = safe(detalleSinRevisar(data.vocabulario?.equipo || "Equipo"))
    const maxW = contentWidth - 20
    const lineas: string[] = []
    let linea = ""
    for (const palabra of detalle.split(/\s+/)) {
      const tentativa = linea ? `${linea} ${palabra}` : palabra
      if (helvetica.widthOfTextAtSize(tentativa, TYPE.body) > maxW && linea) {
        lineas.push(linea)
        linea = palabra
      } else {
        linea = tentativa
      }
    }
    if (linea) lineas.push(linea)

    const boxH = 22 + lineas.length * 12
    page.drawRectangle({
      x: marginL,
      y: cursor - boxH,
      width: contentWidth,
      height: boxH,
      color: MONO.totalBg,
      borderColor: MONO.ink,
      borderWidth: 0.8,
    })
    page.drawText(safe(TITULO_SIN_REVISAR).toUpperCase(), {
      x: marginL + 10, y: cursor - 13, size: TYPE.small, font: helveticaBold, color: MONO.ink,
    })
    let ly = cursor - 26
    for (const l of lineas) {
      page.drawText(l, { x: marginL + 10, y: ly, size: TYPE.body, font: helvetica, color: MONO.ink })
      ly -= 12
    }
    cursor -= boxH + 14
  }

  // ====== DICTAMEN TÉCNICO ======
  // Va antes de la tabla porque en un informe es el cuerpo del documento, y en
  // un presupuesto con dictamen es el encabezado del detalle.
  const tieneDictamen = !!data.veredicto
  if (tieneDictamen || data.presentadoAnte) {
    const VEREDICTO_LABEL: Record<string, string> = {
      REPARABLE: "Reparable",
      IRREPARABLE: "Irreparable",
      SIN_FALLA: "Sin falla detectada",
    }
    const CAUSA_LABEL: Record<string, string> = {
      CAIDA: "Caída",
      LIQUIDO: "Contacto con líquido",
      SOBRETENSION: "Sobretensión eléctrica",
      DESGASTE: "Desgaste por uso",
      USO_INDEBIDO: "Uso indebido",
      FALLA_FABRICA: "Falla de fábrica",
      DESCONOCIDA: "Desconocida",
    }

    // Corta el texto en lineas que entren en el ancho util. Si mas adelante se
    // factoriza un wrapper compartido en este archivo, reemplazar por ese.
    const wrap = (texto: string, maxW: number): string[] => {
      const salida: string[] = []
      let linea = ""
      for (const palabra of texto.split(/\s+/)) {
        const tentativa = linea ? `${linea} ${palabra}` : palabra
        if (helvetica.widthOfTextAtSize(tentativa, TYPE.body) > maxW && linea) {
          salida.push(linea)
          linea = palabra
        } else {
          linea = tentativa
        }
      }
      if (linea) salida.push(linea)
      return salida
    }

    const labelX = marginL + 10
    const valorX = marginL + 130

    drawSectionLabel(page, helveticaBold, tieneDictamen ? "DICTAMEN TÉCNICO" : "PRESENTACIÓN", marginL, cursor)
    cursor -= 4
    drawRule(page, marginL, pageW - marginR, cursor)
    cursor -= 20

    if (data.presentadoAnte) {
      page.drawText("Para ser presentado ante", { x: labelX, y: cursor, size: TYPE.small, font: helvetica, color: MONO.label })
      page.drawText(data.presentadoAnte, { x: valorX, y: cursor, size: TYPE.body, font: helveticaBold, color: MONO.ink })
      cursor -= 17
    }

    if (data.veredicto) {
      page.drawText("Veredicto", { x: labelX, y: cursor, size: TYPE.small, font: helvetica, color: MONO.label })
      page.drawText(VEREDICTO_LABEL[data.veredicto] || data.veredicto, { x: valorX, y: cursor, size: TYPE.body, font: helveticaBold, color: MONO.ink })
      cursor -= 17
    }

    if (data.causaDano) {
      page.drawText("Causa probable del daño", { x: labelX, y: cursor, size: TYPE.small, font: helvetica, color: MONO.label })
      page.drawText(CAUSA_LABEL[data.causaDano] || data.causaDano, { x: valorX, y: cursor, size: TYPE.body, font: helvetica, color: MONO.ink })
      cursor -= 17
    }

    if (data.diagnosticoTecnico) {
      page.drawText("Diagnóstico", { x: labelX, y: cursor, size: TYPE.small, font: helvetica, color: MONO.label })
      cursor -= 15
      for (const linea of wrap(data.diagnosticoTecnico, contentWidth - 20)) {
        // Mismo idiom de paginado que la tabla de items (linea ~577): nueva
        // pagina, se registra en `pages` para el footer, y se resetea el
        // cursor al mismo piso (pageH - 30) contra el mismo limite (minY) que
        // usa el resto del archivo. Sin esto, un diagnostico largo (hasta
        // 4000 caracteres segun el schema) se dibuja fuera de la hoja y
        // desaparece en silencio en cuanto el texto no entra debajo de las
        // tarjetas — sin este chequeo no habia ningun piso.
        if (cursor - 13 < minY) {
          page = pdfDoc.addPage([pageW, pageH])
          pages.push(page)
          cursor = pageH - 30
        }
        page.drawText(linea, { x: labelX, y: cursor, size: TYPE.body, font: helvetica, color: MONO.ink })
        cursor -= 13
      }
    }

    cursor -= 14
  }

  if (!esInformeTecnico) {
    // ====== ITEMS TABLE ======
    // Table column positions (right edge for right-aligned columns)
    const colDesc = marginL + 10
    const colCantR = marginL + 310
    const colUnitR = marginL + 400
    const colSubR = pageW - marginR - 10

    // Header row (sin fill, mayusculas, MONO.label) — factorizado porque se
    // vuelve a dibujar al inicio de cada página de continuación de la tabla.
    const drawItemsTableHeader = (pg: typeof page, yPos: number) => {
      pg.drawText("DESCRIPCIÓN", { x: colDesc, y: yPos, size: TYPE.small, font: helveticaBold, color: MONO.label })
      drawTextRight(pg, "CANT.", colCantR, yPos, TYPE.small, helveticaBold, MONO.label)
      drawTextRight(pg, "P. UNITARIO", colUnitR, yPos, TYPE.small, helveticaBold, MONO.label)
      drawTextRight(pg, "SUBTOTAL", colSubR, yPos, TYPE.small, helveticaBold, MONO.label)
    }

    drawSectionLabel(page, helveticaBold, "DETALLE DE ITEMS", colDesc, cursor)
    cursor -= 4
    drawRule(page, marginL, pageW - marginR, cursor)
    cursor -= 20
    drawItemsTableHeader(page, cursor)
    cursor -= 8
    drawRule(page, marginL, pageW - marginR, cursor)
    cursor -= 17

    // Table rows with multi-page support
    const items = Array.isArray(data.items) ? data.items : []
    // 26pt (vs. the 18pt used by simpler tables elsewhere) to leave room for
    // the optional per-item discount tag on a second line below the
    // description without crowding the hairline separator.
    const rowH = 26
    let pageCount = 1

    for (let i = 0; i < items.length; i++) {
      // Check if we need a new page
      if (cursor - rowH < minY + 180) { // 180 reserved for totals/notes on last items
        // Only add new page if there are more items AND we'd run out of space for totals
        if (cursor - rowH < minY) {
          pageCount++
          page = pdfDoc.addPage([pageW, pageH])
          pages.push(page)
          cursor = pageH - 30

          // Re-draw table header on new page
          drawItemsTableHeader(page, cursor)
          cursor -= 8
          drawRule(page, marginL, pageW - marginR, cursor)
          cursor -= 17
        }
      }

      const item = items[i]
      const unitPrice = Number(item.precioUnitario || item.precio_unitario) || 0
      const unidad = safe(item.unidad) || "Unidad"
      const cantLabel = `${String(item.cantidad || 0)}${unidad !== "Unidad" ? ` ${unidad}` : ""}`.trim()
      const itemSubtotal = Number(item.subtotal) || 0

      // Description - allow longer text
      const tipoRep = safe(item.tipo_repuesto || item.tipoRepuesto)
      const tipoRepLabel = tipoRep && tipoRep !== "NO_APLICA"
        ? ` [${tipoRep === "ALTERNATIVO" ? "ALT" : tipoRep === "RECICLADO" ? "REC" : "ORIG"}]`
        : ""
      const descText = (safe(item.descripcion) + tipoRepLabel).substring(0, 60)
      page.drawText(descText, { x: colDesc, y: cursor, size: TYPE.body, font: helvetica, color: MONO.ink })

      // Item discount indicator
      const itemDescTipo = safe(item.descuento_tipo || item.descuentoTipo)
      const itemDescValor = Number(item.descuento_valor || item.descuentoValor) || 0
      if (itemDescValor > 0) {
        const discText = itemDescTipo === "porcentaje" ? `(-${String(itemDescValor)}%)` : `(-${fmtCurrency(itemDescValor)})`
        page.drawText(discText, { x: colDesc, y: cursor - 12, size: TYPE.fine, font: helvetica, color: MONO.label })
      }

      // Right-aligned numeric columns
      drawTextRight(page, cantLabel, colCantR, cursor, TYPE.body, helvetica, MONO.ink)
      drawTextRight(page, fmtCurrency(unitPrice), colUnitR, cursor, TYPE.body, helvetica, MONO.ink)
      drawTextRight(page, fmtCurrency(itemSubtotal), colSubR, cursor, TYPE.body, helveticaBold, MONO.ink)

      cursor -= rowH
      // Row separator (+10, not +5 — Task 1 established this offset so the
      // hairline clears 9pt text descenders instead of striking through it).
      drawRule(page, marginL, pageW - marginR, cursor + 10)
    }

    cursor -= 12

    // ====== DETALLE / TOTALES ======
    // Full-width label:value rows with hairlines, closing in the sole
    // allowed fill (MONO.totalBg) — same treatment as factura/venta/devolución.
    drawSectionLabel(page, helveticaBold, "DETALLE", marginL, cursor)
    cursor -= 4
    drawRule(page, marginL, pageW - marginR, cursor)
    cursor -= 20

    page.drawText("Subtotal", { x: marginL + 10, y: cursor, size: TYPE.body, font: helvetica, color: MONO.label })
    drawTextRight(page, fmtCurrency(subtotalNum), pageW - marginR - 10, cursor, TYPE.body, helvetica, MONO.ink)
    cursor -= 18
    drawRule(page, marginL, pageW - marginR, cursor + 10)

    if (descGlobalAmount > 0) {
      const descLabel = descGlobalTipo === "porcentaje" ? `Descuento (${String(descGlobalValor)}%)` : "Descuento"
      page.drawText(descLabel, { x: marginL + 10, y: cursor, size: TYPE.body, font: helvetica, color: MONO.label })
      drawTextRight(page, `-${fmtCurrency(descGlobalAmount)}`, pageW - marginR - 10, cursor, TYPE.body, helvetica, MONO.ink)
      cursor -= 18
      drawRule(page, marginL, pageW - marginR, cursor + 10)
    }

    if (ivaPct > 0) {
      page.drawText(`IVA (${String(ivaPct)}%)`, { x: marginL + 10, y: cursor, size: TYPE.body, font: helvetica, color: MONO.label })
      drawTextRight(page, fmtCurrency(ivaNum), pageW - marginR - 10, cursor, TYPE.body, helvetica, MONO.ink)
      cursor -= 18
      drawRule(page, marginL, pageW - marginR, cursor + 10)
    }

    cursor -= 5

    // Total (barra MONO.totalBg — la única área con relleno permitida)
    page.drawRectangle({ x: marginL, y: cursor - 8, width: contentWidth, height: 28, color: MONO.totalBg })
    page.drawText("TOTAL", { x: marginL + 10, y: cursor, size: TYPE.total, font: helveticaBold, color: MONO.ink })
    drawTextRight(page, fmtCurrency(totalNum), pageW - marginR - 10, cursor, TYPE.total, helveticaBold, MONO.ink)

    cursor -= 35
  }

  // ====== VALIDITY BANNER ======
  // Outlined callout (no fill available besides MONO.totalBg, which is
  // reserved for the total bar) — the border alone carries the emphasis.
  if (fechaVencimiento) {
    const bannerH = 24
    page.drawRectangle({ x: marginL, y: cursor - bannerH, width: contentWidth, height: bannerH, borderColor: MONO.rule, borderWidth: RULE_WIDTH })
    const validText = `Presupuesto válido hasta el ${fechaVencimiento}`
    const validW = helveticaBold.widthOfTextAtSize(validText, TYPE.body)
    page.drawText(validText, { x: marginL + (contentWidth - validW) / 2, y: cursor - bannerH + 8, size: TYPE.body, font: helveticaBold, color: MONO.ink })
    cursor -= bannerH + 10
  }

  // ====== CHECKLIST (solo para PRESUPUESTO con checklist) ======
  if (data.checklist && Array.isArray(data.checklist.items) && data.checklist.items.length > 0) {
    const chk = data.checklist
    // Agrupar por categoría para visualización
    const byCat: Record<string, Array<{ label: string; valor: string }>> = {}
    for (const it of chk.items) {
      const cat = it.categoria || "General"
      if (!byCat[cat]) byCat[cat] = []
      byCat[cat].push({ label: it.label, valor: it.valor })
    }

    // Altura estimada: 24 de header + por categoria (12 titulo + 11 por item) + notas
    let estH = 24
    for (const cat of Object.keys(byCat)) {
      estH += 12
      estH += byCat[cat].length * 11
    }
    if (chk.notas) estH += 11

    // Si no entra en la página actual, crear una nueva
    if (cursor - estH < minY) {
      page = pdfDoc.addPage([pageW, pageH])
      pages.push(page)
      cursor = pageH - 30
    }

    drawRule(page, marginL, pageW - marginR, cursor)
    drawSectionLabel(page, helveticaBold, "CHECKLIST DE RECEPCIÓN", marginL + 10, cursor - 12)
    let chY = cursor - 26

    const labelsByCat: Record<string, string> = {
      CONDICION_FISICA: "Condición física",
      ACCESORIOS: "Accesorios",
      FUNCIONAL: "Estado funcional",
      GENERAL: "General",
    }

    for (const [cat, items] of Object.entries(byCat)) {
      page.drawText(labelsByCat[cat] || cat, { x: marginL + 10, y: chY, size: TYPE.small, font: helveticaBold, color: MONO.ink })
      chY -= 11
      for (const it of items) {
        const line = `• ${it.label}: ${it.valor}`.substring(0, 95)
        page.drawText(line, { x: marginL + 16, y: chY, size: TYPE.fine, font: helvetica, color: MONO.label })
        chY -= 11
      }
    }

    if (chk.notas) {
      page.drawText(`Observaciones: ${safe(chk.notas)}`.substring(0, 100), {
        x: marginL + 10, y: chY, size: TYPE.fine, font: helvetica, color: MONO.faint,
      })
    }

    cursor -= estH + 8
  }

  // ====== CONDICIONES TÉCNICAS (solo PRESUPUESTO con condiciones) ======
  if (data.condiciones) {
    const cnd = data.condiciones

    // Wrap diagnóstico into lines
    const diagnostico = safe(cnd.diagnostico)
    const diagLines: string[] = []
    if (diagnostico) {
      let dLine = ""
      for (const word of diagnostico.split(" ")) {
        if (helvetica.widthOfTextAtSize(dLine + " " + word, TYPE.small) < contentWidth - 100) {
          dLine += (dLine ? " " : "") + word
        } else {
          diagLines.push(dLine)
          dLine = word
        }
      }
      if (dLine) diagLines.push(dLine)
    }

    const condRows: Array<{ label: string; value: string }> = []
    if (cnd.plazoEstimadoDias && cnd.plazoEstimadoDias > 0) {
      condRows.push({ label: "Plazo estimado:", value: `${cnd.plazoEstimadoDias} días hábiles` })
    }
    if (cnd.anticipoValor && cnd.anticipoValor > 0) {
      const ant = cnd.anticipoTipo === "fijo"
        ? fmtCurrency(cnd.anticipoValor)
        : `${cnd.anticipoValor}% del total`
      condRows.push({ label: "Anticipo requerido:", value: ant })
    }
    if (cnd.garantiaAlcance && cnd.garantiaAlcance !== "NINGUNA" && cnd.garantiaDias > 0) {
      const alcance = cnd.garantiaAlcance === "AMBOS"
        ? "Repuesto y mano de obra"
        : cnd.garantiaAlcance === "REPUESTO"
          ? "Solo repuesto"
          : "Solo mano de obra"
      condRows.push({ label: "Garantía:", value: `${cnd.garantiaDias} días — ${alcance}` })
    }
    if (cnd.politicaAbandonoDias && cnd.politicaAbandonoDias > 0) {
      condRows.push({ label: "Plazo de retiro:", value: `${cnd.politicaAbandonoDias} días tras aviso de listo` })
    }

    const hasContent = diagLines.length > 0 || condRows.length > 0
    if (hasContent) {
      const estH = 22 + (diagLines.length > 0 ? (12 + diagLines.length * 11 + 4) : 0) + condRows.length * 12 + 6

      if (cursor - estH < minY) {
        page = pdfDoc.addPage([pageW, pageH])
        pages.push(page)
        cursor = pageH - 30
      }

      drawRule(page, marginL, pageW - marginR, cursor)
      drawSectionLabel(page, helveticaBold, "CONDICIONES TÉCNICAS", marginL + 10, cursor - 12)
      let cY = cursor - 26

      if (diagLines.length > 0) {
        page.drawText("Diagnóstico:", { x: marginL + 10, y: cY, size: TYPE.small, font: helveticaBold, color: MONO.ink })
        cY -= 12
        for (const l of diagLines.slice(0, 4)) {
          page.drawText(l, { x: marginL + 16, y: cY, size: TYPE.fine, font: helvetica, color: MONO.label })
          cY -= 11
        }
        cY -= 4
      }

      for (const row of condRows) {
        page.drawText(row.label, { x: marginL + 10, y: cY, size: TYPE.small, font: helveticaBold, color: MONO.ink })
        page.drawText(row.value, { x: marginL + 108, y: cY, size: TYPE.small, font: helvetica, color: MONO.label })
        cY -= 12
      }

      cursor -= estH + 8
    }
  }

  // ====== NOTAS (OBSERVACIONES) ======
  if (notas) {
    // Word-wrap notas
    const notaLines: string[] = []
    let nLine = ""
    for (const word of notas.split(" ")) {
      if (helvetica.widthOfTextAtSize(nLine + " " + word, TYPE.body) < contentWidth - 20) {
        nLine += (nLine ? " " : "") + word
      } else {
        notaLines.push(nLine)
        nLine = word
      }
    }
    if (nLine) notaLines.push(nLine)
    const displayedNotaLines = notaLines.slice(0, 4)

    drawSectionLabel(page, helveticaBold, "OBSERVACIONES", marginL + 10, cursor - 10)
    let nY = cursor - 24
    for (const l of displayedNotaLines) {
      page.drawText(l, { x: marginL + 10, y: nY, size: TYPE.body, font: helvetica, color: MONO.ink })
      nY -= 12
    }
    cursor -= 24 + displayedNotaLines.length * 12 + 6
  }

  // ====== TERMINOS ======
  // Fine-print entero (heading + líneas) en MONO.faint — mismo tratamiento
  // que el bloque de términos de generateOrdenPDF: sin caja, sin regla.
  if (terminos) {
    const tLines: string[] = []
    let tLine = ""
    for (const word of terminos.split(" ")) {
      if (helvetica.widthOfTextAtSize(tLine + " " + word, TYPE.fine) < contentWidth - 20) {
        tLine += (tLine ? " " : "") + word
      } else {
        tLines.push(tLine)
        tLine = word
      }
    }
    if (tLine) tLines.push(tLine)
    const displayedTerminos = tLines.slice(0, 8)

    page.drawText("TÉRMINOS Y CONDICIONES", { x: marginL + 10, y: cursor - 9, size: TYPE.sectionLabel, font: helveticaBold, color: MONO.faint })
    let tY = cursor - 21
    for (const l of displayedTerminos) {
      page.drawText(l, { x: marginL + 10, y: tY, size: TYPE.fine, font: helvetica, color: MONO.faint })
      tY -= 10
    }
    cursor -= 21 + displayedTerminos.length * 10 + 8
  }

  // ====== FIRMA (if approved) ======
  // Mismo tratamiento que el bloque de firmas de entrega: caja con contorno
  // (sin relleno), heading tipográfico y subrayado en MONO.ink.
  if (firmaAprobacion && firmaMime) {
    const sigBoxW = 200
    const sigBoxH = 85
    const sigBoxX = pageW - marginR - sigBoxW

    page.drawRectangle({ x: sigBoxX, y: cursor - sigBoxH, width: sigBoxW, height: sigBoxH, borderColor: MONO.rule, borderWidth: RULE_WIDTH })
    drawSectionLabel(page, helveticaBold, "Firma del cliente", sigBoxX + 12, cursor - 12)

    try {
      const sigBytes = Uint8Array.from(atob(firmaAprobacion), c => c.charCodeAt(0))
      const sigImg = firmaMime.includes("png")
        ? await pdfDoc.embedPng(sigBytes)
        : await pdfDoc.embedJpg(sigBytes)
      const ss = sigImg.scale(1)
      const ratio = Math.min((sigBoxW - 40) / ss.width, 35 / ss.height)
      const sigW = ss.width * ratio
      const sigH = ss.height * ratio
      page.drawImage(sigImg, { x: sigBoxX + (sigBoxW - sigW) / 2, y: cursor - sigBoxH + 35, width: sigW, height: sigH })
    } catch { /* ignore sig errors */ }

    drawRule(page, sigBoxX + 20, sigBoxX + sigBoxW - 20, cursor - sigBoxH + 30, { color: MONO.ink })
    page.drawText(clienteNombre.substring(0, 25), { x: sigBoxX + 20, y: cursor - sigBoxH + 18, size: TYPE.fine, font: helvetica, color: MONO.ink })
    if (fechaAprobacion) {
      page.drawText(`Aprobado: ${fechaAprobacion}`, { x: sigBoxX + 20, y: cursor - sigBoxH + 8, size: TYPE.fine, font: helvetica, color: MONO.label })
    }

    cursor -= sigBoxH + 10
  }

  // ====== FOOTER on all pages ======
  const totalPages = pages.length
  for (let i = 0; i < pages.length; i++) {
    drawFooter(pages[i], i + 1, totalPages)
  }

  const pdfBytes = await pdfDoc.save()
  return Buffer.from(pdfBytes)
}

// ========================================
// COMPROBANTE DE ORDEN DE SERVICIO
// ========================================

interface OrdenPDFData {
  numeroOrden: number
  fechaIngreso: Date
  fechaPrometida?: Date | null
  cliente: {
    nombre: string
    telefono: string
    email?: string | null
    direccion?: string | null
    dni?: string | null
    cuit?: string | null
    razonSocial?: string | null
    tipoCliente?: string | null
  }
  dispositivo: string
  tipoDispositivo: string
  marca?: string | null
  color?: string | null
  imei?: string | null
  problemaReportado: string
  accesorios?: string | null
  codigoAccesoDispositivo?: string | null
  presupuesto?: number | null
  /** Lo que se va a hacer ("Cambio de batería"), un trabajo por línea. En la hoja de recepción reemplaza la etiqueta "Presupuesto estimado". */
  trabajoARealizar?: string | null
  observaciones?: string | null
  nombreEmpresa?: string
  telefonoEmpresa?: string
  direccionEmpresa?: string
  ciudadEmpresa?: string | null
  provinciaEmpresa?: string | null
  codigoPostalEmpresa?: string | null
  logoUrl?: string | null
  moneda?: string
  zonaHoraria?: string
  /** País de la org: define las etiquetas CUIT/NIF y DNI/DNI-NIE del cliente. Sin valor, Argentina. */
  pais?: string | null
  estado?: string
  fechaEntrega?: Date | null
  firmaClienteEntrega?: string | null
  firmaClienteEntregaMime?: string | null
  firmaEncargadoEntrega?: string | null
  firmaEncargadoEntregaMime?: string | null
  entregadoPor?: string | null
  notasEntrega?: string | null
  sector?: string | null
  recepcionTerminos?: string | null
  soloCliente?: boolean // true = solo copia cliente (para compartir por WhatsApp)
  // New fields for enhanced receipt
  publicToken?: string | null
  baseUrl?: string | null
  sena?: number | null
  metodoPagoSena?: string | null
  checklistItems?: Array<{ label: string; valor: boolean | string | null; categoria?: string | null }> | null
  checklistNotas?: string | null
  firmaRecepcion?: string | null
  firmaRecepcionMime?: string | null
  fotosIngreso?: Array<{ url: string; descripcion?: string | null }> | null
  terminologia?: Terminologia
  // Data layer for the orden expediente redesign (Task D2). Consumed by the
  // ENTREGA/RECEPCIÓN sheet drawing code (Tasks D3/D4) — this task only feeds
  // the contract, it draws nothing.
  codigoOrden?: string | null
  diagnostico?: string | null
  costoFinal?: number | null
  totalCobrado?: number | null
  estadoCobro?: string | null
  descuentoCobro?: number | null
  /** Lo que bajaron la deuda las notas de crédito activas (aplicadoNotasCreditoDeOrden). */
  aplicadoNotasCredito?: number | null
  motivoSinCobro?: string | null
  telefonoContacto?: string | null
  /** Flattened from `metadata` JSONB via the tipo de dispositivo's `config.camposExtra`. */
  metadataCampos?: Array<{ label: string; valor: string }> | null
  esReingreso?: boolean
  ordenOrigenNumero?: number | null
  fechaCompletado?: Date | null
  emailEmpresa?: string | null
  sucursal?: { nombre: string; direccion?: string | null; telefono?: string | null } | null
  tecnicoNombre?: string | null
  recibidoPorNombre?: string | null
  /** repuestos_orden — precio de VENTA únicamente, nunca costo. */
  trabajos?: Array<{ nombre: string; cantidad: number; importe: number }> | null
  garantia?: { dias: number; fechaVencimiento: Date; notas?: string | null } | null
  /** cobros_orden no anulados. */
  cobros?: Array<{ fecha: Date; metodo: string; referencia?: string | null; monto: number }> | null
  /** orden_tiempos_estado: primera ocurrencia de cada estado, ordenado por inicio. */
  timeline?: Array<{ estado: string; fecha: Date }> | null
  /** Avances de la orden marcados "visible para el cliente" (lib/ordenes/avances), del más viejo al más nuevo. Solo salen en la hoja de entrega. */
  avances?: Array<{ fecha: Date; texto: string }> | null
  /** Diagrama de daños de la recepción. El bloque solo se dibuja si hay pins o "sin daños". */
  estadoFisico?: EstadoFisicoPDF | null
  /**
   * Hoja de impresion. Sin valor (o con uno desconocido) es A4: el dibujo de siempre, abajo.
   * A5 y A6 usan el layout de una columna de lib/pdf-orden-compact.ts; A4X2, el ingreso en
   * dos hojas de lib/pdf-orden-dos-hojas.ts.
   */
  paperSize?: OrdenPapel | null
}

export async function generateOrdenPDF(data: OrdenPDFData): Promise<Buffer> {
  // Hoja chica: otro layout (una columna, letra a escala de la hoja, fluye a mas paginas).
  // Import dinamico porque ese modulo importa embedExpedienteFonts de este archivo; A4 no
  // pasa por aca y su camino queda sin tocar.
  const papel = normalizeOrdenPapel(data.paperSize)
  if (papel === "A5" || papel === "A6") {
    const { generateOrdenCompactPDF } = await import("@/lib/pdf-orden-compact")
    return generateOrdenCompactPDF(data, papel)
  }
  // A4 en 2 hojas: solo la orden de ingreso que imprime el taller. La hoja de entrega ya ocupa
  // la A4 entera y no lleva talón, y la versión para compartir no es una impresión.
  const entregada = ESTADOS_COMPLETADOS.has(String(data.estado ?? "").trim().toUpperCase())
  if (papel === "A4X2" && !data.soloCliente && !entregada) {
    const { generateOrdenDosHojasPDF } = await import("@/lib/pdf-orden-dos-hojas")
    return generateOrdenDosHojasPDF(data)
  }

  const term = resolveTerminologia(data.terminologia ?? null)

  // Helper para texto seguro
  const safe = (val: unknown): string => {
    if (val === null || val === undefined) return ""
    if (typeof val === "string") return val.replace(/[\r\n]+/g, " ").trim()
    if (typeof val === "number") return String(val)
    return ""
  }

  const formatDatePDF = (date: Date | string | null | undefined): string => {
    return formatDateValue(date, data.zonaHoraria || DEFAULT_TIMEZONE)
  }

  const formatCurrencyPDF = (amount: number | null | undefined): string => {
    return formatCurrencyValue(amount, (data.moneda as CurrencyCode) || DEFAULT_CURRENCY)
  }

  // Extraer datos de forma segura
  const empresaNombre = safe(data.nombreEmpresa) || "Servicio Técnico"
  const telefonoEmpresa = safe(data.telefonoEmpresa)
  const direccionEmpresa = safe(data.direccionEmpresa)
  const numeroOrden = safe(data.numeroOrden)
  const fechaIngreso = formatDatePDF(data.fechaIngreso)
  const fechaPrometida = formatDatePDF(data.fechaPrometida)

  const cliente = data.cliente || { nombre: "", telefono: "", email: null, direccion: null }
  const clienteNombre = safe(cliente.nombre) || "Sin nombre"
  const clienteTelefono = safe(cliente.telefono) || "Sin teléfono"
  const clienteEmail = safe(cliente.email)

  const dispositivo = safe(data.dispositivo) || "Sin especificar"
  const marca = safe(data.marca)
  const colorDisp = safe(data.color)
  const imei = safe(data.imei)
  const tipoDispositivo = safe(data.tipoDispositivo)
  const problemaReportado = safe(data.problemaReportado) || "Sin descripción"

  // ---- Equipo line + identifier label, shared by every render site in the
  // expediente paths (ENTREGA sheet, RECEPCIÓN client part, business stub) ----
  // Marca-first, space-joined with dispositivo; color trails after a middot.
  // Each stage skips absent parts gracefully via filter(Boolean).
  const equipoTitle = [[marca, dispositivo].filter(Boolean).join(" "), colorDisp].filter(Boolean).join(" · ")
  // Identifier label: phones show "IMEI", everything else shows the org's
  // terminología "serie" label (defaults to "Número de serie" — see
  // lib/terminologia.ts). Match is case/accent-insensitive against a small
  // set of phone-ish tipoDispositivo names — that field is a display name
  // (org-customizable "nombre" from tipos_dispositivo, or a formatted
  // fallback — see lib/device-types.ts:getDeviceTypeLabel), never a fixed
  // enum. Matched on WHOLE TOKENS, not substrings: a naive .includes() check
  // made "Automóvil" match "móvil" (false positive, review finding) —
  // normalize, split on non-alphanumerics, and compare each token for
  // equality against the phone set instead, so "Automóvil" (one token,
  // "automovil") never matches while "Teléfono móvil" (two tokens,
  // "telefono" + "movil") still does.
  const normalizeForMatch = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  const PHONE_TIPO_TOKENS = new Set(["celular", "telefono", "smartphone", "movil"])
  const tipoDispositivoTokens = normalizeForMatch(tipoDispositivo).split(/[^a-z0-9]+/).filter(Boolean)
  const isTipoDispositivoTelefono = tipoDispositivoTokens.some((tok) => PHONE_TIPO_TOKENS.has(tok))
  const identificadorLabel = isTipoDispositivoTelefono ? "IMEI" : t(term, "serie")
  const accesorios = safe(data.accesorios)
  const codigoAccesoDispositivo = safe(data.codigoAccesoDispositivo)
  const presupuesto = data.presupuesto ? formatCurrencyPDF(data.presupuesto) : ""

  // Crear documento PDF — hoja RECEPCIÓN (expediente): parte cliente arriba,
  // línea de corte, talón interno del negocio abajo — todo en UNA página A4.
  // Fuente del diseño: .tmp-preview/mockups/orden-maximal.html, Hoja 2 (.sheet.rx).
  // Reemplaza el viejo par "copia cliente" + "copia local" + su merge vía
  // embedPages (ver git history de Task D3) por dibujo directo de ambas
  // zonas en la misma página — ya no hace falta escalar/incrustar.
  const pdfDoc = await PDFLib.create()
  const page = pdfDoc.addPage([595, 842]) // A4
  const { width, height } = page.getSize()

  // Fuentes del expediente (Archivo + Plex Mono) — Task D1. Inter
  // (embedCustomFonts) used to be embedded here too, solely for the
  // FOTOS DE INGRESO page appended below — that page is gone (Item 6:
  // photos no longer print anywhere, they live in seguimiento only), so
  // the Inter embed for this generator went with it.
  const {
    archivoRegular,
    archivoBold,
    archivoBlack,
    archivoCondensedBold,
    archivoCondensedBlack,
    plexMonoRegular,
  } = await embedExpedienteFonts(pdfDoc)

  const tz = data.zonaHoraria || DEFAULT_TIMEZONE

  // ---- Datos del expediente (Task D2) que esta hoja consume ----
  const codigoOrden = safe(data.codigoOrden)
  const recibidoPorNombre = safe(data.recibidoPorNombre)
  const tecnicoNombre = safe(data.tecnicoNombre)
  const telefonoContacto = safe(data.telefonoContacto)
  const sucursalNombre = data.sucursal ? safe(data.sucursal.nombre) : ""
  const sucursalDireccion = data.sucursal ? safe(data.sucursal.direccion) : ""
  const sucursalTelefono = data.sucursal ? safe(data.sucursal.telefono) : ""
  const clienteDni = safe(cliente.dni)
  const clienteCuit = safe(cliente.cuit)
  const labelIdFiscal = getTaxIdLabel(data.pais)
  const labelIdPersonal = getPersonalIdLabel(data.pais)
  const clienteRazonSocial = safe(cliente.razonSocial)
  const clienteTipoCliente = safe(cliente.tipoCliente)
  const metadataCampos = Array.isArray(data.metadataCampos) ? data.metadataCampos : []
  const timelineRaw = Array.isArray(data.timeline) ? data.timeline : []
  const numeroOrdenPadded = `#${String(numeroOrden).padStart(4, "0")}`
  const estadoRaw = safe(data.estado).toUpperCase()
  const estadoDisplay = (estadoRaw || "RECIBIDO").replace(/_/g, " ")

  // ---- Helpers locales de esta hoja ----
  const rxMargin = 28 // ~10mm, como el mockup
  const rxContentW = width - rxMargin * 2

  const rxWrap = (text: string, font: PDFFont, size: number, maxWidth: number): string[] => {
    const lines: string[] = []
    let line = ""
    for (const word of text.split(" ")) {
      const testLine = line ? `${line} ${word}` : word
      if (font.widthOfTextAtSize(testLine, size) <= maxWidth) {
        line = testLine
      } else {
        if (line) lines.push(line)
        line = word
      }
    }
    if (line) lines.push(line)
    return lines
  }

  const rxTruncate = (text: string, font: PDFFont, size: number, maxWidth: number): string => {
    if (font.widthOfTextAtSize(text, size) <= maxWidth) return text
    let t2 = text
    while (t2.length > 0 && font.widthOfTextAtSize(t2 + "…", size) > maxWidth) t2 = t2.slice(0, -1)
    return t2 + "…"
  }

  // rxWrap + tope de renglones. Si el texto no entra, el último renglón
  // termina en "…": un corte nunca pasa por texto completo.
  const rxWrapClamp = (text: string, font: PDFFont, size: number, maxWidth: number, maxLines: number): string[] => {
    const all = rxWrap(text, font, size, maxWidth)
    if (all.length <= maxLines) return all
    const kept = all.slice(0, maxLines)
    const last = kept[maxLines - 1]
    kept[maxLines - 1] = font.widthOfTextAtSize(`${last}…`, size) <= maxWidth ? `${last}…` : rxTruncate(last, font, size, maxWidth)
    return kept
  }

  const rxDrawRight = (pg: typeof page, text: string, xRight: number, y: number, size: number, font: PDFFont, color: RGB) => {
    const w = font.widthOfTextAtSize(text, size)
    pg.drawText(text, { x: xRight - w, y, size, font, color })
  }

  // Corre varios segmentos (texto+fuente propios, p.ej. un prefijo en negrita
  // seguido de texto regular) sobre UNA misma línea de base. Cada segmento
  // sigue siendo un string completo en su propio drawText — no se trocea
  // ningún string individual entre llamadas.
  const rxDrawRun = (pg: typeof page, segments: Array<{ text: string; font: PDFFont; color?: RGB }>, x: number, y: number, size: number): number => {
    let cx = x
    for (const seg of segments) {
      if (!seg.text) continue
      pg.drawText(seg.text, { x: cx, y, size, font: seg.font, color: seg.color ?? MONO.ink })
      cx += seg.font.widthOfTextAtSize(seg.text, size)
    }
    return cx - x
  }

  // Nota: NO usar Intl.DateTimeFormat con { day: "2-digit", month: "2-digit",
  // hour: "2-digit", minute: "2-digit" } sin year — en builds Node con
  // small-icu (Windows dev) esa combinación pierde el cero a la izquierda del
  // mes y cae a reloj de 12 hs pese al locale es-AR (confirmado en este
  // entorno: ICU 78.3 → "12/8, 01:16 p. m." en vez de "12/08 14:32"). Se
  // arma el string a mano con getZonedParts (ya DST-safe, mismo helper que
  // usa el resto de lib/timezone.ts) para no depender de esa resolución.
  const pad2 = (n: number): string => String(n).padStart(2, "0")
  const formatTimelineDate = (d: Date): string => {
    if (Number.isNaN(d.getTime())) return ""
    const { day, month, hour, minute } = getZonedParts(d, tz)
    return `${pad2(day)}/${pad2(month)} ${pad2(hour)}:${pad2(minute)}`
  }

  // Excepción LOCAL de esta hoja (ver Global Constraints de Task D3): un
  // relleno sólido MONO.ink + texto blanco, normalmente reservado a
  // MONO.totalBg. Solo se usa para el tag de estado, el paso activo del
  // timeline y la celda de saldo del money3 — nada más en este archivo.
  const rxInkFill = (pg: typeof page, x: number, y: number, w: number, h: number) => {
    pg.drawRectangle({ x, y, width: w, height: h, color: MONO.ink })
  }

  // Íconos dibujados a mano (líneas/círculos), NO como glifo de texto: Archivo
  // Bold no trae los glifos ✓ (U+2713) ni ✂ (U+2702) en el subset embebido —
  // pdf-lib los sustituye por .notdef (un tofu ☐), confirmado al rasterizar
  // el sample. Un ícono vectorial es inmune a la cobertura de la fuente.
  const rxDrawCheck = (pg: typeof page, x: number, y: number, color: RGB) => {
    pg.drawLine({ start: { x, y: y + 1.6 }, end: { x: x + 1.5, y: y - 0.6 }, thickness: 0.9, color })
    pg.drawLine({ start: { x: x + 1.5, y: y - 0.6 }, end: { x: x + 4.2, y: y + 3.2 }, thickness: 0.9, color })
  }
  const rxDrawScissors = (pg: typeof page, x: number, y: number, color: RGB) => {
    const pivotX = x + 7
    pg.drawLine({ start: { x: pivotX, y }, end: { x: pivotX + 4, y }, thickness: 0.9, color })
    pg.drawLine({ start: { x: pivotX, y }, end: { x, y: y + 3 }, thickness: 0.9, color })
    pg.drawLine({ start: { x: pivotX, y }, end: { x, y: y - 3 }, thickness: 0.9, color })
    pg.drawCircle({ x, y: y + 3, size: 1.5, borderColor: color, borderWidth: 0.8 })
    pg.drawCircle({ x, y: y - 3, size: 1.5, borderColor: color, borderWidth: 0.8 })
  }

  // Grilla de celdas con borde (replica el `.grid`/`.cell` del mockup: borde
  // fino MONO.rule alrededor + separador entre columnas). La altura de la
  // fila la define el contenido más alto entre las celdas pasadas.
  type RxCellLine = { text: string; font: PDFFont; size: number; color: RGB }
  type RxCell = { x: number; width: number; label: string; lines: RxCellLine[] }
  const rxCellPadX = 8
  const rxCellPadY = 7
  // Pure height calc, split out from the draw call below (fix: orden-a4-fijo)
  // so callers can measure a row's height BEFORE anything is drawn — the
  // RECEPCIÓN client part needs the business stub's total height ahead of
  // time to anchor the ✂ cut line to the bottom-margin-pinned stub. Both
  // this and rxDrawGridRow compute the identical number off the same cell
  // data, so a pre-measured height always matches what actually gets drawn.
  const rxGridRowHeight = (cells: RxCell[]): number => {
    let maxContentH = 0
    for (const cell of cells) {
      const h = 12 + cell.lines.length * 10
      if (h > maxContentH) maxContentH = h
    }
    return maxContentH + rxCellPadY * 2
  }
  const rxDrawGridRow = (cells: RxCell[], topY: number): number => {
    const rowH = rxGridRowHeight(cells)
    page.drawRectangle({ x: rxMargin, y: topY - rowH, width: rxContentW, height: rowH, borderColor: MONO.rule, borderWidth: RULE_WIDTH })
    for (let i = 1; i < cells.length; i++) {
      page.drawLine({ start: { x: cells[i].x, y: topY }, end: { x: cells[i].x, y: topY - rowH }, thickness: RULE_WIDTH, color: MONO.rule })
    }
    for (const cell of cells) {
      drawSectionLabel(page, archivoBold, cell.label, cell.x + rxCellPadX, topY - rxCellPadY - 6)
      let cy = topY - rxCellPadY - 6 - 12
      for (const line of cell.lines) {
        page.drawText(line.text, { x: cell.x + rxCellPadX, y: cy, size: line.size, font: line.font, color: line.color })
        cy -= 10
      }
    }
    return rowH
  }

  // ============================================================
  // TIMELINE: 7 pasos canónicos, reutilizando el mismo flujo/orden que ya
  // usa la vista pública de seguimiento (lib/seguimiento-state.ts) para que
  // el PDF y esa pantalla nunca queden desincronizados.
  // ============================================================
  const TIMELINE_LABELS = ["Recibido", "Diagnóstico", "Presupuestado", "Aprobado", "En reparación", "Reparado", "Entregado"]
  const foldEstado = (raw: string): string => (raw === "ESPERANDO_REPUESTO" ? "EN_REPARACION" : raw)

  const stepDates: Array<Date | null> = ESTADO_FLOW.map(() => null)
  for (const entry of timelineRaw) {
    const mapped = foldEstado(safe(entry?.estado).toUpperCase())
    const idx = ESTADO_FLOW.indexOf(mapped as (typeof ESTADO_FLOW)[number])
    if (idx < 0) continue
    const fecha = entry.fecha instanceof Date ? entry.fecha : new Date(entry.fecha as unknown as string)
    if (Number.isNaN(fecha.getTime())) continue
    if (!stepDates[idx] || fecha < (stepDates[idx] as Date)) stepDates[idx] = fecha
  }

  // Estados sin paso lineal (CANCELADO, SIN_REPARACION, SIN_FALLA_DETECTADA,
  // ENTREGADO_SIN_REPARACION, ENTREGADO_SIN_COBRO, o vacío/desconocido): se
  // marcan sobre el paso canónico más cercano ya alcanzado según el
  // timeline (o el paso 0 si no hay ninguno), en vez de perderse.
  const estadoNormFolded = foldEstado(estadoRaw)
  const canonicalIdx = ESTADO_FLOW.indexOf(estadoNormFolded as (typeof ESTADO_FLOW)[number])
  let currentStepIndex = 0
  let nonCanonicalTag = ""
  if (canonicalIdx >= 0) {
    currentStepIndex = canonicalIdx
  } else {
    for (let i = ESTADO_FLOW.length - 1; i >= 0; i--) {
      if (stepDates[i]) { currentStepIndex = i; break }
    }
    nonCanonicalTag = estadoDisplay
  }

  // Sheet selection (Task D4): terminal delivery estados print the full
  // ENTREGA expediente sheet (client-facing, one page, no cut line, no
  // stub, access code never rendered) instead of the RECEPCIÓN sheet below.
  // Local alias (fix final-review D7): `ESTADOS_COMPLETADOS` here is the Set
  // from lib/seguimiento-state.ts (entrega terminal states). A DIFFERENT
  // `ESTADOS_COMPLETADOS` — an array with a different meaning ("completado
  // exitosamente") — lives in lib/order-states.ts. The alias avoids that
  // name collision confusing readers of this file.
  const ESTADOS_HOJA_ENTREGA = ESTADOS_COMPLETADOS
  const isEntregaSheet = ESTADOS_HOJA_ENTREGA.has(estadoRaw)
  // Estado físico al ingreso: la hoja ENTREGA es una página fija, así que siempre lo lleva aparte.
  const estadoFisico = hayEstadoFisico(data.estadoFisico) ? data.estadoFisico : null
  let estadoFisicoEnPaginaAparte = !!estadoFisico && isEntregaSheet
  const dibujarEstadoFisicoAparte = () => {
    if (!estadoFisico || !estadoFisicoEnPaginaAparte) return
    const pageEf = pdfDoc.addPage([595, 842])
    const efFonts = { regular: archivoRegular, bold: archivoBold }
    pageEf.drawText(`Orden ${numeroOrdenPadded}`, { x: rxMargin, y: height - rxMargin - 8, size: 8, font: archivoBold, color: MONO.label })
    dibujarEstadoFisico(pageEf, estadoFisico, { x: rxMargin, y: height - rxMargin - 24, w: rxContentW }, efFonts)
  }

  // ---- Términos: el PDF para compartir los lleva enteros y en letra grande (se mira en el
  // celular, sumar páginas no gasta papel); la hoja impresa los muestra en letra chica, hasta 6
  // renglones, y avisa cuando no entraron todos. ----
  const terminosList = parseRecepcionTerminos(data.recepcionTerminos)
  const conSeguimiento = !!(data.publicToken && data.baseUrl)
  const AVISO_TERMINOS_CORTADOS = conSeguimiento
    ? "Hay más términos: leelos completos escaneando el código QR o pedilos en el local."
    : "Hay más términos: pedilos completos en el local."
  const terminosParaCompartir = async (pg: typeof page | null, y: number): Promise<number> => {
    // Import dinámico por lo mismo que las otras hojas: ese módulo termina importando a este.
    const { dibujarTerminosCompletos } = await import("@/lib/pdf-terminos")
    return dibujarTerminosCompletos(pdfDoc, { page: pg, y, terminos: terminosList, numero: numeroOrdenPadded, regular: archivoRegular, bold: archivoBold })
  }

  if (isEntregaSheet) {
    // ============================================================
    // HOJA ENTREGA — expediente completo (Task D4)
    // ============================================================
    // Reemplaza, para ENTREGADO/ENTREGADO_SIN_REPARACION/ENTREGADO_SIN_COBRO,
    // la hoja RECEPCIÓN de más abajo: un único documento client-facing (sin
    // corte, sin talón interno, sin código de acceso) — el legajo completo
    // que se entrega al cliente al cerrar la orden. Fuente del diseño:
    // .tmp-preview/mockups/orden-maximal.html, Hoja 1.
    let ey = height - rxMargin

    // ---- Header: logo + empresa/sucursal + idbox (#numero, código, tag de
    // estado ink-fill, línea de reingreso) ----
    const headerTopY = ey
    const logoBoxSize = 57 // ~20mm (was 42pt/~15mm) — Item 5 header redesign: bigger logo

    const enLogo = await embedLogo(pdfDoc, data.logoUrl)
    // Marco de alto fijo y ancho según la proporción del logo (lib/pdf-logo.ts).
    const enLogoMarco = enLogo ? marcoLogo(enLogo.scale(1), logoBoxSize, 5) : null
    if (enLogo && enLogoMarco) {
      page.drawRectangle({ x: rxMargin, y: headerTopY - logoBoxSize, width: enLogoMarco.anchoMarco, height: logoBoxSize, borderColor: MONO.ink, borderWidth: 1 })
      page.drawImage(enLogo, { x: rxMargin + enLogoMarco.dx, y: headerTopY - logoBoxSize + enLogoMarco.dy, width: enLogoMarco.ancho, height: enLogoMarco.alto })
    }

    const bizX = rxMargin + (enLogoMarco ? enLogoMarco.anchoMarco + 12 : 0)

    const reingresoLabelEn = data.esReingreso && data.ordenOrigenNumero
      ? `Reingreso de #${String(data.ordenOrigenNumero).padStart(4, "0")}`
      : ""

    const numSizeEn = 20
    const numWEn = archivoCondensedBlack.widthOfTextAtSize(numeroOrdenPadded, numSizeEn)
    const codeWEn = codigoOrden ? plexMonoRegular.widthOfTextAtSize(codigoOrden, 8) : 0
    const tagLabelEn = estadoDisplay.toUpperCase()
    const tagWEn = archivoBold.widthOfTextAtSize(tagLabelEn, 7) + 10
    const reingresoWEn = reingresoLabelEn ? archivoRegular.widthOfTextAtSize(reingresoLabelEn, 7.5) : 0
    const idboxReservedEn = Math.max(numWEn, codeWEn, tagWEn, reingresoWEn) + 4
    const bizMaxWidthEn = (width - rxMargin) - idboxReservedEn - 10 - bizX

    const bizNameSizeEn = 15 // was 13 — Item 5 header redesign
    const bizNameYEn = headerTopY - 13
    const bizNameTextEn = rxTruncate(empresaNombre, archivoBlack, bizNameSizeEn, bizMaxWidthEn)
    page.drawText(bizNameTextEn, { x: bizX, y: bizNameYEn, size: bizNameSizeEn, font: archivoBlack, color: MONO.ink })
    // Sucursal name (Item 3 header redesign): used to open the combined
    // contact line below — that line is now 3 dedicated dirección/ciudad/
    // teléfono rows with no room left for it, so it moves up beside the org
    // name instead, small.
    if (sucursalNombre) {
      const bizNameWEn = archivoBlack.widthOfTextAtSize(bizNameTextEn, bizNameSizeEn)
      const sucursalMaxWEn = bizMaxWidthEn - bizNameWEn - 6
      if (sucursalMaxWEn > 20) {
        page.drawText(rxTruncate(sucursalNombre, archivoRegular, 8, sucursalMaxWEn), { x: bizX + bizNameWEn + 6, y: bizNameYEn + 1, size: 8, font: archivoRegular, color: MONO.label })
      }
    }
    // Shop contact block: 3 stacked lines — dirección / ciudad(, provincia) /
    // teléfono — replacing the old single wrapped "sucursal · dirección ·
    // teléfono[ · email]" line (Item 3 header redesign). Each line is
    // skipped when its source data is absent, same as the old join did.
    const direccionLineEn = sucursalDireccion || direccionEmpresa
    const ciudadLineEn = [safe(data.ciudadEmpresa), safe(data.provinciaEmpresa)].filter(Boolean).join(", ")
    const telefonoLineEn = sucursalTelefono || telefonoEmpresa
    const shopLinesEn = [direccionLineEn, ciudadLineEn, telefonoLineEn].filter(Boolean)
    const shopLineSizeEn = 8.5 // was 7.5 — Item 5 header redesign
    let bizYEn = bizNameYEn - bizNameSizeEn - 1
    for (const l of shopLinesEn) {
      page.drawText(rxTruncate(l, archivoRegular, shopLineSizeEn, bizMaxWidthEn), { x: bizX, y: bizYEn, size: shopLineSizeEn, font: archivoRegular, color: MONO.label })
      bizYEn -= 11
    }

    const idboxRightEn = width - rxMargin
    rxDrawRight(page, numeroOrdenPadded, idboxRightEn, headerTopY - 16, numSizeEn, archivoCondensedBlack, MONO.ink)
    let idboxYEn = headerTopY - 27
    if (codigoOrden) {
      rxDrawRight(page, codigoOrden, idboxRightEn, idboxYEn, 8, plexMonoRegular, MONO.label)
      idboxYEn -= 12
    } else {
      idboxYEn -= 4
    }
    // Tag de estado — relleno ink local (excepción de esta hoja, ver Global
    // Constraints Task D3/D4).
    rxInkFill(page, idboxRightEn - tagWEn, idboxYEn - 12, tagWEn, 12)
    page.drawText(tagLabelEn, { x: idboxRightEn - tagWEn + 5, y: idboxYEn - 9, size: 7, font: archivoBold, color: MONO.white })
    idboxYEn -= 12
    if (reingresoLabelEn) {
      rxDrawRight(page, reingresoLabelEn, idboxRightEn, idboxYEn - 9, 7.5, archivoRegular, MONO.label)
      idboxYEn -= 11
    }

    const headerHEn = Math.max(logoBoxSize, 46 + (reingresoLabelEn ? 11 : 0))
    const headerBottomYEn = Math.min(headerTopY - headerHEn, bizYEn, idboxYEn)
    ey = headerBottomYEn - 8
    drawRule(page, rxMargin, width - rxMargin, ey, { color: MONO.ink, thickness: 1.4 })
    ey -= 10

    // ---- Timeline: los 7 pasos, alcanzados con ✓ + fecha, el paso final
    // con relleno ink (mismo mecanismo que la hoja RECEPCIÓN) ----
    const timelineHEn = 24
    const timelineTopEn = ey
    const colWEn = rxContentW / 7
    page.drawRectangle({ x: rxMargin, y: timelineTopEn - timelineHEn, width: rxContentW, height: timelineHEn, borderColor: MONO.ink, borderWidth: 1 })
    for (let i = 0; i < 7; i++) {
      const colX = rxMargin + i * colWEn
      const isOn = i === currentStepIndex
      const isDone = i < currentStepIndex && !!stepDates[i]
      if (isOn) rxInkFill(page, colX, timelineTopEn - timelineHEn, colWEn, timelineHEn)
      if (i > 0) {
        page.drawLine({ start: { x: colX, y: timelineTopEn }, end: { x: colX, y: timelineTopEn - timelineHEn }, thickness: RULE_WIDTH, color: isOn ? MONO.ink : MONO.rule })
      }
      const labelColor = isOn ? MONO.white : (isDone ? MONO.ink : MONO.faint)
      const dateColor = isOn ? MONO.white : (isDone ? MONO.label : MONO.faint)
      const stepLabelSize = 6
      const checkW = isDone ? 6 : 0
      const stepLabelTrunc = rxTruncate(TIMELINE_LABELS[i].toUpperCase(), archivoBold, stepLabelSize, colWEn - 4 - checkW)
      const labelW = archivoBold.widthOfTextAtSize(stepLabelTrunc, stepLabelSize)
      const blockX = colX + (colWEn - (labelW + checkW)) / 2
      if (isDone) rxDrawCheck(page, blockX, timelineTopEn - 8.7, labelColor)
      page.drawText(stepLabelTrunc, { x: blockX + checkW, y: timelineTopEn - 10, size: stepLabelSize, font: archivoBold, color: labelColor })
      let dateText = "—"
      if (isOn && nonCanonicalTag) {
        dateText = rxTruncate(nonCanonicalTag, archivoRegular, 6, colWEn - 4)
      } else if (stepDates[i]) {
        dateText = formatTimelineDate(stepDates[i] as Date)
      }
      const dateW = archivoRegular.widthOfTextAtSize(dateText, 6)
      page.drawText(dateText, { x: colX + (colWEn - dateW) / 2, y: timelineTopEn - 19, size: 6, font: archivoRegular, color: dateColor })
    }
    ey = timelineTopEn - timelineHEn - 10

    // ---- Grid: Cliente | Equipo ----
    const colGridWEn = rxContentW / 2
    const isEmpresaEn = clienteTipoCliente.toUpperCase() === "EMPRESA" && !!clienteRazonSocial
    const clienteLinesEn: RxCellLine[] = []
    // Fix final-review D9: width-aware truncation (rxTruncate) instead of a
    // flat .substring(0, 60) — razón social + CUIT is free-length and could
    // overflow the grid cell by ~5pt at 9pt bold before this.
    const clienteNameMaxWEn = colGridWEn - rxCellPadX * 2
    if (isEmpresaEn) {
      const idSuffix = clienteCuit ? ` · ${labelIdFiscal} ${clienteCuit}` : ""
      clienteLinesEn.push({ text: rxTruncate(`${clienteRazonSocial}${idSuffix}`, archivoBold, 9, clienteNameMaxWEn), font: archivoBold, size: 9, color: MONO.ink })
      const contactSuffix = clienteDni ? ` · ${labelIdPersonal} ${clienteDni}` : ""
      clienteLinesEn.push({ text: `Contacto: ${clienteNombre}${contactSuffix}`.substring(0, 60), font: archivoRegular, size: 8, color: MONO.label })
    } else {
      const idSuffix = clienteDni ? ` · ${labelIdPersonal} ${clienteDni}` : (clienteCuit ? ` · ${labelIdFiscal} ${clienteCuit}` : "")
      clienteLinesEn.push({ text: rxTruncate(`${clienteNombre}${idSuffix}`, archivoBold, 9, clienteNameMaxWEn), font: archivoBold, size: 9, color: MONO.ink })
    }
    const telPartsEn = [clienteTelefono]
    if (telefonoContacto && telefonoContacto !== clienteTelefono) telPartsEn.push(`tel. de esta orden: ${telefonoContacto}`)
    clienteLinesEn.push({ text: telPartsEn.join(" · ").substring(0, 65), font: archivoRegular, size: 8, color: MONO.label })
    if (clienteEmail) clienteLinesEn.push({ text: clienteEmail.substring(0, 50), font: archivoRegular, size: 8, color: MONO.label })

    const equipoLinesEn: RxCellLine[] = []
    equipoLinesEn.push({ text: equipoTitle.substring(0, 55), font: archivoBold, size: 9, color: MONO.ink })
    if (imei) equipoLinesEn.push({ text: `${identificadorLabel} ${imei}`.substring(0, 55), font: plexMonoRegular, size: 8, color: MONO.ink })
    if (metadataCampos.length > 0) {
      const metaText = metadataCampos.map(m => `${m.label}: ${m.valor}`).join(" · ")
      equipoLinesEn.push({ text: metaText.substring(0, 65), font: archivoRegular, size: 7.5, color: MONO.label })
    }

    const rowClienteEquipoEn = rxDrawGridRow([
      { x: rxMargin, width: colGridWEn, label: "Cliente", lines: clienteLinesEn },
      { x: rxMargin + colGridWEn, width: colGridWEn, label: t(term, "equipo"), lines: equipoLinesEn },
    ], ey)
    ey -= rowClienteEquipoEn

    // ---- Falla declarada | Diagnóstico técnico (lado a lado) ----
    const fallaLinesEn: RxCellLine[] = rxWrapClamp(problemaReportado, archivoRegular, 9, colGridWEn - rxCellPadX * 2, 3)
      .map(l => ({ text: l, font: archivoRegular, size: 9, color: MONO.ink }))
    const diagnosticoTextEn = safe(data.diagnostico)
    const diagnosticoLinesEn: RxCellLine[] = diagnosticoTextEn
      ? rxWrapClamp(diagnosticoTextEn, archivoRegular, 9, colGridWEn - rxCellPadX * 2, DIAGNOSTICO_MAX_LINEAS_A4).map(l => ({ text: l, font: archivoRegular, size: 9, color: MONO.ink }))
      : [{ text: "—", font: archivoRegular, size: 9, color: MONO.faint }]
    const rowFallaDiagEn = rxDrawGridRow([
      { x: rxMargin, width: colGridWEn, label: "Falla declarada", lines: fallaLinesEn },
      { x: rxMargin + colGridWEn, width: colGridWEn, label: "Diagnóstico técnico", lines: diagnosticoLinesEn },
    ], ey)
    ey -= rowFallaDiagEn

    // ---- Accesorios recibidos (fila completa) — el código de acceso NUNCA
    // se dibuja en esta hoja (es client-facing; ver Global Constraints D4).
    // Item 6: la columna "Fotos" (conteo de fotosIngreso) se quitó — las
    // fotos ya no imprimen en ningún documento, viven solo en seguimiento.
    const accesoriosLinesEn: RxCellLine[] = accesorios
      ? rxWrapClamp(accesorios, archivoRegular, 9, rxContentW - rxCellPadX * 2, 2).map(l => ({ text: l, font: archivoRegular, size: 9, color: MONO.ink }))
      : [{ text: "—", font: archivoRegular, size: 9, color: MONO.faint }]
    const rowAccFotosEn = rxDrawGridRow([
      { x: rxMargin, width: rxContentW, label: "Accesorios recibidos", lines: accesoriosLinesEn },
    ], ey)
    ey -= rowAccFotosEn

    // ---- Avances de la reparación (solo los marcados visibles para el
    // cliente). Tope de renglones para que la hoja siga entrando en una
    // página: quedan los más recientes y un renglón avisa cuántos se omiten.
    const avancesTextoEn = lineasAvances(data.avances, tz)
    if (avancesTextoEn.length > 0) {
      const { lineas: avancesLineasEn } = recortarAvances(
        avancesTextoEn.map(l => rxWrap(l, archivoRegular, 8.5, rxContentW - rxCellPadX * 2)),
        AVANCES_MAX_LINEAS_A4,
      )
      const rowAvancesEn = rxDrawGridRow([
        {
          x: rxMargin,
          width: rxContentW,
          label: "Avances de la reparación",
          lines: avancesLineasEn.map(l => ({ text: l, font: archivoRegular, size: 8.5, color: l.startsWith("+") ? MONO.faint : MONO.ink })),
        },
      ], ey)
      ey -= rowAvancesEn
    }
    ey -= 8

    // ---- Presupuesto de alto de la hoja ----
    // La hoja es UNA página fija: el pie (firmas, QR, términos) se ancla al
    // margen inferior y la garantía va justo arriba. Los dos se miden acá,
    // antes de dibujar el mid split, para que trabajos, pagos y chequeo se
    // ajusten al lugar que queda en vez de empujar el pie fuera de la hoja.
    const garantiaEn = data.garantia ? (() => {
      const g = data.garantia!
      const garVencEn = formatDatePDF(g.fechaVencimiento)
      const garHeadingEn = `GARANTÍA ${g.dias} DÍAS`
      const garHeadingWEn = archivoCondensedBlack.widthOfTextAtSize(garHeadingEn, 15)
      const garTextXEn = rxMargin + Math.max(garHeadingWEn + 20, 110)
      const garNotasEn = [safe(g.notas), `Presentá este comprobante o el código ${codigoOrden || numeroOrdenPadded} para reclamos.`].filter(Boolean).join(" ")
      const garLinesEn = rxWrapClamp(garNotasEn, archivoRegular, 8.5, rxContentW - (garTextXEn - rxMargin) - 10, 3)
      const garHeightEn = 20 + 10 + garLinesEn.length * 10
      return { garHeadingEn, garVencEn, garTextXEn, garLinesEn, garHeightEn }
    })() : null
    const attrPartsEn: Array<{ label: string; value: string }> = []
    if (recibidoPorNombre) attrPartsEn.push({ label: "Recibió: ", value: recibidoPorNombre })
    if (tecnicoNombre) attrPartsEn.push({ label: "Técnico: ", value: tecnicoNombre })
    const entregadoPorEn = safe(data.entregadoPor)
    if (entregadoPorEn) attrPartsEn.push({ label: "Entregó: ", value: entregadoPorEn })
    const dateSummaryPartsEn = [
      fechaIngreso ? `Ingreso ${fechaIngreso}` : "",
      data.fechaCompletado ? `Completado ${formatDatePDF(data.fechaCompletado)}` : "",
      data.fechaEntrega ? `Entrega ${formatDatePDF(data.fechaEntrega)}` : "",
    ].filter(Boolean).join(" · ")

    const notasEntregaEn = safe(data.notasEntrega)
    const notasEntregaLinesEn = notasEntregaEn ? rxWrapClamp(notasEntregaEn, archivoRegular, 7.5, rxContentW, 2) : []

    // ---- Términos (mismo criterio que la hoja RECEPCIÓN) — computados acá
    // (no donde se dibujan, más abajo) porque su alto entra en la medición
    // del pie que ancla todo el bloque al margen inferior.
    //
    // Quien imprime en A4X2 ya le dio al cliente los términos enteros y en
    // grande al recibir el equipo: acá, en vez de repetirlos en letra 6, un
    // renglón legible dice dónde leerlos. En el PDF para compartir van en la
    // página que sigue.
    const terminosAparteEn = terminosList.length > 0 && (data.soloCliente || papel === "A4X2")
    const terminosFlatEn = terminosAparteEn ? [] : terminosList.flatMap((raw) => rxWrap(raw, archivoRegular, 6, rxContentW))
    const shownTerminosEn = terminosFlatEn.slice(0, 6)
    const avisoTerminosEn = terminosAparteEn
      ? {
          text: data.soloCliente
            ? "Los términos y condiciones completos están en la página siguiente."
            : `Términos y condiciones completos: ${conSeguimiento ? "escaneá el código QR" : "pedilos en el local"}.`,
          size: 9.5,
          alto: 14,
        }
      : terminosFlatEn.length > shownTerminosEn.length
        ? { text: AVISO_TERMINOS_CORTADOS, size: 6.5, alto: 8 }
        : null

    // Alto total del pie, de su propia regla superior hasta el margen
    // inferior de la página — misma cuenta que antes armaba `contentBottomEn`
    // (12 regla->atribución + 20 fila de atribución + notas + 55 bloque QR/
    // firmas + términos + 10 de respiro final), solo que ahora fija DÓNDE
    // debe empezar el pie en vez de recortar la página a su tamaño real.
    const notasBlockHEn = notasEntregaEn ? (9 + notasEntregaLinesEn.length * 9 + 3) : 0
    const footerBodyHEn = 12 + 20 + notasBlockHEn + 55 + shownTerminosEn.length * 8 + (avisoTerminosEn?.alto ?? 0) + 10
    const footerTopTargetEn = rxMargin + footerBodyHEn
    // Alto disponible para el mid split: hasta la garantía (4 + caja + 8) y
    // el piso de 4pt antes de la regla del pie.
    const midBudgetEn = ey - footerTopTargetEn - 4 - (garantiaEn ? garantiaEn.garHeightEn + 12 : 0)

    // ---- Mid split: TRABAJO REALIZADO + totales (58%) | Pagos + Chequeo (42%) ----
    const midGapEn = 8
    const midLeftWEn = (rxContentW - midGapEn) * 0.58
    const midRightWEn = (rxContentW - midGapEn) * 0.42
    const midLeftXEn = rxMargin
    const midRightXEn = rxMargin + midLeftWEn + midGapEn
    const midTopYEn = ey

    // LEFT — trabajo realizado (tabla + totales)
    let ly = midTopYEn
    const trabajosRawEn = Array.isArray(data.trabajos) ? data.trabajos : []
    const trabajosPricedEn = trabajosRawEn.filter(it => (Number(it.importe) || 0) !== 0)
    const omittedCountEn = trabajosRawEn.length - trabajosPricedEn.length
    // Cap de filas dibujadas (fix final-review D6): sin tope, el bloque de
    // trabajos empujaba totales/pagos/garantía/firmas fuera de la página con
    // ~15-20 ítems. 12 sale del presupuesto de layout existente: header
    // DETALLE (~15pt) + hasta 12 filas (~14pt c/u: 4pt + regla + 10pt de alto
    // de línea) ≈ 183pt, dejando lugar al resto del bloque izquierdo
    // (totales + SALDO) dentro del alto fijo de la hoja ENTREGA. El subtotal
    // sigue sumando TODOS los ítems, no solo los dibujados.
    const TRABAJOS_DRAW_CAP_EN = 12
    const subtotalTrabajoEn = trabajosRawEn.reduce((sum, it) => sum + (Number(it.importe) || 0), 0)
    // Línea derivada "Mano de obra y otros" (fix final-review D3): solo
    // cuando costoFinal supera lo que ya suman los ítems con precio — evita
    // una fila duplicada con TOTAL FINAL cuando no hay trabajos cargados.
    const manoDeObraEn = data.costoFinal != null && trabajosRawEn.length > 0 && data.costoFinal > subtotalTrabajoEn
      ? data.costoFinal - subtotalTrabajoEn
      : null
    const totalFinalValueEn = data.costoFinal != null ? data.costoFinal : (data.presupuesto != null ? data.presupuesto : null)
    const totalFinalLabelEn = data.costoFinal != null ? "TOTAL FINAL" : "PRESUPUESTO"
    const totalsWEn = Math.min(midLeftWEn, 176)
    const totalsXEn = midLeftXEn + midLeftWEn - totalsWEn

    type TotalsRowEn = { label: string; value: string; big?: boolean; neg?: boolean }
    const totalsRowsEn: TotalsRowEn[] = []
    // Orden (fix final-review D3): Presupuesto estimado -> Subtotal trabajo
    // -> Mano de obra y otros (derivada) -> TOTAL FINAL -> Descuento -> banda
    // SALDO. El viejo orden ponía Descuento ANTES de TOTAL FINAL: el cliente
    // restaba Subtotal - Descuento de cabeza y el TOTAL FINAL de abajo no
    // coincidía con esa resta (el descuento no forma parte de esa suma).
    // Ahora Subtotal + Mano de obra siempre cierra en TOTAL FINAL, y
    // Descuento aparece después como el ajuste que lleva a la banda SALDO.
    //
    // "Presupuesto estimado" solo aporta cuando hay un costoFinal real que
    // comparar contra — si no, sería la misma cifra que ya se muestra abajo
    // como fallback "PRESUPUESTO" en negrita (fila duplicada, ver
    // task-D4-report.md).
    if (data.presupuesto != null && data.costoFinal != null) totalsRowsEn.push({ label: "Presupuesto estimado", value: formatCurrencyPDF(data.presupuesto) })
    if (trabajosRawEn.length > 0) totalsRowsEn.push({ label: "Subtotal trabajo", value: formatCurrencyPDF(subtotalTrabajoEn) })
    if (manoDeObraEn != null) totalsRowsEn.push({ label: "Mano de obra y otros", value: formatCurrencyPDF(manoDeObraEn) })
    if (totalFinalValueEn != null) totalsRowsEn.push({ label: totalFinalLabelEn, value: formatCurrencyPDF(totalFinalValueEn), big: true })
    if (data.descuentoCobro) totalsRowsEn.push({ label: "Descuento", value: `-${formatCurrencyPDF(data.descuentoCobro)}`, neg: true })
    // La hoja impresa lista los pagos al costado; la copia para compartir solo recibe el total
    // cobrado, así que va acá para que la cuenta hasta el SALDO cierre a la vista.
    if (data.soloCliente && data.totalCobrado) totalsRowsEn.push({ label: "Pagado", value: `-${formatCurrencyPDF(data.totalCobrado)}`, neg: true })
    const showSaldoBandEn = totalFinalValueEn != null || !!data.motivoSinCobro
    // Alto de la columna sin las filas de trabajos (misma cuenta que el dibujo
    // de abajo): encabezado, cabecera DETALLE, avisos, totales y banda SALDO.
    // La copia para compartir no recibe el detalle de trabajos: sin él no hay sección que
    // titular, y "Sin trabajos registrados" sería falso para el cliente.
    const sinDetalleEn = !!data.soloCliente && trabajosRawEn.length === 0
    const leftFijoEn = (sinDetalleEn ? 8 : 12)
      + (trabajosRawEn.length > 0 ? 15 + (omittedCountEn > 0 ? 10 : 0) : sinDetalleEn ? 0 : 12)
      + 4 + totalsRowsEn.reduce((h, r) => h + (r.big ? 27 : 11), 0)
      + (showSaldoBandEn ? 21 : 0)
    const filasTrabajoQueEntranEn = (() => {
      const todas = Math.min(TRABAJOS_DRAW_CAP_EN, trabajosPricedEn.length)
      const avisoMas = trabajosPricedEn.length > todas ? 10 : 0
      if (leftFijoEn + todas * 14 + avisoMas <= midBudgetEn) return todas
      // No entran todas: el renglón "+N ítems más" pasa a ser obligatorio.
      return Math.max(1, Math.min(todas, Math.floor((midBudgetEn - leftFijoEn - 10) / 14)))
    })()
    const trabajosShownEn = trabajosPricedEn.slice(0, filasTrabajoQueEntranEn)
    const trabajosOverflowEn = Math.max(trabajosPricedEn.length - trabajosShownEn.length, 0)
    // El detalle ya no es solo repuestos: incluye las lineas de servicios_orden
    // (ver construirTrabajos). El encabezado se mantiene corto a proposito —
    // enumerar las tres clases desborda el ancho de la columna a 8.5pt.
    const trabajoHeadingEn = manoDeObraEn != null ? "Trabajo realizado — detalle y mano de obra" : "Trabajo realizado — detalle"
    if (sinDetalleEn) {
      ly -= 8
    } else {
      drawSectionLabel(page, archivoBold, trabajoHeadingEn, midLeftXEn, ly)
      ly -= 12
    }

    const qtyColRightEn = midLeftXEn + midLeftWEn * 0.62
    const amtColRightEn = midLeftXEn + midLeftWEn

    if (trabajosRawEn.length > 0) {
      page.drawText("DETALLE", { x: midLeftXEn, y: ly, size: 6.8, font: archivoBold, color: MONO.label })
      rxDrawRight(page, "CANT.", qtyColRightEn, ly, 6.8, archivoBold, MONO.label)
      rxDrawRight(page, "IMPORTE", amtColRightEn, ly, 6.8, archivoBold, MONO.label)
      ly -= 4
      drawRule(page, midLeftXEn, midLeftXEn + midLeftWEn, ly, { color: MONO.ink, thickness: 1 })
      ly -= 11
      if (trabajosShownEn.length > 0) {
        const nombreWEn = midLeftWEn * 0.48
        for (const item of trabajosShownEn) {
          page.drawText(rxTruncate(safe(item.nombre) || "—", archivoRegular, 9, nombreWEn), { x: midLeftXEn, y: ly, size: 9, font: archivoRegular, color: MONO.ink })
          rxDrawRight(page, item.cantidad ? String(item.cantidad) : "—", qtyColRightEn, ly, 9, archivoRegular, MONO.label)
          rxDrawRight(page, formatCurrencyPDF(item.importe), amtColRightEn, ly, 8.5, plexMonoRegular, MONO.ink)
          ly -= 4
          drawRule(page, midLeftXEn, midLeftXEn + midLeftWEn, ly, { color: MONO.rule })
          ly -= 10
        }
      } else {
        page.drawText("Sin ítems con precio de venta cargado.", { x: midLeftXEn, y: ly, size: 8.5, font: archivoRegular, color: MONO.faint })
        ly -= 12
      }
      if (trabajosOverflowEn > 0) {
        page.drawText(`+${trabajosOverflowEn} ítem${trabajosOverflowEn === 1 ? "" : "s"} más`, { x: midLeftXEn, y: ly, size: 6.5, font: archivoRegular, color: MONO.faint })
        ly -= 10
      }
      if (omittedCountEn > 0) {
        // Decisión: filas legacy con importe $0 no se listan (no aportan al
        // subtotal ni son cobrables) pero se avisa que existen en vez de
        // esconderlas en silencio — ver task-D4-report.md.
        page.drawText(`${omittedCountEn} ítem${omittedCountEn === 1 ? "" : "s"} sin precio de venta cargado`, { x: midLeftXEn, y: ly, size: 6.5, font: archivoRegular, color: MONO.faint })
        ly -= 10
      }
    } else if (!sinDetalleEn) {
      page.drawText("Sin trabajos registrados.", { x: midLeftXEn, y: ly, size: 8.5, font: archivoRegular, color: MONO.faint })
      ly -= 12
    }


    ly -= 4
    for (const row of totalsRowsEn) {
      if (row.big) {
        drawRule(page, totalsXEn, totalsXEn + totalsWEn, ly, { color: MONO.ink, thickness: 1.5 })
        ly -= 12
      }
      page.drawText(row.label, { x: totalsXEn, y: ly, size: row.big ? 10 : 9, font: row.big ? archivoBold : archivoRegular, color: row.neg ? MONO.label : (row.big ? MONO.ink : MONO.label) })
      rxDrawRight(page, row.value, totalsXEn + totalsWEn, ly, row.big ? 11 : 9, row.big ? archivoCondensedBold : plexMonoRegular, row.neg ? MONO.label : MONO.ink)
      ly -= row.big ? 15 : 11
    }

    if (showSaldoBandEn) {
      const saldoBandHEn = 18
      // Fix final-review D4: "SALDO" implica algo ya adeudado con certeza;
      // cuando no hay costoFinal todavía, el monto sale de `presupuesto`
      // (una estimación), así que la banda debe decir "SALDO ESTIMADO" — la
      // app no considera nada adeudado hasta que exista costo_final.
      const sinCobroCompartidoEn = !!data.soloCliente && !!data.motivoSinCobro
      const saldoLabelEn = data.costoFinal != null || sinCobroCompartidoEn ? "SALDO" : "SALDO ESTIMADO"
      let saldoTextEn: string
      if (data.motivoSinCobro) {
        const motivoLabel = MOTIVO_SIN_COBRO_LABELS[data.motivoSinCobro as MotivoSinCobro] || data.motivoSinCobro
        saldoTextEn = `SIN COBRO — ${motivoLabel}`
      } else {
        // Misma fórmula que orden-costos-card.tsx / cobrar-orden-dialog.tsx:
        // costoFinal(o su fallback) - descuentoCobro - totalCobrado. Sin
        // restar el descuento acá el SALDO sobreestima lo que el cliente
        // debe (el descuento ya se muestra como su propia línea "-$X"
        // arriba, pero no queda reflejado en el total final dibujado).
        // Las notas de crédito bajan la deuda igual que en el seguimiento.
        const saldoEn = Math.max(redondearMonto(pendienteOrden({
          costoFinal: totalFinalValueEn as number,
          descuentoCobro: data.descuentoCobro ?? 0,
          totalCobrado: data.totalCobrado ?? 0,
          aplicadoNotasCredito: data.aplicadoNotasCredito ?? 0,
        })), 0)
        saldoTextEn = saldoEn <= 0 ? `${formatCurrencyPDF(0)} — PAGADO` : formatCurrencyPDF(saldoEn)
      }
      ly -= 3
      rxInkFill(page, totalsXEn, ly - saldoBandHEn, totalsWEn, saldoBandHEn)
      page.drawText(saldoLabelEn, { x: totalsXEn + 6, y: ly - saldoBandHEn + 6, size: 9, font: archivoBold, color: MONO.white })
      const saldoFontSizeEn = saldoTextEn.length > 16 ? 8 : 11
      rxDrawRight(page, saldoTextEn, totalsXEn + totalsWEn - 6, ly - saldoBandHEn + 6, saldoFontSizeEn, archivoCondensedBold, MONO.white)
      ly -= saldoBandHEn
    }

    // RIGHT — pagos registrados (panel gris) + chequeo de recepción por categoría
    let ryCol = midTopYEn
    const formatShortDateEn = (d: Date): string => {
      if (Number.isNaN(d.getTime())) return ""
      const { day, month } = getZonedParts(d, tz)
      return `${pad2(day)}/${pad2(month)}`
    }
    const CATEGORIA_LABELS_EN: Record<string, string> = {
      FUNCIONAL: "Funcional",
      CONDICION_FISICA: "Condición física",
      ACCESORIOS: "Accesorios",
      OTRO: "Otro",
      GENERAL: "General",
    }
    // Columna derecha dentro del mismo presupuesto de alto que la izquierda.
    // Si no entra todo, primero el chequeo de recepción (dato del ingreso, el
    // menos importante en la entrega) baja a un renglón por categoría, después
    // se omite, y por último los pagos muestran los primeros y un "+N más".
    const checklistParaPlanEn = Array.isArray(data.checklistItems) ? data.checklistItems : []
    const gruposChequeoEn: Array<{ label: string; lineas: string[] }> = []
    {
      const porCat = new Map<string, typeof checklistParaPlanEn>()
      for (const item of checklistParaPlanEn) {
        const cat = safe(item.categoria).toUpperCase() || "GENERAL"
        if (!porCat.has(cat)) porCat.set(cat, [])
        porCat.get(cat)!.push(item)
      }
      for (const [cat, items] of porCat) {
        const itemsText = items.map(it => {
          const v = it.valor === true ? "OK" : it.valor === false ? "NO" : safe(it.valor)
          return `${it.label}: ${v}`
        }).join(" · ")
        gruposChequeoEn.push({ label: CATEGORIA_LABELS_EN[cat] || cat, lineas: rxWrap(itemsText, archivoRegular, 8.5, midRightWEn - 16) })
      }
    }
    const chequeoHEn = (maxLineas: number) =>
      gruposChequeoEn.length === 0 ? 0 : 30 + gruposChequeoEn.reduce((h, g) => h + 12 + 10 * Math.min(maxLineas, g.lineas.length), 0) + 8
    const cobrosTodosEn = Array.isArray(data.cobros) ? data.cobros : []
    const cobrosHEn = (n: number) => (n === 0 ? 0 : 24 + 11 * (n + (cobrosTodosEn.length > n ? 1 : 0)) + 8)
    let chequeoMaxLineasEn = 3
    let mostrarChequeoEn = gruposChequeoEn.length > 0
    let cobrosNEn = Math.min(cobrosTodosEn.length, 12)
    const derechaEntraEn = () => cobrosHEn(cobrosNEn) + (mostrarChequeoEn ? chequeoHEn(chequeoMaxLineasEn) : 0) <= midBudgetEn
    if (!derechaEntraEn()) chequeoMaxLineasEn = 1
    if (!derechaEntraEn()) mostrarChequeoEn = false
    while (!derechaEntraEn() && cobrosNEn > 1) cobrosNEn--

    const cobrosAllEn = cobrosTodosEn.slice(0, cobrosNEn)
    const cobrosOcultosEn = cobrosTodosEn.length - cobrosAllEn.length
    if (cobrosAllEn.length > 0) {
      const padXEn = 8, padYEn = 6, rowHEn = 11
      const panelHEn = padYEn * 2 + 12 + (cobrosAllEn.length + (cobrosOcultosEn > 0 ? 1 : 0)) * rowHEn
      page.drawRectangle({ x: midRightXEn, y: ryCol - panelHEn, width: midRightWEn, height: panelHEn, color: MONO.totalBg })
      drawSectionLabel(page, archivoBold, "Pagos registrados", midRightXEn + padXEn, ryCol - padYEn - 6)
      let py = ryCol - padYEn - 6 - 12
      for (const c of cobrosAllEn) {
        const fechaD = c.fecha instanceof Date ? c.fecha : new Date(c.fecha as unknown as string)
        const fechaCorta = Number.isNaN(fechaD.getTime()) ? "" : formatShortDateEn(fechaD)
        const left = [fechaCorta, safe(c.metodo), c.referencia ? safe(c.referencia) : ""].filter(Boolean).join(" · ")
        page.drawText(rxTruncate(left, archivoRegular, 8.5, midRightWEn - padXEn * 2 - 60), { x: midRightXEn + padXEn, y: py, size: 8.5, font: archivoRegular, color: MONO.ink })
        rxDrawRight(page, formatCurrencyPDF(c.monto), midRightXEn + midRightWEn - padXEn, py, 8.5, plexMonoRegular, MONO.ink)
        py -= rowHEn
      }
      if (cobrosOcultosEn > 0) {
        page.drawText(`+${cobrosOcultosEn} pago${cobrosOcultosEn === 1 ? "" : "s"} más`, { x: midRightXEn + padXEn, y: py, size: 6.5, font: archivoRegular, color: MONO.faint })
      }
      ryCol -= panelHEn + 8
    }

    const checklistAllEn = mostrarChequeoEn ? checklistParaPlanEn : []
    if (checklistAllEn.length > 0) {
      const padXEn = 8, padYEn = 6
      const groupsEn = new Map<string, typeof checklistAllEn>()
      for (const item of checklistAllEn) {
        const cat = safe(item.categoria).toUpperCase() || "GENERAL"
        if (!groupsEn.has(cat)) groupsEn.set(cat, [])
        groupsEn.get(cat)!.push(item)
      }
      const panelTopEn = ryCol
      let cy = panelTopEn - padYEn - 6
      drawSectionLabel(page, archivoBold, "Chequeo de recepción", midRightXEn + padXEn, cy)
      cy -= 12
      for (const [cat, items] of groupsEn) {
        const groupLabel = CATEGORIA_LABELS_EN[cat] || cat
        page.drawText(groupLabel, { x: midRightXEn + padXEn, y: cy, size: 6.5, font: archivoBold, color: MONO.faint })
        cy -= 9
        const itemsText = items.map(it => {
          const v = it.valor === true ? "OK" : it.valor === false ? "NO" : safe(it.valor)
          return `${it.label}: ${v}`
        }).join(" · ")
        const itemLinesEn = rxWrapClamp(itemsText, archivoRegular, 8.5, midRightWEn - padXEn * 2, chequeoMaxLineasEn)
        for (const l of itemLinesEn) {
          page.drawText(l, { x: midRightXEn + padXEn, y: cy, size: 8.5, font: archivoRegular, color: MONO.ink })
          cy -= 10
        }
        cy -= 3
      }
      const panelBottomEn = cy - padYEn
      page.drawRectangle({ x: midRightXEn, y: panelBottomEn, width: midRightWEn, height: panelTopEn - panelBottomEn, borderColor: MONO.rule, borderWidth: RULE_WIDTH })
      ryCol = panelBottomEn - 8
    }

    ey = Math.min(ly, ryCol)

    // ---- GARANTÍA (solo si hay garantía — bloque omitido si no) ----
    if (garantiaEn) {
      const { garHeadingEn, garVencEn, garTextXEn, garLinesEn, garHeightEn } = garantiaEn
      ey -= 4
      page.drawRectangle({ x: rxMargin, y: ey - garHeightEn, width: rxContentW, height: garHeightEn, borderColor: MONO.ink, borderWidth: 1.2 })
      page.drawText(garHeadingEn, { x: rxMargin + 10, y: ey - garHeightEn / 2 - 5, size: 15, font: archivoCondensedBlack, color: MONO.ink })
      page.drawText(rxTruncate(`Vigente hasta el ${garVencEn}`, archivoBold, 8.5, rxContentW - (garTextXEn - rxMargin) - 10), { x: garTextXEn, y: ey - 13, size: 8.5, font: archivoBold, color: MONO.ink })
      let gy = ey - 23
      for (const l of garLinesEn) {
        page.drawText(l, { x: garTextXEn, y: gy, size: 8, font: archivoRegular, color: MONO.label })
        gy -= 9.5
      }
      ey -= garHeightEn + 8
    }

    // ---- Pie: atribución + firmas + QR/seguimiento + términos ----
    // Fixed A4 (fix: orden-a4-fijo) — the footer (rule, atribución, notas de
    // entrega, QR/firmas, términos) is a fixed-height block once `data` is
    // known; none of its pieces read `ey`. Building the parts that decide
    // that height (attrPartsEn, notas de entrega lines, términos lines)
    // BEFORE drawing lets the whole footer anchor to the bottom margin: the
    // gap right below, between the garantía box (or the mid split when
    // there's no garantía) and the footer's own rule, absorbs whatever
    // vertical space the trimmed-down body left over. The drawing code
    // further down walks these exact same arrays, so the measured height
    // can never drift from what actually gets drawn.
    // (medido antes del mid split: ver "Presupuesto de alto" más arriba)
    // El hueco entre la garantía (o el mid split) y la regla del pie es el
    // que absorbe el espacio sobrante — piso de 4pt (el gap fijo original)
    // para el caso con contenido largo, donde no sobra nada para repartir.
    ey -= Math.max(4, ey - footerTopTargetEn)
    drawRule(page, rxMargin, width - rxMargin, ey, { color: MONO.ink, thickness: 1 })
    ey -= 12

    let ax = rxMargin
    for (const p of attrPartsEn) {
      ax += rxDrawRun(page, [{ text: p.label, font: archivoRegular, color: MONO.label }, { text: p.value, font: archivoBold, color: MONO.ink }], ax, ey, 8)
      ax += 16
    }
    if (dateSummaryPartsEn) rxDrawRight(page, dateSummaryPartsEn, width - rxMargin, ey, 7.5, archivoRegular, MONO.label)
    ey -= 20

    // Notas de entrega — texto libre cargado al marcar la orden como
    // entregada (contenido de cara al cliente, distinto de notas_internas,
    // que NUNCA se dibuja). Antes vivía en la página "COMPROBANTE DE
    // ENTREGA" eliminada; se restaura como línea compacta condicional.
    if (notasEntregaEn) {
      page.drawText("Notas de entrega:", { x: rxMargin, y: ey, size: 6.5, font: archivoBold, color: MONO.label })
      ey -= 9
      for (const l of notasEntregaLinesEn) {
        page.drawText(l, { x: rxMargin, y: ey, size: 7.5, font: archivoRegular, color: MONO.ink })
        ey -= 9
      }
      ey -= 3
    }

    // QR + seguimiento + 3 firmas (recepción en archivo, cliente entrega, negocio)
    const sigRowTopEn = ey
    const qrSizeEn = 40
    let qrImgEn: Awaited<ReturnType<typeof pdfDoc.embedPng>> | null = null
    const hasTrackingEn = !!(data.publicToken && data.baseUrl)
    if (hasTrackingEn) {
      try {
        const trackingUrl = `${data.baseUrl}/seguimiento/${data.publicToken}`
        const qrDataUrl = await QRCode.toDataURL(trackingUrl, { width: 200, margin: 1, color: { dark: "#111111", light: "#ffffff" } })
        const qrBytes = Uint8Array.from(atob(qrDataUrl.split(",")[1]), c => c.charCodeAt(0))
        qrImgEn = await pdfDoc.embedPng(qrBytes)
      } catch { /* ignore QR errors — se sigue sin el código */ }
    }
    let afterQrXEn = rxMargin
    if (qrImgEn) {
      page.drawImage(qrImgEn, { x: rxMargin, y: sigRowTopEn - qrSizeEn, width: qrSizeEn, height: qrSizeEn })
      afterQrXEn = rxMargin + qrSizeEn + 10
    }
    let trackWEn = 0
    if (hasTrackingEn) {
      trackWEn = 110
      const trackUrlDisplayEn = `${safe(data.baseUrl).replace(/^https?:\/\//, "")}/seguimiento/${safe(data.publicToken)}`
      const trackLinesEn = ["Historial completo, fotos y", "garantía online:", ...rxWrap(trackUrlDisplayEn, archivoBold, 6.5, trackWEn)]
      let tY = sigRowTopEn - 8
      for (const l of trackLinesEn.slice(0, 4)) {
        page.drawText(l, { x: afterQrXEn, y: tY, size: 6.5, font: l.includes("/") ? archivoBold : archivoRegular, color: MONO.label })
        tY -= 8
      }
    }
    const sigStartXEn = afterQrXEn + trackWEn + (hasTrackingEn ? 10 : 0)
    const sigAreaWEn = (rxMargin + rxContentW) - sigStartXEn
    if (sigAreaWEn > 100) {
      const gapSigEn = 8
      const sigColWEn = (sigAreaWEn - gapSigEn * 2) / 3
      const sigLineYEn = sigRowTopEn - qrSizeEn + 6

      // Firma 1 — cliente, recepción (queda en archivo, no se re-dibuja imagen)
      const sig1X = sigStartXEn
      drawRule(page, sig1X, sig1X + sigColWEn, sigLineYEn, { color: MONO.ink })
      const sig1Label = data.firmaRecepcion ? "CLIENTE — RECEPCIÓN (EN ARCHIVO)" : "CLIENTE — RECEPCIÓN"
      page.drawText(rxTruncate(sig1Label, archivoBold, 6, sigColWEn), { x: sig1X, y: sigLineYEn - 8, size: 6, font: archivoBold, color: MONO.label })

      // Firma 2 — cliente, entrega (imagen si existe)
      const sig2X = sig1X + sigColWEn + gapSigEn
      if (data.firmaClienteEntrega) {
        try {
          const bytes = Uint8Array.from(atob(data.firmaClienteEntrega), c => c.charCodeAt(0))
          const img = await pdfDoc.embedPng(bytes)
          const dims = img.scale(1)
          const scale = Math.min((sigColWEn - 6) / dims.width, (qrSizeEn - 14) / dims.height)
          page.drawImage(img, { x: sig2X + (sigColWEn - dims.width * scale) / 2, y: sigLineYEn + 3, width: dims.width * scale, height: dims.height * scale })
        } catch { /* ignore embedding errors — la línea queda en blanco */ }
      }
      drawRule(page, sig2X, sig2X + sigColWEn, sigLineYEn, { color: MONO.ink })
      page.drawText("CLIENTE — ENTREGA", { x: sig2X, y: sigLineYEn - 8, size: 6, font: archivoBold, color: MONO.label })

      // Firma 3 — negocio (imagen si existe) + nombre de quien entregó
      const sig3X = sig2X + sigColWEn + gapSigEn
      if (data.firmaEncargadoEntrega) {
        try {
          const bytes = Uint8Array.from(atob(data.firmaEncargadoEntrega), c => c.charCodeAt(0))
          const img = await pdfDoc.embedPng(bytes)
          const dims = img.scale(1)
          const scale = Math.min((sigColWEn - 6) / dims.width, (qrSizeEn - 14) / dims.height)
          page.drawImage(img, { x: sig3X + (sigColWEn - dims.width * scale) / 2, y: sigLineYEn + 3, width: dims.width * scale, height: dims.height * scale })
        } catch { /* ignore embedding errors */ }
      }
      drawRule(page, sig3X, sig3X + sigColWEn, sigLineYEn, { color: MONO.ink })
      const sig3Label = entregadoPorEn ? `ENTREGÓ — ${entregadoPorEn.toUpperCase()}` : "ENTREGÓ"
      page.drawText(rxTruncate(sig3Label, archivoBold, 6, sigColWEn), { x: sig3X, y: sigLineYEn - 8, size: 6, font: archivoBold, color: MONO.label })
    }
    ey = sigRowTopEn - 55

    // Términos — usa el array ya medido más arriba (shownTerminosEn), no
    // se recalcula acá.
    for (const l of shownTerminosEn) {
      page.drawText(l, { x: rxMargin, y: ey, size: 6, font: archivoRegular, color: MONO.faint })
      ey -= 8
    }
    if (avisoTerminosEn) {
      page.drawText(avisoTerminosEn.text, { x: rxMargin, y: ey - (terminosAparteEn ? 3 : 0), size: avisoTerminosEn.size, font: archivoBold, color: MONO.ink })
      ey -= avisoTerminosEn.alto
    }
    if (data.soloCliente) await terminosParaCompartir(null, 0)

    // Fixed A4 (fix: orden-a4-fijo) — sin recorte dinámico. El pie ya quedó
    // anclado al margen inferior más arriba, así que la hoja se imprime
    // siempre en el tamaño físico completo (595x842).
  } else {
  // ============================================================
  // PARTE CLIENTE
  // ============================================================
  // Fixed A4 (fix: orden-a4-fijo) — the business stub below (TALÓN INTERNO)
  // has a content-driven height (its grid rows size to whatever cliente/
  // equipo/chequeo/notas text they hold), but its BOTTOM is pinned to the
  // page's physical bottom margin: on a printed A4 sheet the ✂ cut line and
  // the stub need to land at a predictable spot, not wherever the (now much
  // shorter, post-trim) content happens to end. So the stub's cell data and
  // row heights are built here, BEFORE any drawing starts, purely to work
  // out where the cut line (`cutYTarget`) has to fall — the actual TALÓN
  // INTERNO drawing further below reuses these exact same arrays/values,
  // so the measurement can never drift from what gets drawn.
  const colGridW = rxContentW / 2

  const stubClienteLines: RxCellLine[] = [
    { text: `${clienteNombre} · ${clienteTelefono}`.substring(0, 55), font: archivoBold, size: 8, color: MONO.ink },
  ]
  if (clienteDni) stubClienteLines.push({ text: `${labelIdPersonal} ${clienteDni}`, font: archivoRegular, size: 7.5, color: MONO.label })
  const stubEquipoLines: RxCellLine[] = [
    { text: equipoTitle.substring(0, 55), font: archivoBold, size: 8, color: MONO.ink },
  ]
  if (imei) stubEquipoLines.push({ text: `${identificadorLabel} ${imei}`, font: plexMonoRegular, size: 7, color: MONO.label })
  const stubRow1H = rxGridRowHeight([
    { x: rxMargin, width: colGridW, label: "Cliente", lines: stubClienteLines },
    { x: rxMargin + colGridW, width: colGridW, label: t(term, "equipo"), lines: stubEquipoLines },
  ])

  const checklistItemsList = Array.isArray(data.checklistItems) ? data.checklistItems : []
  const chequeoParts = checklistItemsList.map(it => {
    const v = it.valor === true ? "OK" : it.valor === false ? "NO" : safe(it.valor)
    return `${it.label}: ${v}`
  })
  if (data.checklistNotas) chequeoParts.push(safe(data.checklistNotas))
  const chequeoText = chequeoParts.join(" · ") || "Sin chequeo registrado"
  const chequeoLines = rxWrapClamp(chequeoText, archivoRegular, 7.5, colGridW - rxCellPadX * 2, 4)
  const isPatternCode = !!codigoAccesoDispositivo && isPatternLockCode(codigoAccesoDispositivo)
  const row2H = Math.max(58, 12 + chequeoLines.length * 10 + rxCellPadY * 2)

  const notasMostrador = [problemaReportado.replace(/[.\s]+$/, ""), tecnicoNombre ? `Técnico asignado: ${tecnicoNombre}` : ""].filter(Boolean).join(". ")
  const notasLines: RxCellLine[] = rxWrapClamp(notasMostrador, archivoRegular, 7.5, rxContentW * 0.5 - rxCellPadX * 2, 3)
    .map(l => ({ text: l, font: archivoRegular, size: 7.5, color: MONO.ink }))
  if (data.observaciones) {
    // Fix final-review D1: talón interno — línea compacta "OBS:", restaurada
    // del layout viejo (se truncaba a un ancho fijo ahí también).
    const obsLineText = rxTruncate(`OBS: ${safe(data.observaciones)}`, archivoRegular, 7, rxContentW * 0.5 - rxCellPadX * 2)
    notasLines.push({ text: obsLineText, font: archivoRegular, size: 7, color: MONO.label })
  }
  const presupSenaText = `${presupuesto || formatCurrencyPDF(0)} / ${data.sena ? formatCurrencyPDF(data.sena) : "—"}`
  const row3H = rxGridRowHeight([
    { x: rxMargin, width: rxContentW * 0.5, label: "Falla / notas de mostrador", lines: notasLines },
    { x: rxMargin + rxContentW * 0.5, width: rxContentW * 0.25, label: "Presupuesto / Seña", lines: [{ text: presupSenaText, font: archivoBold, size: 8, color: MONO.ink }] },
    { x: rxMargin + rxContentW * 0.75, width: rxContentW * 0.25, label: "Prometida", lines: [{ text: fechaPrometida || "—", font: archivoBold, size: 8, color: MONO.ink }] },
  ])

  // cutY -> "TALÓN INTERNO" title (20) -> title row (14) -> subtext row (12)
  // -> fila 1 -> fila 2 -> fila 3 -> respiro final (14) = contentBottom,
  // anclado al margen inferior de la página (mismo valor que `rxMargin`,
  // simétrico con el margen superior).
  const stubBlockH = 20 + 14 + 12 + stubRow1H + row2H + row3H + 14
  const cutYTarget = rxMargin + stubBlockH

  // Términos del pie de la parte cliente — igual que en la hoja ENTREGA,
  // se calculan acá (no donde se dibujan, más abajo) porque su alto entra
  // en la cuenta que empuja QR/firma/términos hacia la línea de corte.
  // En el PDF para compartir van enteros y en letra grande, sin este tope (ver más abajo).
  const terminosFlat: string[] = []
  for (const raw of terminosList) {
    terminosFlat.push(...rxWrap(raw, archivoRegular, 6, rxContentW))
  }
  const shownTerminos = terminosFlat.slice(0, 6)
  // Lo que no entra se avisa en un renglón más: los términos no pueden pasar por completos.
  const avisoTerminos = terminosFlat.length > shownTerminos.length ? AVISO_TERMINOS_CORTADOS : ""

  let ry = height - rxMargin

  // ---- Header: logo (si hay) + empresa/sucursal + idbox (#numero, código, estado) ----
  const headerTopY = ry
  const logoBoxSize = 57 // ~20mm (was 42pt/~15mm) — Item 5 header redesign: bigger logo

  const rxLogo = await embedLogo(pdfDoc, data.logoUrl)
  // Marco de alto fijo y ancho según la proporción del logo (lib/pdf-logo.ts).
  const rxLogoMarco = rxLogo ? marcoLogo(rxLogo.scale(1), logoBoxSize, 5) : null
  if (rxLogo && rxLogoMarco) {
    page.drawRectangle({ x: rxMargin, y: headerTopY - logoBoxSize, width: rxLogoMarco.anchoMarco, height: logoBoxSize, borderColor: MONO.ink, borderWidth: 1 })
    page.drawImage(rxLogo, { x: rxMargin + rxLogoMarco.dx, y: headerTopY - logoBoxSize + rxLogoMarco.dy, width: rxLogoMarco.ancho, height: rxLogoMarco.alto })
  }

  const bizX = rxMargin + (rxLogoMarco ? rxLogoMarco.anchoMarco + 12 : 0)

  // idbox: se calcula primero su ancho reservado para poder acotar el
  // ancho disponible del bloque de empresa/sucursal a su izquierda.
  const numSize = 20
  const numW = archivoCondensedBlack.widthOfTextAtSize(numeroOrdenPadded, numSize)
  const codeW = codigoOrden ? plexMonoRegular.widthOfTextAtSize(codigoOrden, 8) : 0
  const tagLabel = estadoDisplay.toUpperCase()
  const tagW = archivoBold.widthOfTextAtSize(tagLabel, 7) + 10
  const idboxReserved = Math.max(numW, codeW, tagW) + 4
  const bizMaxWidth = (width - rxMargin) - idboxReserved - 10 - bizX

  const bizNameSize = 15 // was 13 — Item 5 header redesign
  const bizNameY = headerTopY - 13
  const bizNameText = rxTruncate(empresaNombre, archivoBlack, bizNameSize, bizMaxWidth)
  page.drawText(bizNameText, { x: bizX, y: bizNameY, size: bizNameSize, font: archivoBlack, color: MONO.ink })
  // Sucursal name (Item 3 header redesign): used to open the combined
  // contact line below — that line is now 3 dedicated dirección/ciudad/
  // teléfono rows with no room left for it, so it moves up beside the org
  // name instead, small. Mirrors the ENTREGA sheet's header above.
  if (sucursalNombre) {
    const bizNameW = archivoBlack.widthOfTextAtSize(bizNameText, bizNameSize)
    const sucursalMaxW = bizMaxWidth - bizNameW - 6
    if (sucursalMaxW > 20) {
      page.drawText(rxTruncate(sucursalNombre, archivoRegular, 8, sucursalMaxW), { x: bizX + bizNameW + 6, y: bizNameY + 1, size: 8, font: archivoRegular, color: MONO.label })
    }
  }
  // Shop contact block: 3 stacked lines — dirección / ciudad(, provincia) /
  // teléfono — replacing the old single wrapped "sucursal · dirección ·
  // teléfono" line (Item 3 header redesign). Each line is skipped when its
  // source data is absent, same as the old join did.
  const direccionLine = sucursalDireccion || direccionEmpresa
  const ciudadLine = [safe(data.ciudadEmpresa), safe(data.provinciaEmpresa)].filter(Boolean).join(", ")
  const telefonoLine = sucursalTelefono || telefonoEmpresa
  const shopLines = [direccionLine, ciudadLine, telefonoLine].filter(Boolean)
  const shopLineSize = 8.5 // was 7.5 — Item 5 header redesign
  let bizY = bizNameY - bizNameSize - 1
  for (const l of shopLines) {
    page.drawText(rxTruncate(l, archivoRegular, shopLineSize, bizMaxWidth), { x: bizX, y: bizY, size: shopLineSize, font: archivoRegular, color: MONO.label })
    bizY -= 11
  }

  const idboxRight = width - rxMargin
  rxDrawRight(page, numeroOrdenPadded, idboxRight, headerTopY - 16, numSize, archivoCondensedBlack, MONO.ink)
  let idboxY = headerTopY - 27
  if (codigoOrden) {
    rxDrawRight(page, codigoOrden, idboxRight, idboxY, 8, plexMonoRegular, MONO.label)
    idboxY -= 12
  } else {
    idboxY -= 4
  }
  // Tag de estado — relleno ink local (ver rxInkFill más arriba).
  rxInkFill(page, idboxRight - tagW, idboxY - 12, tagW, 12)
  page.drawText(tagLabel, { x: idboxRight - tagW + 5, y: idboxY - 9, size: 7, font: archivoBold, color: MONO.white })
  idboxY -= 12

  // Item 5: headerBottomY now also considers bizY/idboxY (not just the
  // logo), same as the ENTREGA header above — the 3-line shop contact
  // block can run deeper than the old 2-line one, and without this the
  // rule below would cut through the teléfono line instead of clearing it.
  const headerBottomY = Math.min(headerTopY - Math.max(logoBoxSize, 46), bizY, idboxY)
  ry = headerBottomY - 8
  drawRule(page, rxMargin, width - rxMargin, ry, { color: MONO.ink, thickness: 1.4 })
  ry -= 10

  // Item 4: the estado timeline bar used to render here too — removed from
  // the RECEPCIÓN client part (the business stub below never had it
  // either). It stays on the ENTREGA sheet above, which carries the dated
  // history at the point the order actually closes; the client part is
  // mid-flow and doesn't need it repeated on every reception printout.
  // Content below flows up into the reclaimed space — no gap left behind.

  // ---- Grid: Cliente | Equipo ---- (colGridW hoisted above, for the stub pre-measurement)
  const isEmpresa = clienteTipoCliente.toUpperCase() === "EMPRESA" && !!clienteRazonSocial
  const clienteLines: RxCellLine[] = []
  // Fix final-review D9: width-aware truncation (rxTruncate) instead of a
  // flat .substring(0, 60) — razón social + CUIT is free-length and could
  // overflow the grid cell by ~5pt at 9pt bold before this.
  const clienteNameMaxW = colGridW - rxCellPadX * 2
  if (isEmpresa) {
    const idSuffix = clienteCuit ? ` · ${labelIdFiscal} ${clienteCuit}` : ""
    clienteLines.push({ text: rxTruncate(`${clienteRazonSocial}${idSuffix}`, archivoBold, 9, clienteNameMaxW), font: archivoBold, size: 9, color: MONO.ink })
    const contactSuffix = clienteDni ? ` · ${labelIdPersonal} ${clienteDni}` : ""
    clienteLines.push({ text: `Contacto: ${clienteNombre}${contactSuffix}`.substring(0, 60), font: archivoRegular, size: 8, color: MONO.label })
  } else {
    const idSuffix = clienteDni ? ` · ${labelIdPersonal} ${clienteDni}` : (clienteCuit ? ` · ${labelIdFiscal} ${clienteCuit}` : "")
    clienteLines.push({ text: rxTruncate(`${clienteNombre}${idSuffix}`, archivoBold, 9, clienteNameMaxW), font: archivoBold, size: 9, color: MONO.ink })
  }
  const telParts = [clienteTelefono]
  if (telefonoContacto && telefonoContacto !== clienteTelefono) telParts.push(`tel. de esta orden: ${telefonoContacto}`)
  clienteLines.push({ text: telParts.join(" · ").substring(0, 65), font: archivoRegular, size: 8, color: MONO.label })
  // Item 1 (RECEPCIÓN client-part ajustes): el email del cliente ya no se
  // imprime acá — feedback de la hoja impresa real. `clienteEmail` sigue sin
  // usarse en este bloque a propósito.

  const equipoLines: RxCellLine[] = []
  equipoLines.push({ text: equipoTitle.substring(0, 55), font: archivoBold, size: 9, color: MONO.ink })
  if (imei) equipoLines.push({ text: `${identificadorLabel} ${imei}`.substring(0, 55), font: plexMonoRegular, size: 8, color: MONO.ink })
  if (metadataCampos.length > 0) {
    const metaText = metadataCampos.map(m => `${m.label}: ${m.valor}`).join(" · ")
    equipoLines.push({ text: metaText.substring(0, 65), font: archivoRegular, size: 7.5, color: MONO.label })
  }

  const rowH1 = rxDrawGridRow([
    { x: rxMargin, width: colGridW, label: "Cliente", lines: clienteLines },
    { x: rxMargin + colGridW, width: colGridW, label: t(term, "equipo"), lines: equipoLines },
  ], ry)
  ry -= rowH1

  // ---- Falla declarada (fila completa) ----
  const fallaLines: RxCellLine[] = rxWrapClamp(problemaReportado, archivoRegular, 9, rxContentW - rxCellPadX * 2, 3)
    .map(l => ({ text: l, font: archivoRegular, size: 9, color: MONO.ink }))
  const rowH2 = rxDrawGridRow([{ x: rxMargin, width: rxContentW, label: "Falla declarada", lines: fallaLines }], ry)
  ry -= rowH2

  // ---- Observaciones (fila completa, condicional) — fix final-review D1:
  // restaurada del layout viejo (se dibujaba tanto en la copia cliente como
  // en el talón; Task D3 la había dejado afuera), acá con el mismo lenguaje
  // de grilla que el resto de esta hoja.
  if (data.observaciones) {
    const obsLines: RxCellLine[] = rxWrapClamp(safe(data.observaciones), archivoRegular, 8.5, rxContentW - rxCellPadX * 2, 2)
      .map(l => ({ text: l, font: archivoRegular, size: 8.5, color: MONO.ink }))
    const rowObs = rxDrawGridRow([{ x: rxMargin, width: rxContentW, label: "Observaciones", lines: obsLines }], ry)
    ry -= rowObs
  }

  // ---- Accesorios recibidos (fila completa) ----
  // Item 6: la columna "Fotos de ingreso" (conteo "N registradas") se
  // quitó — las fotos ya no imprimen en ningún documento, viven solo en
  // seguimiento.
  const accesoriosLines: RxCellLine[] = accesorios
    ? rxWrapClamp(accesorios, archivoRegular, 9, rxContentW - rxCellPadX * 2, 2).map(l => ({ text: l, font: archivoRegular, size: 9, color: MONO.ink }))
    : [{ text: "—", font: archivoRegular, size: 9, color: MONO.faint }]
  const rowH3 = rxDrawGridRow([
    { x: rxMargin, width: rxContentW, label: "Accesorios recibidos", lines: accesoriosLines },
  ], ry)
  ry -= rowH3 + 8

  // ============================================================
  // Zona media/baja (fix: orden-a4-fijo): la banda de dinero + retiro
  // estimado se ubican en el medio del espacio que queda, y el bloque QR +
  // firma + términos se empuja hacia la línea de corte — que a su vez es un
  // destino fijo (`cutYTarget`, calculado arriba a partir del alto del
  // talón). La zona de arriba (header + grillas + accesorios, ya dibujada)
  // quedó top-anchored sin cambios. Lo que sobra entre acá y el corte se
  // reparte en dos huecos — antes y después del bloque dinero/retiro — en
  // vez de quedar pegado al talón como espacio muerto.
  //
  // Fix (review Critical #1): soloCliente (compartir por WhatsApp) NUNCA
  // dibuja el talón ni la línea de corte — anclar esta zona a `cutYTarget`
  // le metía espacio muerto pegado a un talón que ese variant jamás
  // renderiza. Solo la hoja impresa (client part + talón) reparte huecos;
  // soloCliente conserva el flujo pre-diff, ajustado (money3 pegado a
  // accesorios, retiro con su gap fijo original).
  // ============================================================
  const moneyPresent = !!(data.presupuesto || data.sena)
  const retiroPresent = !!fechaPrometida
  const isPrintSheet = !data.soloCliente
  // "Trabajo a realizar": renglón propio arriba de los montos (hasta 2 líneas).
  // Varios trabajos (uno por línea) van en el mismo renglón separados por " · ".
  // Sin texto cargado, el detalle son los servicios y repuestos de la orden.
  const trabajoTexto = detallePresupuesto(data.trabajoARealizar, data.trabajos).map(safe).join(" · ")
  const TRABAJO_LABEL = "TRABAJO A REALIZAR"
  const trabajoLabelW = archivoBold.widthOfTextAtSize(TRABAJO_LABEL, 6) + 8
  const trabajoLineas = trabajoTexto
    ? rxWrapClamp(trabajoTexto, archivoBold, 10, rxContentW - trabajoLabelW, 2)
    : []
  const trabajoH = trabajoLineas.length > 0 ? trabajoLineas.length * 12 + 6 : 0
  const zoneBContentH = trabajoH + (moneyPresent ? 34 : 0) + (moneyPresent && retiroPresent ? 8 : 0) + (retiroPresent ? 9 : 0)
  // Alto fijo de la zona QR/firma/términos, de su propio arranque (el hueco
  // de 4pt previo a la fila QR) hasta la línea de corte (6pt de respiro).
  const zoneCH = 4 + 55 + (shownTerminos.length + (avisoTerminos ? 1 : 0)) * 8 + 6
  const zoneCTopTarget = cutYTarget + zoneCH
  const MIN_GAP = 8
  // Estado físico al ingreso (diagrama de daños): va en la hoja si cabe en el hueco que
  // reparte esta zona (la hoja es una página fija); si no, en una página aparte al final.
  if (estadoFisico) {
    const efFonts = { regular: archivoRegular, bold: archivoBold }
    // En el PDF para compartir no hay talón, pero la firma y el QR tienen que entrar en la página
    // (59 de esa fila, 20 de aire entre bloques).
    const hueco = isPrintSheet ? ry - zoneBContentH - zoneCTopTarget - MIN_GAP * 2 : ry - zoneBContentH - 20 - 59 - rxMargin
    // Primero a tamaño completo; si no entra, compacto (antes de la firma); si tampoco, página aparte.
    const efH = medirEstadoFisico(pdfDoc, estadoFisico, rxContentW, efFonts)
    if (efH + 8 <= hueco) {
      dibujarEstadoFisico(page, estadoFisico, { x: rxMargin, y: ry, w: rxContentW }, efFonts)
      ry -= efH + 8
    } else {
      const efHCompacto = medirEstadoFisico(pdfDoc, estadoFisico, rxContentW, efFonts, { compacto: true })
      if (efHCompacto + 8 <= hueco) {
        dibujarEstadoFisico(page, estadoFisico, { x: rxMargin, y: ry, w: rxContentW }, efFonts, { compacto: true })
        ry -= efHCompacto + 8
      } else {
        estadoFisicoEnPaginaAparte = true
      }
    }
  }
  const leftoverGap = isPrintSheet ? Math.max(0, ry - zoneBContentH - zoneCTopTarget - MIN_GAP * 2) : 0
  const gapTop = isPrintSheet ? MIN_GAP + leftoverGap / 2 : 0
  const gapBottom = isPrintSheet ? MIN_GAP + leftoverGap / 2 : 0
  ry -= gapTop

  // ---- Trabajo a realizar ----
  if (trabajoLineas.length > 0) {
    page.drawText(TRABAJO_LABEL, { x: rxMargin, y: ry - 9, size: 6, font: archivoBold, color: MONO.label })
    trabajoLineas.forEach((l, i) => {
      page.drawText(l, { x: rxMargin + trabajoLabelW, y: ry - 10 - i * 12, size: 10, font: archivoBold, color: MONO.ink })
    })
    ry -= trabajoH
  }

  // ---- money3: presupuesto | seña | saldo (última celda ink-fill) ----
  if (data.presupuesto || data.sena) {
    const presupNum = Number(data.presupuesto) || 0
    const senaNum = Number(data.sena) || 0
    // El PDF para compartir se vuelve a abrir después de pagar: cuenta todo lo cobrado, no solo la
    // seña. El costo final sale recién cuando el seguimiento también lo muestra (equipo listo para
    // retirar); antes todavía puede cambiar, así que el saldo sigue siendo estimado.
    const cobradoNum = data.soloCliente ? Math.max(Number(data.totalCobrado) || 0, senaNum) : senaNum
    const costoFinalNum = Number(data.costoFinal) || 0
    const conTotalFinal = !!data.soloCliente && costoFinalNum > 0 && ESTADOS_PAGO_INFORMADO.includes(estadoRaw)
    const descuentoNum = Number(data.descuentoCobro) || 0
    const saldoNum = Math.max(redondearMonto(conTotalFinal
      ? pendienteOrden({
          costoFinal: costoFinalNum,
          descuentoCobro: descuentoNum,
          totalCobrado: cobradoNum,
          aplicadoNotasCredito: data.aplicadoNotasCredito ?? 0,
        })
      : presupNum - cobradoNum), 0)
    const money3Cells = [
      conTotalFinal
        ? { label: "Total final", amt: formatCurrencyPDF(costoFinalNum - descuentoNum) }
        // Con el trabajo escrito arriba, el monto ya no es una estimación suelta: es el precio de ese trabajo.
        : { label: trabajoTexto ? "Presupuesto" : "Presupuesto estimado", amt: formatCurrencyPDF(presupNum) },
      cobradoNum > senaNum
        ? { label: "Pagado", amt: formatCurrencyPDF(cobradoNum) }
        : { label: `Seña abonada${data.metodoPagoSena ? " · " + data.metodoPagoSena : ""}`, amt: formatCurrencyPDF(senaNum) },
      conTotalFinal
        ? { label: "Saldo", amt: saldoNum <= 0 ? `${formatCurrencyPDF(0)} — PAGADO` : formatCurrencyPDF(saldoNum) }
        : { label: "Saldo estimado", amt: formatCurrencyPDF(saldoNum) },
    ]
    const mcW = rxContentW / 3
    const money3H = 34
    page.drawRectangle({ x: rxMargin, y: ry - money3H, width: rxContentW, height: money3H, borderColor: MONO.ink, borderWidth: 1 })
    money3Cells.forEach((c, i) => {
      const cx = rxMargin + i * mcW
      const isLast = i === 2
      if (isLast) rxInkFill(page, cx, ry - money3H, mcW, money3H)
      if (i > 0) page.drawLine({ start: { x: cx, y: ry }, end: { x: cx, y: ry - money3H }, thickness: RULE_WIDTH, color: isLast ? MONO.ink : MONO.rule })
      const lblColor = isLast ? MONO.faint : MONO.label
      const amtColor = isLast ? MONO.white : MONO.ink
      page.drawText(rxTruncate(c.label.toUpperCase(), archivoBold, 6, mcW - 12), { x: cx + 8, y: ry - 13, size: 6, font: archivoBold, color: lblColor })
      page.drawText(rxTruncate(c.amt, archivoCondensedBold, 13, mcW - 12), { x: cx + 8, y: ry - 27, size: 13, font: archivoCondensedBold, color: amtColor })
    })
    // Gap interno: en la hoja impresa, solo cuando el retiro sigue acá
    // debajo (si no, el hueco lo pone `gapBottom` más abajo); en soloCliente
    // el +8 pre-diff es incondicional (no hay `gapBottom` que lo reemplace).
    ry -= money3H + (isPrintSheet ? (retiroPresent ? 8 : 0) : 8)
  }

  // ---- Retiro estimado ----
  if (fechaPrometida) {
    rxDrawRun(page, [
      { text: "Retiro estimado: ", font: archivoRegular, color: MONO.ink },
      { text: fechaPrometida, font: archivoBold, color: MONO.ink },
      { text: " — te avisamos ante cada cambio de estado.", font: archivoRegular, color: MONO.label },
    ], rxMargin, ry - 9, 9)
    // Hoja impresa: solo el texto (9pt) — `gapBottom` pone el resto.
    // soloCliente: gap fijo pre-diff (9 de texto + 9 de respiro = 18).
    ry -= isPrintSheet ? 9 : 18
  }

  // Segundo hueco distribuido: empuja el bloque QR/firma/términos hacia la
  // línea de corte, absorbiendo lo que sobre entre el dinero/retiro y ahí.
  ry -= gapBottom

  // ---- QR + caption + firma cliente ----
  // Item 3 (RECEPCIÓN client-part ajustes): se quitó la URL de seguimiento
  // escrita junto al QR — queda solo un caption corto (el link real vive
  // codificado en el QR, no como texto). Item 4: se quitó el segundo slot
  // de firma ("Recibió — {recibidoPorNombre}"); ese dato solo importa en la
  // hoja ENTREGA (ver atribución de quien entregó más arriba), así que la
  // única firma que queda acá ahora ocupa todo el ancho disponible en vez
  // de la mitad — mismo patrón que esta fila usa en la hoja ENTREGA
  // (reparte sigAreaW entre las N firmas que correspondan).
  ry -= 4
  const sigRowTop = ry
  const sigBlockH = 55
  const qrSize = 45
  let qrImg: Awaited<ReturnType<typeof pdfDoc.embedPng>> | null = null
  const hasTracking = !!(data.publicToken && data.baseUrl)
  if (hasTracking) {
    try {
      const trackingUrl = `${data.baseUrl}/seguimiento/${data.publicToken}`
      const qrDataUrl = await QRCode.toDataURL(trackingUrl, { width: 200, margin: 1, color: { dark: "#111111", light: "#ffffff" } })
      const qrBytes = Uint8Array.from(atob(qrDataUrl.split(",")[1]), c => c.charCodeAt(0))
      qrImg = await pdfDoc.embedPng(qrBytes)
    } catch { /* ignore QR errors — se sigue sin el código */ }
  }
  let afterQrX = rxMargin
  if (qrImg) {
    page.drawImage(qrImg, { x: rxMargin, y: sigRowTop - qrSize, width: qrSize, height: qrSize })
    afterQrX = rxMargin + qrSize + 10
  }
  let captionW = 0
  if (hasTracking) {
    captionW = 130
    const captionLines = rxWrap("Escaneá el código para seguir tu reparación", archivoRegular, 7, captionW)
    let tY = sigRowTop - 9
    for (const l of captionLines.slice(0, 4)) {
      page.drawText(l, { x: afterQrX, y: tY, size: 7, font: archivoRegular, color: MONO.label })
      tY -= 9
    }
  }
  const sigStartX = afterQrX + captionW + (hasTracking ? 10 : 0)
  const sigAreaW = (rxMargin + rxContentW) - sigStartX
  if (sigAreaW > 80) {
    // Item 7: the signature line used to fill the entire remaining row
    // width (~180mm) — capped at 50% of the content width (~90mm) per
    // print feedback, and centered within the leftover row space instead
    // of flush against the QR/caption block. QR stays put; only the line's
    // own width and x-offset change.
    const sigColW = Math.min(sigAreaW, rxContentW * 0.5)
    const sigColX = sigStartX + (sigAreaW - sigColW) / 2
    const sigLineY = sigRowTop - qrSize + 6
    // Fix final-review D2: embeds the reception signature image when
    // present (mirrors how the ENTREGA sheet embeds firmaClienteEntrega,
    // ~L1650 above); otherwise the line stays blank, same as before.
    if (data.firmaRecepcion) {
      try {
        const bytes = Uint8Array.from(atob(data.firmaRecepcion), c => c.charCodeAt(0))
        const img = await pdfDoc.embedPng(bytes)
        const dims = img.scale(1)
        const scale = Math.min((sigColW - 6) / dims.width, (qrSize - 14) / dims.height)
        page.drawImage(img, { x: sigColX + (sigColW - dims.width * scale) / 2, y: sigLineY + 3, width: dims.width * scale, height: dims.height * scale })
      } catch { /* ignore embedding errors — la línea queda en blanco */ }
    }
    drawRule(page, sigColX, sigColX + sigColW, sigLineY, { color: MONO.ink })
    page.drawText("FIRMA DEL CLIENTE", { x: sigColX, y: sigLineY - 8, size: 6, font: archivoBold, color: MONO.label })
  }
  ry = sigRowTop - sigBlockH

  // ---- Términos: enteros en el PDF para compartir; en la hoja impresa, `shownTerminos`
  // (compacto), ya medido más arriba ----
  if (data.soloCliente) {
    ry = await terminosParaCompartir(page, ry)
  } else {
    for (const l of shownTerminos) {
      page.drawText(l, { x: rxMargin, y: ry, size: 6, font: archivoRegular, color: MONO.faint })
      ry -= 8
    }
    if (avisoTerminos) {
      page.drawText(avisoTerminos, { x: rxMargin, y: ry, size: 6.5, font: archivoBold, color: MONO.ink })
      ry -= 8
    }
  }

  // ============================================================
  // soloCliente (compartir por WhatsApp): SOLO la parte cliente — sin
  // talón ni línea de corte. Recorte dinámico al contenido real, igual que
  // el comportamiento previo.
  // ============================================================
  if (data.soloCliente) {
    // El piso `minPageHeight` NO se puede sumar hacia arriba desde
    // `contentBottom` (Task D5 fix, encontrado rasterizando
    // after-orden-solocliente.pdf — ver el mismo fix en la hoja ENTREGA más
    // arriba para el detalle completo): con contenido corto (RECIBIDO, sin
    // talón) empujaba el borde superior de la caja por encima de `height`,
    // metiendo una franja en blanco arriba del header. Bajar el borde
    // inferior en cambio deja el superior siempre anclado en `height`.
    const contentBottom = ry - 10
    const minPageHeight = width
    const dynamicHeight = Math.max(height - contentBottom, minPageHeight)
    const boxBottom = height - dynamicHeight
    if (dynamicHeight < height) {
      page.setMediaBox(0, boxBottom, width, dynamicHeight)
      page.setCropBox(0, boxBottom, width, dynamicHeight)
      page.setTrimBox(0, boxBottom, width, dynamicHeight)
    }
    dibujarEstadoFisicoAparte()
    const pdfBytes = await pdfDoc.save()
    return Buffer.from(pdfBytes)
  }

  // ============================================================
  // ✂ LÍNEA DE CORTE
  // ============================================================
  ry -= 6
  const cutY = ry
  for (let dx = rxMargin + 16; dx < width - rxMargin - 16; dx += 10) {
    page.drawLine({ start: { x: dx, y: cutY }, end: { x: Math.min(dx + 5, width - rxMargin - 16), y: cutY }, thickness: 0.75, color: MONO.rule })
  }
  rxDrawScissors(page, rxMargin, cutY - 1, MONO.label)
  page.drawText("PARTE SUPERIOR · CLIENTE", { x: rxMargin + 16, y: cutY - 9, size: 6.5, font: archivoBold, color: MONO.label })
  const stubLabel = "TALÓN INFERIOR · NEGOCIO"
  rxDrawRight(page, stubLabel, width - rxMargin, cutY - 9, 6.5, archivoBold, MONO.label)

  // ============================================================
  // TALÓN INTERNO — NEGOCIO
  // ============================================================
  let sy = cutY - 20

  page.drawText("TALÓN INTERNO — RECEPCIÓN", { x: rxMargin, y: sy, size: 8, font: archivoBlack, color: MONO.ink })
  rxDrawRight(page, numeroOrdenPadded, width - rxMargin, sy - 1, 13, archivoCondensedBlack, MONO.ink)
  sy -= 14
  const stubSubText = [codigoOrden, fechaIngreso, sucursalNombre].filter(Boolean).join(" · ")
  if (stubSubText) {
    rxDrawRight(page, rxTruncate(stubSubText, plexMonoRegular, 7, rxContentW - 140), width - rxMargin, sy, 7, plexMonoRegular, MONO.label)
  }
  sy -= 12

  // ---- Fila 1: Cliente | Equipo — usa stubClienteLines/stubEquipoLines/
  // stubRow1H, ya medidos arriba para calcular cutYTarget ----
  rxDrawGridRow([
    { x: rxMargin, width: colGridW, label: "Cliente", lines: stubClienteLines },
    { x: rxMargin + colGridW, width: colGridW, label: t(term, "equipo"), lines: stubEquipoLines },
  ], sy)
  sy -= stubRow1H

  // ---- Fila 2: Código de acceso (PIN/patrón — SOLO acá) | Chequeo rápido —
  // usa checklistItemsList/chequeoLines/isPatternCode/row2H, ya medidos ----
  page.drawRectangle({ x: rxMargin, y: sy - row2H, width: rxContentW, height: row2H, borderColor: MONO.rule, borderWidth: RULE_WIDTH })
  page.drawLine({ start: { x: rxMargin + colGridW, y: sy }, end: { x: rxMargin + colGridW, y: sy - row2H }, thickness: RULE_WIDTH, color: MONO.rule })
  drawSectionLabel(page, archivoBold, "Código de acceso", rxMargin + rxCellPadX, sy - rxCellPadY - 6)
  if (codigoAccesoDispositivo) {
    if (isPatternCode) {
      drawPatternLock(page, codigoAccesoDispositivo, rxMargin + colGridW - 60, sy - rxCellPadY - 16)
      page.drawText("Patrón — solo talón interno", { x: rxMargin + rxCellPadX, y: sy - rxCellPadY - 32, size: 6.5, font: archivoRegular, color: MONO.label })
    } else {
      page.drawText(codigoAccesoDispositivo.substring(0, 20), { x: rxMargin + rxCellPadX, y: sy - rxCellPadY - 22, size: 9, font: plexMonoRegular, color: MONO.ink })
    }
  } else {
    page.drawText("—", { x: rxMargin + rxCellPadX, y: sy - rxCellPadY - 22, size: 9, font: archivoRegular, color: MONO.faint })
  }
  drawSectionLabel(page, archivoBold, "Chequeo rápido", rxMargin + colGridW + rxCellPadX, sy - rxCellPadY - 6)
  let chqY = sy - rxCellPadY - 6 - 12
  for (const l of chequeoLines) {
    page.drawText(l, { x: rxMargin + colGridW + rxCellPadX, y: chqY, size: 7.5, font: archivoRegular, color: MONO.ink })
    chqY -= 10
  }
  sy -= row2H

  // ---- Fila 3: Falla / notas de mostrador (+ técnico) | Presupuesto/Seña |
  // Prometida — usa notasLines/presupSenaText/row3H, ya medidos arriba ----
  rxDrawGridRow([
    { x: rxMargin, width: rxContentW * 0.5, label: "Falla / notas de mostrador", lines: notasLines },
    { x: rxMargin + rxContentW * 0.5, width: rxContentW * 0.25, label: "Presupuesto / Seña", lines: [{ text: presupSenaText, font: archivoBold, size: 8, color: MONO.ink }] },
    { x: rxMargin + rxContentW * 0.75, width: rxContentW * 0.25, label: "Prometida", lines: [{ text: fechaPrometida || "—", font: archivoBold, size: 8, color: MONO.ink }] },
  ], sy)
  sy -= row3H

  // Fixed A4 (fix: orden-a4-fijo) — sin recorte dinámico. El talón quedó
  // anclado al margen inferior más arriba (`cutYTarget`), así que la hoja
  // se imprime siempre en el tamaño físico completo (595x842).
  }

  // Item 6: la PÁGINA DE FOTOS DE INGRESO que se apendaba acá (si
  // data.fotosIngreso tenía elementos) se eliminó por completo — el
  // feedback de impresión real es que las fotos imprimen mal y no
  // corresponden en un documento de papel; ahora viven solo en la vista de
  // seguimiento (que las sigue mostrando sin cambios). El soloCliente path
  // ya retornaba antes de llegar a este bloque (ver arriba), así que para
  // ese variant esto no cambia nada — el efecto real es en las hojas
  // RECEPCIÓN completa y ENTREGA, que antes sí llegaban acá. `fotosIngreso`
  // se mantiene en OrdenPDFData/la ruta (Item 6): solo se dejó de dibujar.

  // NOTA (Task D4): la vieja "SECCION DE ENTREGA" (segunda página con
  // COMPROBANTE DE ENTREGA + firmas) se eliminó — para los estados
  // terminales de entrega ahora se dibuja la hoja ENTREGA completa arriba
  // (isEntregaSheet), con atribución y firmas incluidas en esa misma
  // página. Este bloque solo se ejecutaba cuando `data.estado ===
  // "ENTREGADO"`, que ahora siempre cae en la rama isEntregaSheet — así que
  // era código inalcanzable en la rama RECEPCIÓN de todas formas.

  dibujarEstadoFisicoAparte()

  const pdfBytes = await pdfDoc.save()
  return Buffer.from(pdfBytes)
}

// ========================================
// COMPROBANTE DE VENTA
// ========================================

interface VentaItem {
  descripcion: string
  cantidad: number
  precioUnitario: number
  subtotal: number
  diasGarantia: number
}

/** Los montos, pagos y estado son los de `formatVenta`: ver `cierreComprobante`. */
interface VentaPDFData extends VentaParaCierre {
  numeroVenta: number
  fecha: Date
  cliente: {
    nombre: string
    telefono?: string | null
  }
  vendedor: string
  items: VentaItem[]
  nombreEmpresa?: string
  telefonoEmpresa?: string | null
  direccionEmpresa?: string | null
  logoUrl?: string | null
  moneda?: string
  zonaHoraria?: string
}

export async function generateVentaPDF(data: VentaPDFData): Promise<Buffer> {
  const safe = (val: unknown): string => {
    if (val === null || val === undefined) return ""
    if (typeof val === "string") return val.replace(/[\r\n]+/g, " ").trim()
    if (typeof val === "number") return String(val)
    return ""
  }

  const formatDatePDF = (date: Date | string | null | undefined): string => {
    return formatDateValue(date, data.zonaHoraria || DEFAULT_TIMEZONE)
  }

  const formatCurrencyPDF = (amount: number | null | undefined): string => {
    return formatCurrencyValue(amount, (data.moneda as CurrencyCode) || DEFAULT_CURRENCY)
  }

  // Extraer datos
  const empresaNombre = safe(data.nombreEmpresa) || "Servicio Técnico"
  const telefonoEmpresa = safe(data.telefonoEmpresa)
  const direccionEmpresa = safe(data.direccionEmpresa)
  const numeroVenta = data.numeroVenta
  const fecha = formatDatePDF(data.fecha)
  const clienteNombre = safe(data.cliente?.nombre) || "Consumidor Final"
  const clienteTelefono = safe(data.cliente?.telefono)
  const vendedor = safe(data.vendedor)
  const cierre = cierreComprobante(data)

  // Crear documento PDF
  const pdfDoc = await PDFLib.create()
  const page = pdfDoc.addPage([595, 842]) // A4
  const { width, height } = page.getSize()

  // Cargar fuentes
  const { regular: helvetica, bold: helveticaBold } = await embedCustomFonts(pdfDoc)

  const margin = 40
  const contentWidth = width - (margin * 2)

  let y = height - margin - 20

  // === LOGO (si existe) ===
  let logoWidth = 0
  const logoImage = await embedLogo(pdfDoc, data.logoUrl)
  if (logoImage) {
    const logoDims = logoImage.scale(1)
    const maxLogoHeight = 50
    const maxLogoWidth = 80
    const scale = Math.min(maxLogoHeight / logoDims.height, maxLogoWidth / logoDims.width)
    const scaledWidth = logoDims.width * scale
    const scaledHeight = logoDims.height * scale

    page.drawImage(logoImage, {
      x: margin,
      y: height - margin - 10 - scaledHeight,
      width: scaledWidth,
      height: scaledHeight,
    })

    logoWidth = scaledWidth + 15
  }

  // Bloque VENTA (lado derecho, alineado a la derecha, como el remito)
  const ventaLabel = "VENTA"
  const ventaLabelWidth = helveticaBold.widthOfTextAtSize(ventaLabel, TYPE.docTitle)
  page.drawText(ventaLabel, {
    x: width - margin - ventaLabelWidth,
    y: height - margin - 12,
    size: TYPE.docTitle,
    font: helveticaBold,
    color: MONO.ink,
  })
  const ventaNumeroText = `#${String(numeroVenta).padStart(4, "0")}`
  const ventaNumeroWidth = helveticaBold.widthOfTextAtSize(ventaNumeroText, TYPE.docNumber)
  page.drawText(ventaNumeroText, {
    x: width - margin - ventaNumeroWidth,
    y: height - margin - 34,
    size: TYPE.docNumber,
    font: helveticaBold,
    color: MONO.ink,
  })
  const fechaLabel = `Fecha: ${fecha}`
  const fechaLabelWidth = helvetica.widthOfTextAtSize(fechaLabel, TYPE.small)
  page.drawText(fechaLabel, {
    x: width - margin - fechaLabelWidth,
    y: height - margin - 50,
    size: TYPE.small,
    font: helvetica,
    color: MONO.label,
  })

  // === HEADER: Empresa === (va después del bloque de la derecha: el ancho
  // disponible depende de lo que ocupan el título, el número y la fecha)
  const empresaX = margin + logoWidth
  const empresaMaxW = width - margin - Math.max(ventaLabelWidth, ventaNumeroWidth, fechaLabelWidth) - 16 - empresaX
  const nombreAjustado = ajustarNombreEncabezado(helveticaBold, empresaNombre, 16, 11, empresaMaxW)
  page.drawText(nombreAjustado.text, { x: empresaX, y, size: nombreAjustado.size, font: helveticaBold, color: MONO.ink })
  y -= 16
  if (telefonoEmpresa) {
    page.drawText(truncarAncho(helvetica, `Tel: ${telefonoEmpresa}`, TYPE.small, empresaMaxW), { x: empresaX, y, size: TYPE.small, font: helvetica, color: MONO.label })
    y -= 12
  }
  if (direccionEmpresa) {
    page.drawText(truncarAncho(helvetica, direccionEmpresa, TYPE.small, empresaMaxW), { x: empresaX, y, size: TYPE.small, font: helvetica, color: MONO.label })
    y -= 12
  }


  y = height - margin - 90

  // Linea separadora
  drawRule(page, margin, width - margin, y)
  y -= 20

  // === TITULO ===
  const titleText = cierre.anulada ? "COMPROBANTE DE VENTA ANULADA" : "COMPROBANTE DE VENTA"
  const titleWidth = helveticaBold.widthOfTextAtSize(titleText, TYPE.docTitle)
  page.drawText(titleText, { x: (width - titleWidth) / 2, y, size: TYPE.docTitle, font: helveticaBold, color: MONO.ink })
  y -= 30

  // === DATOS DEL CLIENTE / VENDEDOR (sin caja) ===
  const clientBlockTop = y
  drawSectionLabel(page, helveticaBold, "CLIENTE", margin + 10, clientBlockTop - 5)
  page.drawText(clienteNombre, { x: margin + 10, y: clientBlockTop - 20, size: TYPE.body, font: helvetica, color: MONO.ink })
  if (clienteTelefono) {
    page.drawText(`Tel: ${clienteTelefono}`, { x: margin + 10, y: clientBlockTop - 33, size: TYPE.small, font: helvetica, color: MONO.label })
  }

  const vendedorX = margin + contentWidth / 2 + 20
  drawSectionLabel(page, helveticaBold, "VENDEDOR", vendedorX, clientBlockTop - 5)
  page.drawText(vendedor, { x: vendedorX, y: clientBlockTop - 20, size: TYPE.body, font: helvetica, color: MONO.ink })
  if (cierre.pago) {
    page.drawText(`Pago: ${cierre.pago}`, { x: vendedorX, y: clientBlockTop - 33, size: TYPE.small, font: helvetica, color: MONO.label })
  }

  const clientBoxHeight = 50
  drawRule(page, margin, width - margin, clientBlockTop - clientBoxHeight, { dotted: true })
  y -= clientBoxHeight + 10

  // === TABLA DE ITEMS ===
  drawSectionLabel(page, helveticaBold, "DETALLE DE PRODUCTOS", margin, y)
  y -= 4
  drawRule(page, margin, width - margin, y)
  y -= 20

  // Header de tabla (sin fill, mayusculas, MONO.label)
  page.drawText("DESCRIPCIÓN", { x: margin + 10, y, size: TYPE.small, font: helveticaBold, color: MONO.label })
  page.drawText("CANT.", { x: margin + 280, y, size: TYPE.small, font: helveticaBold, color: MONO.label })
  page.drawText("P. UNIT.", { x: margin + 330, y, size: TYPE.small, font: helveticaBold, color: MONO.label })
  page.drawText("SUBTOTAL", { x: margin + 410, y, size: TYPE.small, font: helveticaBold, color: MONO.label })
  page.drawText("GARANTÍA", { x: margin + 475, y, size: TYPE.small, font: helveticaBold, color: MONO.label })
  y -= 8
  drawRule(page, margin, width - margin, y)
  y -= 17

  // Filas de items
  for (const item of data.items) {
    page.drawText(item.descripcion.substring(0, 40), { x: margin + 10, y, size: TYPE.body, font: helvetica, color: MONO.ink })
    page.drawText(String(item.cantidad), { x: margin + 285, y, size: TYPE.body, font: helvetica, color: MONO.ink })
    page.drawText(formatCurrencyPDF(item.precioUnitario), { x: margin + 330, y, size: TYPE.body, font: helvetica, color: MONO.ink })
    page.drawText(formatCurrencyPDF(item.subtotal), { x: margin + 410, y, size: TYPE.body, font: helvetica, color: MONO.ink })
    page.drawText(item.diasGarantia > 0 ? `${item.diasGarantia} días` : "-", { x: margin + 478, y, size: TYPE.body, font: helvetica, color: MONO.ink })
    y -= 18
    drawRule(page, margin, width - margin, y + 10)
  }

  y -= 20

  // === TOTALES ===
  // Montos contra el borde derecho de la barra del total, para que se lean en columna.
  const drawMonto = (monto: number, size: number, font: typeof helvetica) => {
    const texto = formatCurrencyPDF(monto)
    page.drawText(texto, { x: width - margin - 10 - font.widthOfTextAtSize(texto, size), y, size, font, color: MONO.ink })
  }
  const drawFila = (fila: FilaCierre) => {
    page.drawText(`${fila.label}:`, { x: margin + 10, y, size: TYPE.body, font: helvetica, color: MONO.label })
    drawMonto(fila.monto, TYPE.body, helvetica)
    y -= 18
    drawRule(page, margin, width - margin, y + 10)
  }

  cierre.sumas.forEach(drawFila)
  y -= 5

  // Total (barra MONO.totalBg)
  page.drawRectangle({ x: margin, y: y - 8, width: contentWidth, height: 28, color: MONO.totalBg })
  page.drawText("TOTAL:", { x: margin + 10, y, size: TYPE.total, font: helveticaBold, color: MONO.ink })
  drawMonto(data.total, TYPE.total, helveticaBold)
  y -= 26

  cierre.ivaIncluido.forEach(drawFila)
  cierre.pagos.forEach(drawFila)
  if (cierre.saldo !== null) {
    page.drawText("Saldo pendiente:", { x: margin + 10, y, size: TYPE.body, font: helveticaBold, color: MONO.ink })
    drawMonto(cierre.saldo, TYPE.body, helveticaBold)
  }

  // === FOOTER ===
  const footerY = margin + 60

  drawRule(page, margin, width - margin, footerY)

  page.drawText(cierre.anulada ? "Esta venta fue anulada: el comprobante no es válido." : "Conserve este comprobante como prueba de compra.", { x: margin, y: footerY - 15, size: TYPE.fine, font: helvetica, color: MONO.faint })
  page.drawText("Los productos con garantía incluyen certificado por separado.", { x: margin, y: footerY - 27, size: TYPE.fine, font: helvetica, color: MONO.faint })
  if (!cierre.anulada) {
    page.drawText("¡Gracias por tu compra!", { x: margin, y: footerY - 42, size: 9, font: helveticaBold, color: MONO.ink })
  }

  const fechaImpresion = formatDateTimeValue(new Date(), data.zonaHoraria || DEFAULT_TIMEZONE)
  page.drawText(`Impreso: ${fechaImpresion}`, { x: width - margin - 110, y: footerY - 42, size: 7, font: helvetica, color: MONO.faint })

  const pdfBytes = await pdfDoc.save()
  return Buffer.from(pdfBytes)
}

// ========================================
// TICKET DE VENTA (58mm thermal printer)
// ========================================

export async function generateVentaTicketPDF(data: VentaPDFData, paperWidth: 58 | 80 = 58): Promise<Buffer> {
  const safe = (val: unknown): string => {
    if (val === null || val === undefined) return ""
    if (typeof val === "string") return val.replace(/[\r\n]+/g, " ").trim()
    if (typeof val === "number") return String(val)
    return ""
  }

  const formatDatePDF = (date: Date | string | null | undefined): string => {
    return formatDateTimeValue(date, data.zonaHoraria || DEFAULT_TIMEZONE)
  }

  const formatCurrencyPDF = (amount: number | null | undefined): string => {
    return formatCurrencyValue(amount, (data.moneda as CurrencyCode) || DEFAULT_CURRENCY)
  }

  // Convert mm to points (1mm = 2.835pt)
  const ticketWidth = Math.round(paperWidth * 2.835)
  const margin = paperWidth === 80 ? 14 : 10
  const contentWidth = ticketWidth - margin * 2
  const lineHeight = 11
  const smallLine = 9

  // Pre-calculate height
  const empresaNombre = safe(data.nombreEmpresa) || "Servicio Técnico"
  const telefonoEmpresa = safe(data.telefonoEmpresa)
  const direccionEmpresa = safe(data.direccionEmpresa)
  const clienteNombre = safe(data.cliente?.nombre) || "Consumidor Final"
  const clienteTelefono = safe(data.cliente?.telefono)
  const vendedor = safe(data.vendedor)
  const fecha = formatDatePDF(data.fecha)
  const cierre = cierreComprobante(data)

  let estimatedHeight = 0
  estimatedHeight += 60 // header (empresa + venta number)
  estimatedHeight += 10 // separator
  estimatedHeight += 30 // fecha + cliente
  if (clienteTelefono) estimatedHeight += smallLine
  estimatedHeight += 15 // vendedor + separator
  estimatedHeight += 15 // column header
  estimatedHeight += data.items.length * (lineHeight + smallLine + 4) // items (name + detail line)
  estimatedHeight += 15 // separator
  estimatedHeight += 20 // subtotal
  estimatedHeight += (cierre.sumas.length - 1) * lineHeight // descuento, IVA, redondeo
  estimatedHeight += 20 // total
  estimatedHeight += (cierre.ivaIncluido.length + cierre.pagos.length) * lineHeight
  if (cierre.saldo !== null) estimatedHeight += lineHeight
  if (cierre.anulada) estimatedHeight += 12
  estimatedHeight += 15 // metodo pago
  estimatedHeight += 40 // footer
  estimatedHeight += 20 // bottom margin

  const pdfDoc = await PDFLib.create()
  const page = pdfDoc.addPage([ticketWidth, estimatedHeight])
  const { height } = page.getSize()

  const { regular: font, bold: fontBold } = await embedCustomFonts(pdfDoc)

  const black = MONO.ink
  const gray = MONO.label
  const lightGray = MONO.rule

  // Helper: draw centered text
  const drawCenter = (text: string, yPos: number, size: number, f = font, color = black) => {
    const w = f.widthOfTextAtSize(text, size)
    page.drawText(text, { x: (ticketWidth - w) / 2, y: yPos, size, font: f, color })
  }

  // Helper: draw right-aligned text
  const drawRight = (text: string, yPos: number, size: number, f = font, color = black) => {
    const w = f.widthOfTextAtSize(text, size)
    page.drawText(text, { x: ticketWidth - margin - w, y: yPos, size, font: f, color })
  }

  // Helper: dashed separator line
  const drawDash = (yPos: number) => {
    const dash = "- ".repeat(18)
    const w = font.widthOfTextAtSize(dash, 6)
    page.drawText(dash, { x: (ticketWidth - w) / 2, y: yPos, size: 6, font, color: lightGray })
  }

  let y = height - margin

  // === HEADER: Empresa ===
  // Nombre empresa (centered, bold)
  const empresaSize = empresaNombre.length > 20 ? 9 : 11
  drawCenter(empresaNombre, y, empresaSize, fontBold)
  y -= 12

  if (telefonoEmpresa) {
    drawCenter(`Tel: ${telefonoEmpresa}`, y, 7, font, gray)
    y -= 9
  }
  if (direccionEmpresa) {
    // Truncate long addresses
    const addr = direccionEmpresa.length > 35 ? direccionEmpresa.substring(0, 35) + "..." : direccionEmpresa
    drawCenter(addr, y, 6, font, gray)
    y -= 9
  }

  y -= 3
  drawDash(y)
  y -= 10

  // === VENTA NUMBER + FECHA ===
  drawCenter(`VENTA #${String(data.numeroVenta).padStart(4, "0")}`, y, 10, fontBold)
  y -= 12
  if (cierre.anulada) {
    drawCenter("VENTA ANULADA", y, 9, fontBold)
    y -= 12
  }
  drawCenter(fecha, y, 7, font, gray)
  y -= 12

  drawDash(y)
  y -= 10

  // === CLIENTE + VENDEDOR ===
  page.drawText("Cliente:", { x: margin, y, size: 7, font, color: gray })
  page.drawText(clienteNombre.substring(0, 22), { x: margin + 30, y, size: 7, font: fontBold, color: black })
  y -= smallLine

  if (clienteTelefono) {
    page.drawText("Tel:", { x: margin, y, size: 7, font, color: gray })
    page.drawText(clienteTelefono, { x: margin + 30, y, size: 7, font, color: black })
    y -= smallLine
  }

  page.drawText("Vendedor:", { x: margin, y, size: 7, font, color: gray })
  page.drawText(vendedor.substring(0, 20), { x: margin + 36, y, size: 7, font, color: black })
  y -= 10

  drawDash(y)
  y -= 10

  // === ITEMS ===
  // Column headers
  page.drawText("Producto", { x: margin, y, size: 6, font: fontBold, color: gray })
  drawRight("Total", y, 6, fontBold, gray)
  y -= 8

  for (const item of data.items) {
    // Product name (full width, may truncate)
    const name = item.descripcion.length > 28 ? item.descripcion.substring(0, 28) + "..." : item.descripcion
    page.drawText(name, { x: margin, y, size: 7, font: fontBold, color: black })
    y -= smallLine

    // Quantity x price                  subtotal
    const qtyPrice = `  ${item.cantidad} x ${formatCurrencyPDF(item.precioUnitario)}`
    page.drawText(qtyPrice, { x: margin, y, size: 7, font, color: gray })
    drawRight(formatCurrencyPDF(item.subtotal), y, 7, font, black)

    if (item.diasGarantia > 0) {
      y -= smallLine
      page.drawText(`  Garantía: ${item.diasGarantia} días`, { x: margin, y, size: 6, font, color: gray })
    }

    y -= lineHeight + 1
  }

  y -= 2
  drawDash(y)
  y -= 10

  // === TOTALES ===
  const drawFila = (label: string, monto: number, negrita = false) => {
    page.drawText(`${label}:`, { x: margin, y, size: 7, font: negrita ? fontBold : font, color: negrita ? black : gray })
    drawRight(formatCurrencyPDF(monto), y, 7, negrita ? fontBold : font, black)
    y -= lineHeight
  }

  for (const fila of cierre.sumas) drawFila(fila.label, fila.monto)

  // Total line (bigger, bold)
  y -= 2
  page.drawRectangle({ x: margin, y: y - 3, width: contentWidth, height: 14, color: MONO.totalBg })
  page.drawText("TOTAL:", { x: margin + 3, y, size: 9, font: fontBold, color: black })
  drawRight(formatCurrencyPDF(data.total), y, 9, fontBold, black)
  y -= 18

  for (const fila of cierre.ivaIncluido) drawFila(fila.label, fila.monto)

  if (cierre.pago) {
    page.drawText("Pago:", { x: margin, y, size: 7, font, color: gray })
    page.drawText(cierre.pago, { x: margin + 22, y, size: 7, font: fontBold, color: black })
    y -= lineHeight
  }
  for (const fila of cierre.pagos) drawFila(fila.label, fila.monto)
  if (cierre.saldo !== null) drawFila("Saldo pendiente", cierre.saldo, true)
  y -= 3

  drawDash(y)
  y -= 10

  // === FOOTER ===
  if (cierre.anulada) {
    drawCenter("Este comprobante no es válido", y, 7, fontBold)
  } else {
    drawCenter("¡Gracias por tu compra!", y, 8, fontBold)
    y -= 10
    drawCenter("Conserve este ticket", y, 6, font, gray)
    y -= 8
    drawCenter("como comprobante", y, 6, font, gray)
  }

  const pdfBytes = await pdfDoc.save()
  return Buffer.from(pdfBytes)
}

// ========================================
// CERTIFICADO DE GARANTIA DE VENTA
// ========================================


// ========================================
// TÉRMINOS DE GARANTÍA (comprobante de entrega y certificado de venta)
// ========================================

/**
 * Corta un texto en líneas que entran en `maxW`. Respeta los saltos de línea
 * del texto (los términos se escriben en renglones) y parte palabras que solas
 * no entran.
 */
export function wrapPdfTexto(texto: string, font: PDFFont, size: number, maxW: number): string[] {
  const salida: string[] = []
  for (const parrafo of texto.replace(/\r\n?/g, "\n").split("\n")) {
    const limpio = parrafo.replace(/\s+/g, " ").trim()
    if (!limpio) continue
    let linea = ""
    for (let palabra of limpio.split(" ")) {
      while (font.widthOfTextAtSize(palabra, size) > maxW && palabra.length > 1) {
        if (linea) {
          salida.push(linea)
          linea = ""
        }
        let corte = palabra.length - 1
        while (corte > 1 && font.widthOfTextAtSize(palabra.slice(0, corte), size) > maxW) corte--
        salida.push(palabra.slice(0, corte))
        palabra = palabra.slice(corte)
      }
      const tentativa = linea ? `${linea} ${palabra}` : palabra
      if (linea && font.widthOfTextAtSize(tentativa, size) > maxW) {
        salida.push(linea)
        linea = palabra
      } else {
        linea = tentativa
      }
    }
    if (linea) salida.push(linea)
  }
  return salida
}

/** Qué cubre y qué no de una garantía (migración 444). */
export interface CoberturaPDF {
  alcance: string | null
  exclusiones: string[]
}

export interface LineaTerminosPdf {
  texto: string
  titulo: boolean
}

/**
 * Las condiciones de la entrega y los términos de la org en líneas para el
 * PDF, con un tope de líneas (el comprobante es de una sola hoja). Si no entra
 * todo, la última línea termina en "..." y remite al taller.
 */
export function lineasTerminosGarantia(
  condicionesEntrega: string | null | undefined,
  terminosOrg: string | null | undefined,
  font: PDFFont,
  size: number,
  maxW: number,
  maxLineas: number,
  cobertura?: CoberturaPDF | null
): LineaTerminosPdf[] {
  const lineas: LineaTerminosPdf[] = []
  for (const b of bloquesTerminosGarantia(condicionesEntrega, terminosOrg, cobertura)) {
    lineas.push({ texto: b.titulo.toUpperCase(), titulo: true })
    for (const l of wrapPdfTexto(b.texto, font, size, maxW)) lineas.push({ texto: l, titulo: false })
  }
  if (maxLineas <= 0) return []
  if (lineas.length <= maxLineas) return lineas
  const recortadas = lineas.slice(0, maxLineas)
  const ultima = recortadas[recortadas.length - 1]
  const aviso = "... (texto completo en el taller)"
  let texto = ultima.titulo ? aviso.slice(4) : ultima.texto
  while (texto && font.widthOfTextAtSize(`${texto} ${aviso}`, size) > maxW) texto = texto.slice(0, -1)
  recortadas[recortadas.length - 1] = { texto: ultima.titulo ? aviso.slice(4) : `${texto.trimEnd()} ${aviso}`, titulo: false }
  return recortadas
}

interface GarantiaVentaPDFData {
  numeroGarantia: string
  venta: {
    numeroVenta: number
    fecha: Date
  }
  cliente: {
    nombre: string
    telefono?: string | null
  }
  item: {
    descripcion: string
    cantidad: number
    marca?: string | null
  }
  diasValidez: number
  fechaInicio: Date
  fechaVencimiento: Date
  nombreEmpresa?: string
  telefonoEmpresa?: string | null
  direccionEmpresa?: string | null
  logoUrl?: string | null
  moneda?: string
  zonaHoraria?: string
  firmaEncargado?: string | null
  firmaEncargadoMime?: string | null
  nombreEncargado?: string | null
  /** Términos de garantía de la org (402). Si hay, reemplazan las condiciones genéricas. */
  terminosGarantia?: string | null
  /** Qué no cubre esta garantía (444). Se imprime aparte, antes de los términos. */
  cobertura?: CoberturaPDF | null
}

export async function generateGarantiaVentaPDF(data: GarantiaVentaPDFData): Promise<Buffer> {
  const safe = (val: unknown): string => {
    if (val === null || val === undefined) return ""
    if (typeof val === "string") return val.replace(/[\r\n]+/g, " ").trim()
    if (typeof val === "number") return String(val)
    return ""
  }

  const formatDatePDF = (date: Date | string | null | undefined): string => {
    if (!date) return ""
    const d = new Date(date)
    if (isNaN(d.getTime())) return ""
    return d.toLocaleDateString("es-AR", { day: "2-digit", month: "long", year: "numeric", timeZone: data.zonaHoraria || DEFAULT_TIMEZONE })
  }

  // Extraer datos
  const empresaNombre = safe(data.nombreEmpresa) || "Servicio Técnico"
  const telefonoEmpresa = safe(data.telefonoEmpresa)
  const direccionEmpresa = safe(data.direccionEmpresa)
  const numeroGarantia = safe(data.numeroGarantia)
  const clienteNombre = safe(data.cliente?.nombre) || "Consumidor Final"
  const clienteTelefono = safe(data.cliente?.telefono)
  const productoDescripcion = safe(data.item?.descripcion)
  const productoCantidad = data.item?.cantidad || 1
  const fechaInicio = formatDatePDF(data.fechaInicio)
  const fechaVencimiento = formatDatePDF(data.fechaVencimiento)
  const numeroVenta = data.venta?.numeroVenta || 0
  const fechaVenta = formatDatePDF(data.venta?.fecha)

  // Crear documento PDF
  const pdfDoc = await PDFLib.create()
  const page = pdfDoc.addPage([595, 842]) // A4
  const { width, height } = page.getSize()

  // Cargar fuentes
  const { regular: helvetica, bold: helveticaBold } = await embedCustomFonts(pdfDoc)

  const margin = 40
  const contentWidth = width - (margin * 2)

  let y = height - margin - 20

  // === LOGO (si existe) ===
  let logoWidth = 0
  const logoImage = await embedLogo(pdfDoc, data.logoUrl)
  if (logoImage) {
    const logoDims = logoImage.scale(1)
    const maxLogoHeight = 50
    const maxLogoWidth = 80
    const scale = Math.min(maxLogoHeight / logoDims.height, maxLogoWidth / logoDims.width)
    const scaledWidth = logoDims.width * scale
    const scaledHeight = logoDims.height * scale

    page.drawImage(logoImage, {
      x: margin,
      y: height - margin - 10 - scaledHeight,
      width: scaledWidth,
      height: scaledHeight,
    })

    logoWidth = scaledWidth + 15
  }

  // Bloque GARANTÍA (lado derecho, alineado a la derecha, como el remito/venta)
  const garantiaDocLabel = "GARANTÍA"
  const garantiaDocLabelWidth = helveticaBold.widthOfTextAtSize(garantiaDocLabel, TYPE.docTitle)
  page.drawText(garantiaDocLabel, {
    x: width - margin - garantiaDocLabelWidth,
    y: height - margin - 12,
    size: TYPE.docTitle,
    font: helveticaBold,
    color: MONO.ink,
  })
  const numeroWidth = helveticaBold.widthOfTextAtSize(numeroGarantia, TYPE.docNumber)
  page.drawText(numeroGarantia, {
    x: width - margin - numeroWidth,
    y: height - margin - 34,
    size: TYPE.docNumber,
    font: helveticaBold,
    color: MONO.ink,
  })
  const fechaLabel = `Fecha: ${fechaInicio}`
  const fechaLabelWidth = helvetica.widthOfTextAtSize(fechaLabel, TYPE.small)
  page.drawText(fechaLabel, {
    x: width - margin - fechaLabelWidth,
    y: height - margin - 50,
    size: TYPE.small,
    font: helvetica,
    color: MONO.label,
  })

  // === HEADER: Empresa === (va después del bloque de la derecha: el ancho
  // disponible depende de lo que ocupan el título, el número y la fecha)
  const empresaX = margin + logoWidth
  const empresaMaxW = width - margin - Math.max(garantiaDocLabelWidth, numeroWidth, fechaLabelWidth) - 16 - empresaX
  const nombreAjustado = ajustarNombreEncabezado(helveticaBold, empresaNombre, 16, 11, empresaMaxW)
  page.drawText(nombreAjustado.text, { x: empresaX, y, size: nombreAjustado.size, font: helveticaBold, color: MONO.ink })
  y -= 16
  if (telefonoEmpresa) {
    page.drawText(truncarAncho(helvetica, `Tel: ${telefonoEmpresa}`, TYPE.small, empresaMaxW), { x: empresaX, y, size: TYPE.small, font: helvetica, color: MONO.label })
    y -= 12
  }
  if (direccionEmpresa) {
    page.drawText(truncarAncho(helvetica, direccionEmpresa, TYPE.small, empresaMaxW), { x: empresaX, y, size: TYPE.small, font: helvetica, color: MONO.label })
    y -= 12
  }


  y = height - margin - 90

  // Linea separadora
  drawRule(page, margin, width - margin, y)
  y -= 20

  // === TITULO ===
  const titleText = "CERTIFICADO DE GARANTÍA"
  const titleWidth = helveticaBold.widthOfTextAtSize(titleText, TYPE.docTitle)
  page.drawText(titleText, { x: (width - titleWidth) / 2, y, size: TYPE.docTitle, font: helveticaBold, color: MONO.ink })
  y -= 30

  // === DATOS DEL CLIENTE (sin caja: heading tipográfico + filas planas) ===
  drawSectionLabel(page, helveticaBold, "DATOS DEL CLIENTE", margin + 10, y)
  y -= 18
  page.drawText("Nombre:", { x: margin + 15, y, size: TYPE.small, font: helvetica, color: MONO.label })
  page.drawText(clienteNombre, { x: margin + 65, y, size: TYPE.body, font: helveticaBold, color: MONO.ink })
  if (clienteTelefono) {
    page.drawText("Teléfono:", { x: margin + 280, y, size: TYPE.small, font: helvetica, color: MONO.label })
    page.drawText(clienteTelefono, { x: margin + 335, y, size: TYPE.body, font: helvetica, color: MONO.ink })
  }
  y -= 17
  page.drawText("Venta N°:", { x: margin + 15, y, size: TYPE.small, font: helvetica, color: MONO.label })
  page.drawText(`${String(numeroVenta).padStart(4, "0")}`, { x: margin + 65, y, size: TYPE.body, font: helveticaBold, color: MONO.ink })
  page.drawText("Fecha:", { x: margin + 150, y, size: TYPE.small, font: helvetica, color: MONO.label })
  page.drawText(fechaVenta, { x: margin + 190, y, size: TYPE.body, font: helvetica, color: MONO.ink })
  y -= 15
  drawRule(page, margin, width - margin, y, { dotted: true })
  y -= 22

  // === PRODUCTO CUBIERTO POR LA GARANTÍA (sin caja) ===
  drawSectionLabel(page, helveticaBold, "PRODUCTO CUBIERTO POR LA GARANTÍA", margin + 10, y)
  y -= 18
  page.drawText("Producto:", { x: margin + 15, y, size: TYPE.small, font: helvetica, color: MONO.label })
  // Truncar descripción si es muy larga
  let descripcionDisplay = productoDescripcion
  const maxDescWidth = contentWidth - 135
  while (helvetica.widthOfTextAtSize(descripcionDisplay, TYPE.body) > maxDescWidth && descripcionDisplay.length > 3) {
    descripcionDisplay = descripcionDisplay.slice(0, -4) + "..."
  }
  page.drawText(descripcionDisplay, { x: margin + 65, y, size: TYPE.body, font: helveticaBold, color: MONO.ink })
  y -= 17
  page.drawText("Cantidad:", { x: margin + 15, y, size: TYPE.small, font: helvetica, color: MONO.label })
  page.drawText(String(productoCantidad), { x: margin + 65, y, size: TYPE.body, font: helveticaBold, color: MONO.ink })
  y -= 15
  drawRule(page, margin, width - margin, y, { dotted: true })
  y -= 24

  // === VIGENCIA DE LA GARANTÍA ===
  drawSectionLabel(page, helveticaBold, "VIGENCIA DE LA GARANTÍA", margin + 10, y)
  const vigenteBadgeWidth = measureBadgeWidth(helveticaBold, "VIGENTE")
  drawOutlinedBadge(page, helveticaBold, "VIGENTE", width - margin - vigenteBadgeWidth, y + 10)
  y -= 40

  // Días grandes, centrados
  const diasText = `${data.diasValidez}`
  const diasSize = 36
  const diasWidth = helveticaBold.widthOfTextAtSize(diasText, diasSize)
  const diasLabelText = "DÍAS"
  const diasLabelWidth = helveticaBold.widthOfTextAtSize(diasLabelText, TYPE.body)
  const diasBlockWidth = diasWidth + 8 + diasLabelWidth
  const diasBlockX = margin + (contentWidth - diasBlockWidth) / 2
  page.drawText(diasText, { x: diasBlockX, y: y - 26, size: diasSize, font: helveticaBold, color: MONO.ink })
  page.drawText(diasLabelText, { x: diasBlockX + diasWidth + 8, y: y - 18, size: TYPE.body, font: helveticaBold, color: MONO.label })
  y -= 48

  // Desde / Hasta
  const vigColX2 = margin + contentWidth / 2 + 20
  page.drawText("DESDE", { x: margin + 15, y, size: TYPE.small, font: helveticaBold, color: MONO.label })
  page.drawText(fechaInicio, { x: margin + 15, y: y - 14, size: TYPE.body, font: helveticaBold, color: MONO.ink })
  page.drawText("HASTA", { x: vigColX2, y, size: TYPE.small, font: helveticaBold, color: MONO.label })
  page.drawText(fechaVencimiento, { x: vigColX2, y: y - 14, size: TYPE.body, font: helveticaBold, color: MONO.ink })
  y -= 32
  drawRule(page, margin, width - margin, y, { dotted: true })
  y -= 22

  // === CONDICIONES DE LA GARANTÍA (sin caja, viñetas de texto) ===
  // Con términos propios de la org (402) se imprimen esos; si no, las
  // condiciones genéricas de siempre.
  // Qué no cubre esta garantía (444): va siempre, haya términos de la org o no.
  const coberturaTexto = data.cobertura ? textoCobertura(data.cobertura) : null
  const coberturaLineas = coberturaTexto ? wrapPdfTexto(coberturaTexto, helveticaBold, TYPE.small, contentWidth - 20) : []
  const terminosOrgLineas = lineasTerminosGarantia(
    null,
    data.terminosGarantia,
    helvetica,
    TYPE.small,
    contentWidth - 20,
    // Lo que entra entre acá y la firma (75) + el pie (60), menos la cobertura.
    Math.floor((y - 18 - 75 - 8 - 60) / 11) - coberturaLineas.length
  ).filter((l) => !l.titulo)

  drawSectionLabel(
    page,
    helveticaBold,
    terminosOrgLineas.length > 0 ? "TÉRMINOS DE GARANTÍA" : "CONDICIONES DE LA GARANTÍA",
    margin + 10,
    y
  )
  y -= 18

  if (coberturaLineas.length > 0) {
    for (const l of coberturaLineas) {
      page.drawText(l, { x: margin + 10, y, size: TYPE.small, font: helveticaBold, color: MONO.ink })
      y -= 11
    }
    y -= 2
  }

  if (terminosOrgLineas.length > 0) {
    for (const linea of terminosOrgLineas) {
      page.drawText(linea.texto, { x: margin + 10, y, size: TYPE.small, font: helvetica, color: MONO.label })
      y -= 11
    }
    y -= 2
  } else {
    const condiciones = [
      "Esta garantía cubre defectos de fabricación del producto.",
      "No cubre daños por mal uso, caídas, líquidos o manipulación inadecuada.",
      "Para hacer efectiva la garantía, presentá este certificado y el producto.",
      "La garantía no es transferible. El producto será reparado o reemplazado según disponibilidad.",
    ]

    for (const condicion of condiciones) {
      page.drawText(`• ${condicion}`, { x: margin + 10, y, size: TYPE.small, font: helvetica, color: MONO.label })
      y -= 13
    }
  }

  // === FIRMA DEL ENCARGADO (caja con contorno, mismo tratamiento que las firmas de entrega) ===
  y -= 8
  const sigBoxW = 200
  const sigBoxH = 75
  const sigBoxX = width - margin - sigBoxW

  page.drawRectangle({ x: sigBoxX, y: y - sigBoxH, width: sigBoxW, height: sigBoxH, borderColor: MONO.rule, borderWidth: RULE_WIDTH })
  drawSectionLabel(page, helveticaBold, "Firma del encargado", sigBoxX + 12, y - 12)

  // Embed signature image if available
  if (data.firmaEncargado) {
    try {
      const sigBytes = Buffer.from(data.firmaEncargado, "base64")
      const sigUint8 = new Uint8Array(sigBytes)
      let sigImage
      const sigMime = data.firmaEncargadoMime || "image/png"
      if (sigMime.includes("png")) {
        sigImage = await pdfDoc.embedPng(sigUint8)
      } else {
        sigImage = await pdfDoc.embedJpg(sigUint8)
      }
      if (sigImage) {
        const sigDims = sigImage.scale(1)
        const sigScale = Math.min((sigBoxW - 40) / sigDims.width, 32 / sigDims.height)
        const sigW = sigDims.width * sigScale
        const sigH = sigDims.height * sigScale
        page.drawImage(sigImage, { x: sigBoxX + (sigBoxW - sigW) / 2, y: y - sigBoxH + 33, width: sigW, height: sigH })
      }
    } catch (sigError) {
      console.error("Error embedding signature:", sigError)
    }
  }

  drawRule(page, sigBoxX + 20, sigBoxX + sigBoxW - 20, y - sigBoxH + 28, { color: MONO.ink })
  const firmaLabel = data.nombreEncargado || "Encargado"
  page.drawText(firmaLabel.substring(0, 28), { x: sigBoxX + 20, y: y - sigBoxH + 16, size: TYPE.fine, font: helvetica, color: MONO.ink })

  y -= sigBoxH

  // === FOOTER ===
  const footerY = 40
  drawRule(page, margin, width - margin, footerY + 10)
  page.drawText("Conservá este certificado junto con tu comprobante de compra.", { x: margin, y: footerY - 5, size: TYPE.fine, font: helvetica, color: MONO.faint })

  const fechaImpresion = formatDateValue(new Date(), data.zonaHoraria || DEFAULT_TIMEZONE)
  page.drawText(`Emitido: ${fechaImpresion}`, { x: width - margin - 110, y: footerY - 5, size: 7, font: helvetica, color: MONO.faint })

  const pdfBytes = await pdfDoc.save()
  return Buffer.from(pdfBytes)
}

// ========================================
// COMPROBANTE DE ENTREGA
// ========================================

interface ComprobanteEntregaPDFData {
  numeroOrden: number
  codigoOrden?: string | null
  fechaIngreso: Date
  fechaEntrega: Date
  cliente: {
    nombre: string
    telefono: string
    email?: string | null
  }
  dispositivo: string
  tipoDispositivo: string
  marca?: string | null
  problemaReportado: string
  diagnostico?: string | null
  // Firmas
  firmaClienteEntrega: string // base64
  firmaClienteMime: string
  firmaEncargadoEntrega: string // base64
  firmaEncargadoMime: string
  entregadoPor: string // nombre del usuario
  notasEntrega?: string | null
  // Empresa
  nombreEmpresa?: string
  telefonoEmpresa?: string | null
  direccionEmpresa?: string | null
  ciudadEmpresa?: string | null
  provinciaEmpresa?: string | null
  codigoPostalEmpresa?: string | null
  logoUrl?: string | null
  moneda?: string
  zonaHoraria?: string
  esRetiroSinReparacion?: boolean
  /** Garantía de la orden; sin ella no se imprime el bloque de días y vencimiento. */
  garantia?: { dias: number; fechaVencimiento: Date; notas?: string | null } | null
  /** Términos de garantía de la org (402). Se imprimen después de las condiciones de la entrega. */
  terminosGarantia?: string | null
  /** Qué cubre y qué no (444). Se imprime antes de las condiciones de la entrega. */
  cobertura?: CoberturaPDF | null
}

export async function generateComprobanteEntregaPDF(data: ComprobanteEntregaPDFData): Promise<Buffer> {
  const safe = (val: unknown): string => {
    if (val === null || val === undefined) return ""
    if (typeof val === "string") return val.replace(/[\r\n]+/g, " ").trim()
    if (typeof val === "number") return String(val)
    return ""
  }

  const formatDatePDF = (date: Date | string | null | undefined): string => {
    return formatDateValue(date, data.zonaHoraria || DEFAULT_TIMEZONE)
  }

  const formatDateTimePDF = (date: Date | string | null | undefined): string => {
    return formatDateTimeValue(date, data.zonaHoraria || DEFAULT_TIMEZONE)
  }

  // Extraer datos
  const empresaNombre = safe(data.nombreEmpresa) || "Servicio Técnico"
  const telefonoEmpresa = safe(data.telefonoEmpresa)
  const direccionEmpresa = safe(data.direccionEmpresa)
  const ciudadEmpresa = safe(data.ciudadEmpresa)
  const provinciaEmpresa = safe(data.provinciaEmpresa)
  const codigoPostalEmpresa = safe(data.codigoPostalEmpresa)
  const numeroOrden = data.numeroOrden
  const codigoOrden = safe(data.codigoOrden)
  const fechaIngreso = formatDatePDF(data.fechaIngreso)
  const fechaEntrega = formatDateTimePDF(data.fechaEntrega)
  const clienteNombre = safe(data.cliente?.nombre) || "Sin nombre"
  const clienteTelefono = safe(data.cliente?.telefono)
  const clienteEmail = safe(data.cliente?.email)
  const dispositivo = safe(data.dispositivo)
  const tipoDispositivo = safe(data.tipoDispositivo)
  const marca = safe(data.marca)
  const problemaReportado = safe(data.problemaReportado)
  const diagnostico = safe(data.diagnostico)
  const entregadoPor = safe(data.entregadoPor)
  const notasEntrega = safe(data.notasEntrega)

  // Crear documento PDF
  const pdfDoc = await PDFLib.create()
  const page = pdfDoc.addPage([595, 842]) // A4
  const { width, height } = page.getSize()

  // Cargar fuentes
  const { regular: helvetica, bold: helveticaBold } = await embedCustomFonts(pdfDoc)

  const esRetiro = data.esRetiroSinReparacion || false

  const margin = 40
  const contentWidth = width - (margin * 2)
  const cardGap = 10
  const halfWidth = (contentWidth - cardGap) / 2

  let y = height - margin - 20

  // === LOGO (si existe) ===
  let logoWidth = 0
  const logoImage = await embedLogo(pdfDoc, data.logoUrl)
  if (logoImage) {
    const logoDims = logoImage.scale(1)
    const maxLogoHeight = 45
    const maxLogoWidth = 60
    const scale = Math.min(maxLogoHeight / logoDims.height, maxLogoWidth / logoDims.width)
    const scaledWidth = logoDims.width * scale
    const scaledHeight = logoDims.height * scale
    page.drawImage(logoImage, { x: margin, y: y - scaledHeight + 5, width: scaledWidth, height: scaledHeight })
    logoWidth = scaledWidth + 12
  }

  // Bloque ENTREGA/RETIRO (lado derecho, alineado a la derecha, como los demás comprobantes)
  const badgeText = esRetiro ? "RETIRO" : "ENTREGA"
  const entregaBadgeWidth = measureBadgeWidth(helveticaBold, badgeText)
  drawOutlinedBadge(page, helveticaBold, badgeText, width - margin - entregaBadgeWidth, height - margin - 2)

  const ordenDisplay = codigoOrden || `#${String(numeroOrden).padStart(4, "0")}`
  const ordenTextWidth = helveticaBold.widthOfTextAtSize(ordenDisplay, TYPE.docNumber)
  page.drawText(ordenDisplay, {
    x: width - margin - ordenTextWidth,
    y: height - margin - 34,
    size: TYPE.docNumber,
    font: helveticaBold,
    color: MONO.ink,
  })
  const fechaLabel = `Fecha: ${fechaEntrega}`
  const fechaLabelWidth = helvetica.widthOfTextAtSize(fechaLabel, TYPE.small)
  page.drawText(fechaLabel, {
    x: width - margin - fechaLabelWidth,
    y: height - margin - 50,
    size: TYPE.small,
    font: helvetica,
    color: MONO.label,
  })

  // === HEADER: Empresa === (va después del bloque de la derecha: el ancho
  // disponible depende de lo que ocupan el título, el número y la fecha)
  const empresaX = margin + logoWidth
  const empresaMaxW = width - margin - Math.max(entregaBadgeWidth, ordenTextWidth, fechaLabelWidth) - 16 - empresaX
  const nombreAjustado = ajustarNombreEncabezado(helveticaBold, empresaNombre, 16, 11, empresaMaxW)
  page.drawText(nombreAjustado.text, { x: empresaX, y, size: nombreAjustado.size, font: helveticaBold, color: MONO.ink })
  y -= 16
  if (telefonoEmpresa) {
    page.drawText(truncarAncho(helvetica, `Tel: ${telefonoEmpresa}`, TYPE.small, empresaMaxW), { x: empresaX, y, size: TYPE.small, font: helvetica, color: MONO.label })
    y -= 12
  }
  const entregaLocationParts: string[] = []
  if (direccionEmpresa) entregaLocationParts.push(direccionEmpresa)
  if (ciudadEmpresa) entregaLocationParts.push(ciudadEmpresa)
  if (codigoPostalEmpresa) entregaLocationParts.push(`CP ${codigoPostalEmpresa}`)
  if (provinciaEmpresa) entregaLocationParts.push(provinciaEmpresa)
  if (entregaLocationParts.length > 0) {
    page.drawText(truncarAncho(helvetica, entregaLocationParts.join(", "), TYPE.small, empresaMaxW), { x: empresaX, y, size: TYPE.small, font: helvetica, color: MONO.label })
  }


  y = height - margin - 90

  // Linea separadora
  drawRule(page, margin, width - margin, y)
  y -= 20

  // === TITULO ===
  const titleText = esRetiro ? "ORDEN DE RETIRO - SIN REPARACIÓN" : "COMPROBANTE DE ENTREGA"
  const titleWidth = helveticaBold.widthOfTextAtSize(titleText, TYPE.docTitle)
  page.drawText(titleText, { x: (width - titleWidth) / 2, y, size: TYPE.docTitle, font: helveticaBold, color: MONO.ink })
  y -= 30

  // === GRID: CLIENTE | DISPOSITIVO (sin caja, columnas tipográficas) ===
  const clientBlockTop = y
  drawSectionLabel(page, helveticaBold, "CLIENTE", margin + 10, clientBlockTop - 5)
  page.drawText(clienteNombre.substring(0, 28), { x: margin + 10, y: clientBlockTop - 20, size: TYPE.body, font: helveticaBold, color: MONO.ink })
  page.drawText(`Tel: ${clienteTelefono}`, { x: margin + 10, y: clientBlockTop - 33, size: TYPE.small, font: helvetica, color: MONO.label })
  if (clienteEmail) {
    page.drawText(clienteEmail.substring(0, 25), { x: margin + 10, y: clientBlockTop - 45, size: TYPE.small, font: helvetica, color: MONO.label })
  }

  const dispX = margin + contentWidth / 2 + 20
  drawSectionLabel(page, helveticaBold, "DISPOSITIVO", dispX, clientBlockTop - 5)
  page.drawText(dispositivo.substring(0, 25), { x: dispX, y: clientBlockTop - 20, size: TYPE.body, font: helveticaBold, color: MONO.ink })
  page.drawText(tipoDispositivo, { x: dispX, y: clientBlockTop - 33, size: TYPE.small, font: helvetica, color: MONO.label })
  if (marca) {
    page.drawText(`Marca: ${marca}`, { x: dispX, y: clientBlockTop - 45, size: TYPE.small, font: helvetica, color: MONO.label })
  }

  const clientBoxHeight = 55
  drawRule(page, margin, width - margin, clientBlockTop - clientBoxHeight, { dotted: true })
  y -= clientBoxHeight + 15

  // === FECHAS Y ENTREGADO POR (plano, mismo tratamiento que la página de entrega de generateOrdenPDF) ===
  page.drawText("Ingreso:", { x: margin, y, size: TYPE.small, font: helvetica, color: MONO.label })
  page.drawText(fechaIngreso, { x: margin + 110, y, size: TYPE.body, font: helveticaBold, color: MONO.ink })
  y -= 16

  page.drawText(esRetiro ? "Retiro:" : "Entrega:", { x: margin, y, size: TYPE.small, font: helvetica, color: MONO.label })
  page.drawText(fechaEntrega, { x: margin + 110, y, size: TYPE.body, font: helveticaBold, color: MONO.ink })
  y -= 16

  page.drawText("Entregado por:", { x: margin, y, size: TYPE.small, font: helvetica, color: MONO.label })
  page.drawText(entregadoPor, { x: margin + 110, y, size: TYPE.body, font: helveticaBold, color: MONO.ink })
  y -= 20

  // === PROBLEMA / DIAGNOSTICO ===
  drawSectionLabel(page, helveticaBold, esRetiro ? "MOTIVO DE NO REPARACIÓN" : "TRABAJO REALIZADO", margin, y)
  y -= 16
  page.drawText("Problema:", { x: margin, y, size: TYPE.small, font: helvetica, color: MONO.label })
  page.drawText(problemaReportado.substring(0, 70), { x: margin + 60, y, size: TYPE.body, font: helvetica, color: MONO.ink })
  y -= 14
  if (diagnostico) {
    page.drawText("Diagnóstico:", { x: margin, y, size: TYPE.small, font: helvetica, color: MONO.label })
    page.drawText(diagnostico.substring(0, 65), { x: margin + 70, y, size: TYPE.body, font: helvetica, color: MONO.ink })
    y -= 14
  }
  y -= 6
  drawRule(page, margin, width - margin, y, { dotted: true })
  y -= 18

  // === NOTAS DE ENTREGA (si hay) ===
  if (notasEntrega) {
    drawSectionLabel(page, helveticaBold, "NOTAS DE ENTREGA", margin, y)
    y -= 14
    page.drawText(notasEntrega.substring(0, 80), { x: margin, y, size: TYPE.body, font: helvetica, color: MONO.ink })
    y -= 12
  }

  // === GARANTÍA (días, vencimiento, condiciones de la entrega y términos de la org) ===
  // Un retiro sin reparación no tiene garantía. Lo que no entra en la hoja se
  // corta con "..." (las firmas, los términos de entrega y el pie van fijos
  // debajo: ~200 pt).
  const garantiaEntrega = esRetiro ? null : data.garantia ?? null
  const terminosEntrega = esRetiro
    ? []
    : lineasTerminosGarantia(
        garantiaEntrega?.notas,
        data.terminosGarantia,
        helvetica,
        TYPE.small,
        contentWidth,
        Math.floor((y - 14 - (garantiaEntrega ? 13 : 0) - 240) / 10),
        garantiaEntrega ? data.cobertura : null
      )
  if (garantiaEntrega || terminosEntrega.length > 0) {
    y -= 4
    drawSectionLabel(page, helveticaBold, "GARANTÍA", margin, y)
    y -= 14
    if (garantiaEntrega) {
      const diasTxt = `${garantiaEntrega.dias} ${garantiaEntrega.dias === 1 ? "día" : "días"}`
      page.drawText(`${diasTxt} · vigente hasta el ${formatDatePDF(garantiaEntrega.fechaVencimiento)}`, {
        x: margin,
        y,
        size: TYPE.body,
        font: helveticaBold,
        color: MONO.ink,
      })
      y -= 13
    }
    for (const linea of terminosEntrega) {
      page.drawText(linea.texto, {
        x: margin,
        y,
        size: linea.titulo ? TYPE.fine : TYPE.small,
        font: linea.titulo ? helveticaBold : helvetica,
        color: linea.titulo ? MONO.ink : MONO.label,
      })
      y -= 10
    }
  }

  // === SECCION DE FIRMAS (misma caja con contorno que la página de entrega de generateOrdenPDF) ===
  y -= 8
  drawRule(page, margin, width - margin, y)
  drawSectionLabel(page, helveticaBold, "FIRMAS DE CONFORMIDAD", margin, y - 15)
  y -= 40

  const firmaClienteX = margin
  const firmaEncargadoX = margin + halfWidth + cardGap

  // Firma Cliente
  page.drawRectangle({ x: firmaClienteX, y: y - 85, width: halfWidth, height: 100, borderColor: MONO.rule, borderWidth: RULE_WIDTH })
  drawSectionLabel(page, helveticaBold, "Cliente (quien recibe)", firmaClienteX + 12, y + 5)

  try {
    const firmaClienteBytes = Uint8Array.from(atob(data.firmaClienteEntrega), c => c.charCodeAt(0))
    const firmaClienteImage = await pdfDoc.embedPng(firmaClienteBytes)
    const clienteDims = firmaClienteImage.scale(1)
    const clienteScale = Math.min((halfWidth - 40) / clienteDims.width, 50 / clienteDims.height)
    page.drawImage(firmaClienteImage, {
      x: firmaClienteX + (halfWidth - clienteDims.width * clienteScale) / 2,
      y: y - 70,
      width: clienteDims.width * clienteScale,
      height: clienteDims.height * clienteScale,
    })
  } catch (e) {
    console.error("Error embedding client signature:", e)
  }

  drawRule(page, firmaClienteX + 20, firmaClienteX + halfWidth - 20, y - 55, { color: MONO.ink })
  page.drawText(clienteNombre.substring(0, 25), { x: firmaClienteX + 30, y: y - 70, size: TYPE.fine, font: helvetica, color: MONO.ink })

  // Firma Encargado
  page.drawRectangle({ x: firmaEncargadoX, y: y - 85, width: halfWidth, height: 100, borderColor: MONO.rule, borderWidth: RULE_WIDTH })
  drawSectionLabel(page, helveticaBold, "Encargado (quien entrega)", firmaEncargadoX + 12, y + 5)

  try {
    const firmaEncargadoBytes = Uint8Array.from(atob(data.firmaEncargadoEntrega), c => c.charCodeAt(0))
    const firmaEncargadoImage = await pdfDoc.embedPng(firmaEncargadoBytes)
    const encargadoDims = firmaEncargadoImage.scale(1)
    const encargadoScale = Math.min((halfWidth - 40) / encargadoDims.width, 50 / encargadoDims.height)
    page.drawImage(firmaEncargadoImage, {
      x: firmaEncargadoX + (halfWidth - encargadoDims.width * encargadoScale) / 2,
      y: y - 70,
      width: encargadoDims.width * encargadoScale,
      height: encargadoDims.height * encargadoScale,
    })
  } catch (e) {
    console.error("Error embedding staff signature:", e)
  }

  drawRule(page, firmaEncargadoX + 20, firmaEncargadoX + halfWidth - 20, y - 55, { color: MONO.ink })
  page.drawText(entregadoPor.substring(0, 25), { x: firmaEncargadoX + 30, y: y - 70, size: TYPE.fine, font: helvetica, color: MONO.ink })

  y -= 100

  // === FOOTER (términos, mismo tratamiento fine-print que generateOrdenPDF) ===
  const terminosTitle = esRetiro ? "TÉRMINOS DE RETIRO" : "TÉRMINOS DE ENTREGA"
  page.drawText(terminosTitle, { x: margin, y: y - 4, size: TYPE.sectionLabel, font: helveticaBold, color: MONO.faint })
  const terminos = esRetiro
    ? [
        "• El cliente retira el equipo sin reparar, en el estado en que se encuentra.",
        "• Al firmar, el cliente exime al taller de toda responsabilidad sobre el equipo y su funcionamiento.",
        "• Conserve este comprobante como constancia de retiro del equipo.",
      ]
    : [
        "• Al firmar este documento, el cliente confirma haber recibido el equipo en condiciones satisfactorias.",
        data.garantia || data.terminosGarantia
          ? "• La garantía del servicio rige según lo indicado en este comprobante."
          : "• La garantía del servicio aplica según lo acordado. Consultá las condiciones específicas.",
        "• Conserve este comprobante como prueba de entrega del equipo.",
      ]
  let termY = y - 16
  terminos.forEach(t => {
    page.drawText(t, { x: margin, y: termY, size: TYPE.fine, font: helvetica, color: MONO.faint })
    termY -= 10
  })

  const footerY = termY - 10
  drawRule(page, margin, width - margin, footerY + 10)
  page.drawText(`Orden ${ordenDisplay}`, { x: margin, y: footerY - 5, size: TYPE.fine, font: helveticaBold, color: MONO.ink })

  const fechaImpresion2 = formatDateTimeValue(new Date(), data.zonaHoraria || DEFAULT_TIMEZONE)
  page.drawText(`Impreso: ${fechaImpresion2}`, { x: width - margin - 110, y: footerY - 5, size: 7, font: helvetica, color: MONO.faint })

  const pdfBytes = await pdfDoc.save()
  return Buffer.from(pdfBytes)
}

// ========================================
// FACTURA (INVOICE) PDF
// ========================================

interface FacturaPago {
  monto: number
  metodoPago: string
  fecha: Date | string
  referencia?: string | null
  cuotas?: number | null
  recargoPorcentaje?: number | null
  // Accepted for parity with the caller's row shape but deliberately never
  // drawn — see the HISTORIAL DE PAGOS loop in generateFacturaPDFLegacy
  // below, which explains why (same call components/facturacion/pagos-historial.tsx
  // makes: ambiguous between the venta and cobro paths).
  montoOriginal?: number | null
}

interface FacturaPDFData {
  numeroFactura: string
  fecha: Date | string
  // Accounting-grade remito: when present, drawn as a second "Operación:"
  // line below "Emisión:" — the date the goods/service actually moved,
  // which can differ from the document's emission date.
  fechaOperacion?: Date | string
  estadoPago: string
  cliente: {
    nombre: string
    telefono?: string | null
    email?: string | null
    direccion?: string | null
    dni?: string | null
  }
  orden?: {
    numeroOrden: number
    codigoOrden?: string | null
    dispositivo: string
  }
  venta?: {
    numeroVenta: number
  }
  // venta-sourced only — orden-sourced facturas have no discount concept.
  descuento?: number
  redondeo?: number
  items?: Array<{
    descripcion: string
    cantidad: number
    precioUnitario: number
    subtotal: number
  }>
  subtotal: number
  iva: number
  total: number
  montoAbonado: number
  pagos: FacturaPago[]
  nombreEmpresa?: string
  telefonoEmpresa?: string | null
  direccionEmpresa?: string | null
  // Fiscal emitter identity — drawn in the EMISOR header block below.
  cuitEmpresa?: string | null
  /** País de la org: define la etiqueta del ID fiscal (CUIT, NIF...). Sin valor, Argentina. */
  pais?: string | null
  condicionIvaEmpresa?: string | null
  domicilioFiscalEmpresa?: string | null
  ingresosBrutosEmpresa?: string | null
  inicioActividadesEmpresa?: string | null
  // Payment terms — drawn in the CONDICIONES DE PAGO block below.
  vencimiento?: Date | string | null
  mediosPago?: string | null
  cbuAlias?: string | null
  logoUrl?: string | null
  moneda?: string
  zonaHoraria?: string
}

const estadoPagoLabels: Record<string, string> = {
  PENDIENTE: "PENDIENTE",
  PAGADO_PARCIAL: "PAGO PARCIAL",
  PAGADO: "PAGADO",
  ANULADA: "ANULADA",
}

const metodoPagoFacturaLabels: Record<string, string> = {
  EFECTIVO: "Efectivo",
  TRANSFERENCIA: "Transferencia",
  TARJETA_DEBITO: "Tarjeta débito",
  TARJETA_CREDITO: "Tarjeta crédito",
  MERCADOPAGO: "MercadoPago",
  OTRO: "Otro",
}

// Dispatcher: the remito's rendering engine is react-pdf by default
// (lib/remito-react-pdf.tsx). The pdf-lib implementation below stays as
// generateFacturaPDFLegacy — the escape hatch on a business-critical
// collections document while the new engine is proven in production;
// removal is a later cleanup. Dynamic import so orden/venta/etc. callers
// of the other generators in this file never pull react-pdf into their
// bundle.
export async function generateFacturaPDF(data: FacturaPDFData): Promise<Buffer> {
  if (process.env.REMITO_PDF_ENGINE === "pdflib") {
    return generateFacturaPDFLegacy(data)
  }
  const { generateFacturaPDFReact } = await import("./remito-react-pdf")
  return generateFacturaPDFReact(data)
}

export async function generateFacturaPDFLegacy(data: FacturaPDFData): Promise<Buffer> {
  const safe = (val: unknown): string => {
    if (val === null || val === undefined) return ""
    if (typeof val === "string") return val.replace(/[\r\n]+/g, " ").trim()
    if (typeof val === "number") return String(val)
    return ""
  }

  const formatDatePDF = (date: Date | string | null | undefined): string => {
    return formatDateValue(date, data.zonaHoraria || DEFAULT_TIMEZONE)
  }

  const formatCurrencyPDF = (amount: number | null | undefined): string => {
    return formatCurrencyValue(amount, (data.moneda as CurrencyCode) || DEFAULT_CURRENCY)
  }

  const empresaNombre = safe(data.nombreEmpresa) || "Servicio Técnico"
  const telefonoEmpresa = safe(data.telefonoEmpresa)
  const direccionEmpresa = safe(data.direccionEmpresa)
  // Fiscal emitter identity — accounting-grade remito header extras, each
  // line drawn only when present (see EMISOR block below).
  const cuitEmpresa = safe(data.cuitEmpresa)
  const condicionIvaEmpresa = safe(data.condicionIvaEmpresa)
  const domicilioFiscalEmpresa = safe(data.domicilioFiscalEmpresa)
  const ingresosBrutosEmpresa = safe(data.ingresosBrutosEmpresa)
  const inicioActividadesEmpresa = safe(data.inicioActividadesEmpresa)
  const numeroFactura = safe(data.numeroFactura)
  const fecha = formatDatePDF(data.fecha)
  const clienteNombre = safe(data.cliente?.nombre) || "Consumidor Final"
  const clienteTelefono = safe(data.cliente?.telefono)
  const clienteEmail = safe(data.cliente?.email)
  const clienteDireccion = safe(data.cliente?.direccion)
  const clienteDni = safe(data.cliente?.dni)
  const ordenDisplay = data.orden
    ? data.orden.codigoOrden || `#${String(data.orden.numeroOrden).padStart(4, "0")}`
    : ""
  const dispositivo = data.orden ? safe(data.orden.dispositivo) : ""
  const pendiente = data.total - (data.montoAbonado || 0)
  // Payment terms — accounting-grade remito CONDICIONES DE PAGO section
  // (see below); the whole section is drawn only when at least one of
  // these three is present.
  const vencimientoText = data.vencimiento ? formatDatePDF(data.vencimiento) : ""
  const mediosPago = safe(data.mediosPago)
  const cbuAlias = safe(data.cbuAlias)

  // Crear documento PDF
  const pdfDoc = await PDFLib.create()
  let page = pdfDoc.addPage([595, 842]) // A4 — reassigned by startContinuationPage() below
  const pages: (typeof page)[] = [page] // every page, so the footer can be drawn on each one
  const { width, height } = page.getSize()

  const { regular: helvetica, bold: helveticaBold } = await embedCustomFonts(pdfDoc)

  const margin = 40
  const contentWidth = width - (margin * 2)

  // Classic-form frame geometry. The outer rectangle itself is drawn at the
  // end of the CONDICIONES DE PAGO band (see Task 5 of the remito-formato-
  // clasico change) — recorded here so the header, the CLIENTE/CONDICIONES
  // bands, and the framed items table (Task 6) all share one coordinate
  // system instead of re-deriving it.
  const frameTop = height - margin
  const frameLeft = margin
  const frameRight = width - margin
  const innerPad = 10
  const drawVLine = (pg: typeof page, x: number, y1: number, y2: number) => {
    pg.drawLine({ start: { x, y: y1 }, end: { x, y: y2 }, thickness: RULE_WIDTH, color: MONO.ink })
  }

  // === LOGO ===
  let logoWidth = 0
  const logoImage = await embedLogo(pdfDoc, data.logoUrl)
  if (logoImage) {
    const logoDims = logoImage.scale(1)
    const maxLogoHeight = 50
    const maxLogoWidth = 80
    const scale = Math.min(maxLogoHeight / logoDims.height, maxLogoWidth / logoDims.width)
    const scaledWidth = logoDims.width * scale
    const scaledHeight = logoDims.height * scale

    // Inset de 10pt desde el borde del marco (igual que el texto, innerPad):
    // antes el logo arrancaba justo sobre la línea del marco.
    page.drawImage(logoImage, {
      x: margin + 10,
      y: height - margin - 10 - scaledHeight,
      width: scaledWidth,
      height: scaledHeight,
    })

    logoWidth = scaledWidth + 15
  }

  // === LETTER BOX geometry (classic Argentine comprobante "letra" box) ===
  // Declared before the left zone so its x position can bound how wide
  // left-zone text is allowed to run (see clampLeftZoneText below) — the
  // box itself is drawn further down, after the left zone.
  const letterBoxWidth = 34
  const letterBoxHeight = 30
  const letterBoxX = (width - letterBoxWidth) / 2

  // Legend under the letter box ("Documento no válido...") — measured here
  // too (it's still drawn later, after the box) because it's centered on
  // the FULL page width and so, at TYPE.fine, its left edge (~x224) sits
  // further left than the letter box's own (x280.5). A left-zone line
  // whose glyph band vertically overlaps the legend's row must clamp to
  // whichever edge is tighter — see clampLeftZoneText below.
  const letterLegend = "Documento no válido como comprobante fiscal"
  const letterLegendWidth = helvetica.widthOfTextAtSize(letterLegend, TYPE.fine)
  const legendLeftX = (width - letterLegendWidth) / 2
  const legendY = frameTop - 25
  const legendSize = TYPE.fine
  // Rough glyph-band overlap test: approximate ascent/descent as 0.75/0.25
  // of font size (a safe upper bound for this typeface) and check whether
  // the two bands overlap vertically.
  const glyphBandsIntersect = (y1: number, size1: number, y2: number, size2: number): boolean => {
    const top1 = y1 + size1 * 0.75
    const bottom1 = y1 - size1 * 0.25
    const top2 = y2 + size2 * 0.75
    const bottom2 = y2 - size2 * 0.25
    return top1 >= bottom2 && top2 >= bottom1
  }

  // === HEADER: Empresa (left zone) ===
  // Classic form layout: content inset from the frame edge by innerPad,
  // pushed right further by logoWidth when a logo was drawn above. Company
  // name uses TYPE.body (not a bespoke 16pt) to match the compact,
  // accounting-form scale of the rest of this block. CUIT and condición
  // IVA moved OUT of this zone — see the right zone below, next to the
  // document number, where the rest of the fiscal identity now lives.
  // Every left-zone line is measured and clamped (ellipsized) so it can
  // never run into the centered letter box: the budget is derived from
  // the box's fixed x position minus a small gap, so it shrinks with
  // logoWidth automatically (~200-220pt when no logo is present). Lines
  // whose glyph band also overlaps the legend's row (see above) clamp to
  // the legend's left edge instead, when that's the tighter of the two.
  const leftX = frameLeft + innerPad + logoWidth
  const leftZoneMaxWidth = letterBoxX - 10 - leftX
  const clampLeftZoneText = (text: string, font: typeof helvetica, size: number, y: number): string => {
    const maxWidth = glyphBandsIntersect(y, size, legendY, legendSize)
      ? Math.min(letterBoxX, legendLeftX) - 10 - leftX
      : leftZoneMaxWidth
    if (font.widthOfTextAtSize(text, size) <= maxWidth) return text
    let t = text
    while (t.length > 0 && font.widthOfTextAtSize(t + "…", size) > maxWidth) t = t.slice(0, -1)
    return t + "…"
  }
  let leftY = frameTop - 16
  page.drawText(clampLeftZoneText(empresaNombre, helveticaBold, TYPE.body, leftY), { x: leftX, y: leftY, size: TYPE.body, font: helveticaBold, color: MONO.ink })
  let leftLines = 1
  if (telefonoEmpresa) {
    leftY -= 12
    page.drawText(clampLeftZoneText(`Tel: ${telefonoEmpresa}`, helvetica, TYPE.small, leftY), { x: leftX, y: leftY, size: TYPE.small, font: helvetica, color: MONO.label })
    leftLines++
  }
  if (direccionEmpresa) {
    leftY -= 12
    page.drawText(clampLeftZoneText(direccionEmpresa, helvetica, TYPE.small, leftY), { x: leftX, y: leftY, size: TYPE.small, font: helvetica, color: MONO.label })
    leftLines++
  }
  // Skip the domicilio fiscal line when it's the same address as
  // dirección (both already trimmed by safe()) — common for small shops
  // that only have one address — instead of printing the identical line
  // twice in the header.
  if (domicilioFiscalEmpresa && domicilioFiscalEmpresa !== direccionEmpresa) {
    leftY -= 12
    page.drawText(clampLeftZoneText(domicilioFiscalEmpresa, helvetica, TYPE.small, leftY), { x: leftX, y: leftY, size: TYPE.small, font: helvetica, color: MONO.label })
    leftLines++
  }

  // === LETTER BOX (classic Argentine comprobante "letra" box) ===
  // This remito is never a fiscal document: it always shows the fixed
  // letter X with its own legend below, never a real AFIP letter (A/B/C/R)
  // or a "Cód. 91" comprobante-type code.
  page.drawRectangle({
    x: letterBoxX,
    y: frameTop - 15,
    width: letterBoxWidth,
    height: letterBoxHeight,
    borderColor: MONO.ink,
    borderWidth: RULE_WIDTH,
  })
  const letterSize = 20
  const letterText = "X"
  const letterWidth = helveticaBold.widthOfTextAtSize(letterText, letterSize)
  page.drawText(letterText, {
    x: letterBoxX + (letterBoxWidth - letterWidth) / 2,
    y: frameTop - 15 + (letterBoxHeight - letterSize) / 2,
    size: letterSize,
    font: helveticaBold,
    color: MONO.ink,
  })
  page.drawText(letterLegend, {
    x: legendLeftX,
    y: legendY,
    size: legendSize,
    font: helvetica,
    color: MONO.label,
  })

  // === HEADER: REMITO (right zone) ===
  // Right-aligned to frameRight - innerPad, mirroring the left zone's
  // inset. CUIT / Ingresos brutos / Inicio actividades / condición IVA now
  // live here instead of under the company name — each is one small line,
  // drawn ONLY when present. Condición IVA renders uppercased as its own
  // line with no invented prefix: the stored value is uppercased verbatim
  // (e.g. "Monotributo" -> "MONOTRIBUTO"; "IVA Responsable Inscripto" ->
  // "IVA RESPONSABLE INSCRIPTO" — this code never adds an "IVA" prefix).
  const rightX = frameRight - innerPad
  const drawHeaderRight = (text: string, yPos: number, size: number, font: typeof helvetica, color: RGB) => {
    const w = font.widthOfTextAtSize(text, size)
    page.drawText(text, { x: rightX - w, y: yPos, size, font, color })
  }
  drawHeaderRight("REMITO", frameTop - 12, TYPE.docTitle, helveticaBold, MONO.ink)
  drawHeaderRight(numeroFactura, frameTop - 34, TYPE.docNumber, helveticaBold, MONO.ink)
  drawHeaderRight(`Emisión: ${fecha}`, frameTop - 50, TYPE.small, helvetica, MONO.label)

  let rightLines = 3 // REMITO + numeroFactura + Emisión, always drawn above
  let rightY = frameTop - 50
  // Accounting-grade remito: the date the goods/service actually moved can
  // differ from the emission date above — shown only when supplied.
  if (data.fechaOperacion) {
    rightY = frameTop - 62
    drawHeaderRight(`Operación: ${formatDatePDF(data.fechaOperacion)}`, rightY, TYPE.small, helvetica, MONO.label)
    rightLines++
  }
  if (cuitEmpresa) {
    rightY -= 12
    drawHeaderRight(`${getTaxIdLabel(data.pais)}: ${cuitEmpresa}`, rightY, TYPE.small, helvetica, MONO.label)
    rightLines++
  }
  if (ingresosBrutosEmpresa) {
    rightY -= 12
    drawHeaderRight(`Ingresos brutos: ${ingresosBrutosEmpresa}`, rightY, TYPE.small, helvetica, MONO.label)
    rightLines++
  }
  if (inicioActividadesEmpresa) {
    rightY -= 12
    drawHeaderRight(`Inicio actividades: ${inicioActividadesEmpresa}`, rightY, TYPE.small, helvetica, MONO.label)
    rightLines++
  }
  if (condicionIvaEmpresa) {
    rightY -= 12
    drawHeaderRight(condicionIvaEmpresa.toUpperCase(), rightY, TYPE.small, helvetica, MONO.label)
    rightLines++
  }

  // headerBottomY clears both zones regardless of how many optional lines
  // each drew: a symmetric 12pt-per-line step from the left zone's fixed
  // top (frameTop - 16), max()'d so whichever column grew taller wins.
  const headerBottomY = frameTop - 16 - 12 * Math.max(leftLines, rightLines) - 8
  drawRule(page, frameLeft, frameRight, headerBottomY)
  let y = headerBottomY - 14

  // Payment-terms gating, computed here (moved up from the totals-block
  // math further down) because the CONDICIONES band itself now renders
  // right after CLIENTE, inside the outer frame — well before DETALLE/
  // ESTADO DE PAGO. Content and conditions are unchanged: drawn only when
  // at least one of these three fields is present.
  const condicionesRows =
    (vencimientoText ? 1 : 0) +
    (mediosPago ? 1 : 0) +
    (cbuAlias ? 1 : 0)
  const hasCondiciones = condicionesRows > 0

  // === CLIENTE band (left half) + origin reference (right half) ===
  // Classic form layout: one band split into two columns, closed by a
  // single rule at bandBottomY — same leftLines/rightLines/Math.max scheme
  // as the header zone above (see headerBottomY), so the band's height
  // self-adjusts to however many optional client lines are drawn vs. the
  // 1-2 line reference column on the right. CUIT/DNI moved here from the
  // old left column (relabeled CUIT/DNI, was DNI/CUIT); the VENTA/ORDEN
  // section label plus its old two-line reference were condensed into one
  // uppercased-label line (see Task 5 of the remito-formato-clasico
  // change).
  const clientBlockTop = y
  const clientLeftX = frameLeft + innerPad
  const clientRightX = frameLeft + contentWidth / 2 + innerPad
  drawSectionLabel(page, helveticaBold, "CLIENTE", clientLeftX, clientBlockTop - 5)
  page.drawText(clienteNombre, { x: clientLeftX, y: clientBlockTop - 20, size: TYPE.body, font: helveticaBold, color: MONO.ink })
  let leftClientY = clientBlockTop - 20
  let leftClientLines = 1
  if (clienteDireccion) {
    leftClientY -= 12
    page.drawText(clienteDireccion.substring(0, 40), { x: clientLeftX, y: leftClientY, size: TYPE.small, font: helvetica, color: MONO.label })
    leftClientLines++
  }
  if (clienteTelefono) {
    leftClientY -= 12
    page.drawText(`Tel: ${clienteTelefono}`, { x: clientLeftX, y: leftClientY, size: TYPE.small, font: helvetica, color: MONO.label })
    leftClientLines++
  }
  if (clienteEmail) {
    leftClientY -= 12
    page.drawText(clienteEmail, { x: clientLeftX, y: leftClientY, size: TYPE.small, font: helvetica, color: MONO.label })
    leftClientLines++
  }

  // Right half: CUIT/DNI (when present), then the origin reference — one
  // line each, starting level with the client name row.
  let rightClientY = clientBlockTop - 20
  let rightClientLines = 0
  if (clienteDni) {
    page.drawText(`${getCombinedIdLabel(data.pais, "fiscal-primero")}: ${clienteDni}`, { x: clientRightX, y: rightClientY, size: TYPE.small, font: helvetica, color: MONO.label })
    rightClientLines++
    rightClientY -= 12
  }
  if (data.venta) {
    page.drawText(`VENTA: V${String(data.venta.numeroVenta).padStart(4, "0")}`, { x: clientRightX, y: rightClientY, size: TYPE.body, font: helvetica, color: MONO.ink })
  } else {
    page.drawText(`ORDEN: ${ordenDisplay}${dispositivo ? ` — ${dispositivo}` : ""}`, { x: clientRightX, y: rightClientY, size: TYPE.body, font: helvetica, color: MONO.ink })
  }
  rightClientLines++

  // 20 = label-to-name offset, 12 per additional line, 8 = trailing
  // clearance below whichever column drew more lines — same constant-gap
  // scheme headerBottomY uses above.
  const bandBottomY = clientBlockTop - 20 - 12 * (Math.max(leftClientLines, rightClientLines) - 1) - 8
  drawRule(page, frameLeft, frameRight, bandBottomY)

  // === CONDICIONES DE PAGO band ===
  // Moved up from its old position after ESTADO DE PAGO (see Task 5 of the
  // remito-formato-clasico change) to sit right under CLIENTE, inside the
  // same outer frame. Content is byte-identical to before: Vencimiento /
  // Medios de pago / CBU-Alias, each drawn only when present.
  let frameBottom = bandBottomY
  if (hasCondiciones) {
    y = bandBottomY - 14
    drawSectionLabel(page, helveticaBold, "Condiciones de pago", frameLeft + innerPad, y)
    y -= 4
    drawRule(page, frameLeft, frameRight, y)
    y -= 14

    if (vencimientoText) {
      page.drawText(`Vencimiento: ${vencimientoText}`, { x: frameLeft + innerPad, y, size: TYPE.small, font: helvetica, color: MONO.ink })
      y -= 12
    }
    if (mediosPago) {
      page.drawText(`Medios de pago: ${mediosPago}`, { x: frameLeft + innerPad, y, size: TYPE.small, font: helvetica, color: MONO.ink })
      y -= 12
    }
    if (cbuAlias) {
      page.drawText(`CBU/Alias: ${cbuAlias}`, { x: frameLeft + innerPad, y, size: TYPE.small, font: helvetica, color: MONO.ink })
      y -= 12
    }
    y -= 6
    frameBottom = y
  }

  // === Close the outer frame ===
  // Wraps the header + CLIENTE + CONDICIONES bands in a single bordered
  // box, classic-form style. The items/pagos tables get their own framed
  // boxes further down (Task 6), so this rectangle only spans down to
  // frameBottom, not the rest of the page.
  page.drawRectangle({ x: frameLeft, y: frameBottom, width: contentWidth, height: frameTop - frameBottom, borderColor: MONO.ink, borderWidth: RULE_WIDTH })
  y = frameBottom - 11

  // === TABLA DE ITEMS ===
  // Old facturas may have no items_factura rows (pre-dates this table, or the
  // caller didn't fetch them) — skip the table entirely and keep the
  // aggregate-only layout below, exactly as before this section existed.
  // Clearance kept above the fixed-position footer. The footer's highest
  // element is its rule, drawn at footerY = margin + 50 (see the footer loop
  // near the end of this function) — floorY sits 10pt above that, the
  // smallest gap that keeps content from crowding the rule.
  const floorY = margin + 60

  // Right-aligns text to xRight by measuring its width first — needed below
  // for the classic form's money columns (items PRECIO/SUBTOTAL, pagos
  // MONTO/SALDO), which must never collide regardless of how many digits
  // the amount has.
  const drawTextRight = (pg: typeof page, text: string, xRight: number, yPos: number, size: number, font: typeof helvetica, color: ReturnType<typeof rgb>) => {
    pg.drawText(text, { x: xRight - font.widthOfTextAtSize(text, size), y: yPos, size, font, color })
  }
  // Every call below passes a column-boundary x (an interior rule from
  // itemColXs/pagosColXs, or the outer frame border) as xRight — inset by
  // this much so the text's last glyph doesn't land flush against the
  // vertical rule drawn at that same x. The rule geometry itself
  // (itemColXs/pagosColXs, closeTableFrame) is untouched — only these text
  // anchors move.
  const COL_TEXT_INSET = 4

  // Column header row, factored out because it gets re-drawn at the top of
  // every continuation page. Classic form column order: CANT | DESCRIPCIÓN
  // | PRECIO | SUBTOTAL — CANT leads so a scanning eye hits the quantity
  // before the line description, matching printed remito booklets. PRECIO/
  // SUBTOTAL are right-aligned (via drawTextRight) to their own column's
  // right boundary minus COL_TEXT_INSET — itemColXs below — same
  // inset-from-the-rule convention the HISTORIAL DE PAGOS money columns
  // already use.
  const drawItemsTableHeader = (pg: typeof page, yPos: number) => {
    pg.drawText("CANT.", { x: margin + 10, y: yPos, size: TYPE.small, font: helveticaBold, color: MONO.label })
    pg.drawText("DESCRIPCIÓN", { x: margin + 55, y: yPos, size: TYPE.small, font: helveticaBold, color: MONO.label })
    drawTextRight(pg, "PRECIO", margin + 410 - COL_TEXT_INSET, yPos, TYPE.small, helveticaBold, MONO.label)
    drawTextRight(pg, "SUBTOTAL", width - margin - COL_TEXT_INSET, yPos, TYPE.small, helveticaBold, MONO.label)
  }
  // Vertical rule x-positions between the 4 item columns (CANT 45pt |
  // DESCRIPCIÓN 260pt | PRECIO 105pt | SUBTOTAL 105pt, summing to
  // contentWidth's 515pt) — the outer left/right edges are drawn by
  // closeTableFrame's rectangle, so only the 3 interior dividers are listed.
  const itemColXs = [margin + 45, margin + 305, margin + 410]

  // HISTORIAL DE PAGOS column layout. FECHA/MÉTODO/REFERENCIA stay
  // left-aligned; MONTO and the new running-balance SALDO column are
  // right-aligned to their own slots so multi-digit amounts never overlap.
  // Widths were sized against the longest realistic content at 9pt: dates
  // (~50pt), "Tarjeta Credito" (~75pt), and currency strings up to
  // "$ 1.234.567,89" (~66pt) — all comfortably inside their slots, with
  // colMontoR to colSaldoR alone leaving 130pt of breathing room.
  const colFechaX = margin + 10 // 50
  const colMetodoX = margin + 90 // 130
  const colRefX = margin + 175 // 215
  const colMontoR = margin + 385 // 425 — right edge of the MONTO column
  const colSaldoR = width - margin // 555 — right edge of the SALDO column, flush with the table's right border
  const drawPagosTableHeader = (pg: typeof page, yPos: number) => {
    pg.drawText("FECHA", { x: colFechaX, y: yPos, size: TYPE.small, font: helveticaBold, color: MONO.label })
    pg.drawText("MÉTODO", { x: colMetodoX, y: yPos, size: TYPE.small, font: helveticaBold, color: MONO.label })
    pg.drawText("REFERENCIA", { x: colRefX, y: yPos, size: TYPE.small, font: helveticaBold, color: MONO.label })
    drawTextRight(pg, "MONTO", colMontoR - COL_TEXT_INSET, yPos, TYPE.small, helveticaBold, MONO.label)
    drawTextRight(pg, "SALDO", colSaldoR - COL_TEXT_INSET, yPos, TYPE.small, helveticaBold, MONO.label)
  }
  // Vertical rule x-positions between the 5 pagos columns, derived from the
  // constants above: FECHA/MÉTODO/REFERENCIA dividers sit 10pt before their
  // column's text start (same inset colFechaX itself uses from the frame's
  // left border); the MONTO/SALDO divider sits flush at colMontoR, matching
  // how colSaldoR already ends flush with the outer frame border (no inset)
  // for a right-aligned column.
  const pagosColXs = [colMetodoX - 10, colRefX - 10, margin + 275, colMontoR]

  // Closes one page-chunk of a framed table: a border-only rectangle from
  // topY down to bottomY, plus a vertical rule at each interior column
  // boundary. Used for both the items and pagos tables — each continuation
  // page gets its own independent frame around the rows it holds.
  const closeTableFrame = (pg: typeof page, topY: number, bottomY: number, colXs: number[]): void => {
    pg.drawRectangle({ x: margin, y: bottomY, width: contentWidth, height: topY - bottomY, borderColor: MONO.ink, borderWidth: RULE_WIDTH })
    for (const cx of colXs) drawVLine(pg, cx, topY, bottomY)
  }

  // Starts a fresh A4 page for a table (or block) that ran out of room on
  // the current one: draws the "REMITO {numero} — continuación" marker,
  // resets the cursor, and — when given a table header drawer — re-draws
  // that table's column header row so the continued rows stay legible.
  // Returns the y of the rule drawn right after the title — the
  // continuation page's analog of "the rule below the section label" on
  // the first page — so callers that reopen a table frame after this
  // returns can reset their tableTop to it without re-deriving the
  // geometry themselves.
  const startContinuationPage = (drawTableHeader?: (pg: typeof page, yPos: number) => void): number => {
    page = pdfDoc.addPage([width, height])
    pages.push(page)
    const contTitle = `REMITO ${numeroFactura} — continuación`
    page.drawText(contTitle, { x: margin, y: height - margin - 12, size: TYPE.docTitle, font: helveticaBold, color: MONO.ink })
    const continuationTableTop = height - margin - 24
    drawRule(page, margin, width - margin, continuationTableTop)
    y = height - margin - 44
    if (drawTableHeader) {
      drawTableHeader(page, y)
      y -= 8
      drawRule(page, margin, width - margin, y)
      y -= 17
    }
    return continuationTableTop
  }

  if (data.items && data.items.length > 0) {
    drawSectionLabel(page, helveticaBold, "DETALLE DE ITEMS", margin, y)
    y -= 4
    drawRule(page, margin, width - margin, y)
    let tableTop = y // frame's top edge — the rule separating the section label from the header row
    y -= 14

    drawItemsTableHeader(page, y)
    y -= 8
    drawRule(page, margin, width - margin, y)
    y -= 17

    // Filas de items — a row that would land below the footer's clearance
    // line now flows onto a fresh continuation page instead of being
    // silently dropped (the old `break` truncated long lists here). Each
    // page's chunk of rows gets its own ruled frame: closed just before the
    // page break, reopened (tableTop reset) right after.
    for (const item of data.items) {
      if (y - 18 < floorY) {
        closeTableFrame(page, tableTop, y - 4, itemColXs)
        tableTop = startContinuationPage(drawItemsTableHeader)
      }

      page.drawText(String(item.cantidad), { x: margin + 10, y, size: TYPE.body, font: helvetica, color: MONO.ink })
      page.drawText(safe(item.descripcion).substring(0, 40), { x: margin + 55, y, size: TYPE.body, font: helvetica, color: MONO.ink })
      drawTextRight(page, formatCurrencyPDF(item.precioUnitario), margin + 410 - COL_TEXT_INSET, y, TYPE.body, helvetica, MONO.ink)
      drawTextRight(page, formatCurrencyPDF(item.subtotal), width - margin - COL_TEXT_INSET, y, TYPE.body, helvetica, MONO.ink)
      y -= 18
      drawRule(page, margin, width - margin, y + 10)
    }

    closeTableFrame(page, tableTop, y - 4, itemColXs)
    y -= 12
  }

  // === DETALLE DE MONTOS ===
  // Kept together with ESTADO DE PAGO below: if the combined block doesn't
  // fit above the footer's clearance line, it moves to a continuation page
  // as a unit rather than splitting across the page boundary. CONDICIONES
  // DE PAGO no longer lives in this tail block (it moved up into its own
  // band right after CLIENTE, inside the outer frame — see Task 5 of the
  // remito-formato-clasico change), so it no longer contributes to this
  // math.
  const detalleOptionalRows =
    (data.iva > 0 ? 1 : 0) +
    (data.descuento && data.descuento > 0 ? 1 : 0) +
    (data.redondeo && data.redondeo !== 0 ? 1 : 0)
  // 162 = DETALLE label+rule (24) + Subtotal row+rule (18) + pre-total rule
  // (10) + TOTAL row (18) + Pagado a cuenta row (18) + clearance before the
  // SALDO bar (5) + SALDO bar-to-ESTADO gap (26) + ESTADO DE PAGO label+rule
  // (21 = 4 rule + 17 internal) + badge/montos row-to-HISTORIAL gap (22),
  // plus 18 for each optional Subtotal-block row (IVA / Descuento /
  // Redondeo). The 5pt clearance step (see below, right before the SALDO
  // bar is drawn) is required — without it the bar's rect (28pt tall,
  // -8/+20 around its own row) reaches up into the Pagado a cuenta row
  // above and clips it. Money-block row steps (18pt) and this 5pt
  // clearance are pinned by a baseline-gap test and are NOT part of the
  // compaction below (see the vertical-layout compaction change).
  const totalsBlockH = 162 + 18 * detalleOptionalRows // DETALLE + TOTAL + PAGADO A CUENTA + SALDO + ESTADO DE PAGO
  if (y - totalsBlockH < floorY) {
    startContinuationPage()
  }

  drawSectionLabel(page, helveticaBold, "DETALLE", margin, y)
  y -= 4
  drawRule(page, margin, width - margin, y) // hairline above the label:value block
  y -= 20

  // Subtotal
  page.drawText("Subtotal", { x: margin + 10, y, size: TYPE.body, font: helvetica, color: MONO.label })
  page.drawText(formatCurrencyPDF(data.subtotal), { x: width - margin - 100, y, size: TYPE.body, font: helvetica, color: MONO.ink })
  y -= 18
  drawRule(page, margin, width - margin, y + 10)

  // IVA
  if (data.iva > 0) {
    page.drawText("IVA", { x: margin + 10, y, size: TYPE.body, font: helvetica, color: MONO.label })
    page.drawText(formatCurrencyPDF(data.iva), { x: width - margin - 100, y, size: TYPE.body, font: helvetica, color: MONO.ink })
    y -= 18
    drawRule(page, margin, width - margin, y + 10)
  }

  // Descuento (venta-sourced only; PDF-display only, never recomputed —
  // data.total already has it baked in). No longer red — grayscale only,
  // the "-amount" prefix carries the meaning instead of color.
  if (data.descuento && data.descuento > 0) {
    page.drawText("Descuento", { x: margin + 10, y, size: TYPE.body, font: helvetica, color: MONO.label })
    page.drawText(`-${formatCurrencyPDF(data.descuento)}`, { x: width - margin - 100, y, size: TYPE.body, font: helvetica, color: MONO.ink })
    y -= 18
    drawRule(page, margin, width - margin, y + 10)
  }

  // Redondeo (venta-sourced only; can be positive or negative).
  if (data.redondeo && data.redondeo !== 0) {
    page.drawText("Redondeo", { x: margin + 10, y, size: TYPE.body, font: helvetica, color: MONO.label })
    page.drawText(`${data.redondeo >= 0 ? "+" : ""}${formatCurrencyPDF(data.redondeo)}`, { x: width - margin - 100, y, size: TYPE.body, font: helvetica, color: MONO.ink })
    y -= 18
    drawRule(page, margin, width - margin, y + 10)
  }

  // Linea antes del total
  y -= 5
  drawRule(page, margin, width - margin, y + 5)
  y -= 5

  // Total — plain bold row, no fill. The money block's visual weight now
  // goes to SALDO PENDIENTE below: TOTAL is what was billed, not what's
  // still owed.
  page.drawText("TOTAL", { x: margin + 10, y, size: TYPE.total, font: helveticaBold, color: MONO.ink })
  page.drawText(formatCurrencyPDF(data.total), { x: width - margin - 100, y, size: TYPE.total, font: helveticaBold, color: MONO.ink })
  y -= 18
  drawRule(page, margin, width - margin, y + 10)

  // Pagado a cuenta — always rendered, even when nothing has been paid yet.
  page.drawText("Pagado a cuenta", { x: margin + 10, y, size: TYPE.body, font: helvetica, color: MONO.label })
  page.drawText(formatCurrencyPDF(data.montoAbonado), { x: width - margin - 100, y, size: TYPE.body, font: helvetica, color: MONO.ink })
  y -= 18

  // Clearance before the SALDO bar below: its rect spans (y - 8) to
  // (y + 20) — i.e. it reaches 20pt above its own row's baseline, not just
  // 8 — so without this buffer its top edge cuts into this row's text
  // (including "Pagado"'s descender). Same 5pt buffer every other
  // MONO.totalBg bar in this file keeps before its own row (see e.g. the
  // "cursor -= 5" right before the presupuesto/cotización layout's TOTAL
  // bar, elsewhere in this file).
  y -= 5

  // Saldo pendiente — the MONO.totalBg fill (the only allowed area fill)
  // moves here from TOTAL: this is the accounting-grade remito's
  // protagonist figure, what the client still owes.
  const saldo = Math.max(0, pendiente)
  const saldoLabel = saldo === 0 ? "SALDO" : "SALDO PENDIENTE"
  page.drawRectangle({ x: margin, y: y - 8, width: contentWidth, height: 28, color: MONO.totalBg })
  page.drawText(saldoLabel, { x: margin + 10, y, size: TYPE.total, font: helveticaBold, color: MONO.ink })
  page.drawText(formatCurrencyPDF(saldo), { x: width - margin - 100, y, size: TYPE.total, font: helveticaBold, color: MONO.ink })
  y -= 26

  // === ESTADO DE PAGO ===
  const estadoLabel = estadoPagoLabels[data.estadoPago] || data.estadoPago

  drawSectionLabel(page, helveticaBold, "ESTADO DE PAGO", margin, y)
  y -= 4
  drawRule(page, margin, width - margin, y)
  y -= 17

  // Badge del estado (contorno, sin relleno — mismo texto que antes)
  const estadoBadge = drawOutlinedBadge(page, helveticaBold, estadoLabel, margin, y + 14)

  // Montos abonado y pendiente al lado
  const montoX = margin + estadoBadge.width + 20
  page.drawText(`Abonado: ${formatCurrencyPDF(data.montoAbonado)}`, { x: montoX, y: y + 3, size: TYPE.body, font: helvetica, color: MONO.ink })
  if (pendiente > 0 && data.estadoPago !== "ANULADA") {
    page.drawText(`Pendiente: ${formatCurrencyPDF(pendiente)}`, { x: montoX + 150, y: y + 3, size: TYPE.body, font: helveticaBold, color: MONO.ink })
  }

  y -= 22

  // === HISTORIAL DE PAGOS ===
  if (data.pagos && data.pagos.length > 0) {
    // Keep the section label + column header together: a dangling header
    // with zero rows below it is worse than starting the whole section on
    // a fresh page. The reserved height for that first row must match
    // whatever the row loop below will actually give it — 28pt instead of
    // 18pt when the first pago itself carries a cuotas/recargo note —
    // otherwise the section can pass this check and still open with an
    // empty framed chunk (the first row immediately overflowing to a
    // continuation page).
    const firstPago = data.pagos[0]
    const firstPagoHasNote = Boolean(
      (firstPago.cuotas && firstPago.cuotas > 1) ||
      (firstPago.recargoPorcentaje && firstPago.recargoPorcentaje > 0)
    )
    const pagosHeaderH = 4 + 14 + 8 + 17 + (firstPagoHasNote ? 28 : 18)
    if (y - pagosHeaderH < floorY) {
      startContinuationPage()
    }

    drawSectionLabel(page, helveticaBold, "HISTORIAL DE PAGOS", margin, y)
    y -= 4
    drawRule(page, margin, width - margin, y)
    let pagosTableTop = y // frame's top edge — same convention as the items table's tableTop
    y -= 14

    // Header (mismo tratamiento que DETALLE DE ITEMS: sin fill, mayusculas)
    drawPagosTableHeader(page, y)
    y -= 8
    drawRule(page, margin, width - margin, y)
    y -= 17

    // Same continuation treatment as the items table above — long payment
    // histories now flow onto extra pages instead of the old `break`
    // truncation, each page's chunk framed independently.
    // Running balance for the SALDO column: starts at the document total
    // and subtracts each pago's monto in the same order the rows are
    // drawn (data.pagos' own order — this is a display running total, not
    // a chronological reconciliation).
    let saldoCorrido = data.total
    for (const pago of data.pagos) {
      // Cuotas / recargo note — same gating as components/facturacion/
      // pagos-historial.tsx's UI list (cuotas > 1, recargoPorcentaje > 0),
      // drawn as a second, smaller line under the row instead of appended
      // inline: the MÉTODO column has no width budget left for it (~75pt,
      // already sized just for a label like "Tarjeta Credito"). montoOriginal
      // is deliberately NOT rendered here either — the UI component makes the
      // same call for the same reason: it's ambiguous between the venta and
      // cobro paths, so a "total con recargo" figure (if ever wanted) should
      // be derived from monto + recargoPorcentaje instead of trusting it.
      const pagoNoteParts: string[] = []
      if (pago.cuotas && pago.cuotas > 1) pagoNoteParts.push(`${pago.cuotas} cuotas`)
      if (pago.recargoPorcentaje && pago.recargoPorcentaje > 0) pagoNoteParts.push(`${pago.recargoPorcentaje}% recargo`)
      const pagoNote = pagoNoteParts.join(" · ")
      const rowH = pagoNote ? 28 : 18

      if (y - rowH < floorY) {
        closeTableFrame(page, pagosTableTop, y - 4, pagosColXs)
        pagosTableTop = startContinuationPage(drawPagosTableHeader)
      }

      const pagoFecha = formatDatePDF(pago.fecha)
      const pagoMetodo = metodoPagoFacturaLabels[pago.metodoPago] || pago.metodoPago
      const pagoRef = safe(pago.referencia)
      saldoCorrido -= pago.monto

      page.drawText(pagoFecha, { x: colFechaX, y, size: TYPE.body, font: helvetica, color: MONO.ink })
      page.drawText(pagoMetodo, { x: colMetodoX, y, size: TYPE.body, font: helvetica, color: MONO.ink })
      if (pagoRef) {
        page.drawText(pagoRef.substring(0, 16), { x: colRefX, y, size: TYPE.body, font: helvetica, color: MONO.label })
      }
      drawTextRight(page, formatCurrencyPDF(pago.monto), colMontoR - COL_TEXT_INSET, y, TYPE.body, helveticaBold, MONO.ink)
      drawTextRight(page, formatCurrencyPDF(saldoCorrido), colSaldoR - COL_TEXT_INSET, y, TYPE.body, helveticaBold, MONO.ink)
      if (pagoNote) {
        // Starts at colFechaX (same as the FECHA cell above it), so at
        // TYPE.fine this note can run under the FECHA/MÉTODO divider at
        // x=colMetodoX-10 (120) for a long cuotas+recargo combination.
        // Accepted: reviewed visually, cosmetic-only, and every viable fix
        // (a narrower note column, moving the note under REFERENCIA
        // instead) was a bigger layout change than this finding warrants.
        page.drawText(pagoNote, { x: colFechaX, y: y - 11, size: TYPE.fine, font: helvetica, color: MONO.label })
      }
      y -= rowH
      drawRule(page, margin, width - margin, y + 10)
    }

    closeTableFrame(page, pagosTableTop, y - 4, pagosColXs)
    y -= 12
  }

  // === RECIBÍ CONFORME (orden-sourced only) ===
  // Physical signature block confirming the client received the repaired
  // device/service — a venta-sourced remito is a POS sale receipt with no
  // handoff signature workflow, so this is drawn only when data.orden is
  // present. Follows the same "kept together" discipline as CONDICIONES DE
  // PAGO above: its full height is checked against the remaining page
  // space right before drawing, so it never gets split across a page
  // break.
  if (data.orden) {
    // 20 = section label+rule (4 + 16), same cost as the other sections'
    // compacted header above; 30 = blank space left above each underline
    // for the physical signature; 10 = gap between the underline and its
    // caption; 8 = trailing clearance before the footer.
    const recibiConformeBlockH = 20 + 30 + 10 + 8
    if (y - recibiConformeBlockH < floorY) {
      startContinuationPage()
    }

    drawSectionLabel(page, helveticaBold, "Recibí conforme", margin, y)
    y -= 4
    drawRule(page, margin, width - margin, y)
    y -= 16

    // Two signature columns side by side within contentWidth, symmetric
    // 10pt padding on both outer edges (matches the 10pt inset used by
    // CLIENTE/EQUIPO above) with a 20pt gap between them.
    const sigLineY = y - 30
    const sigColW = (contentWidth - 40) / 2
    const sigCol1X = margin + 10
    const sigCol2X = sigCol1X + sigColW + 20

    drawRule(page, sigCol1X, sigCol1X + sigColW, sigLineY, { color: MONO.ink })
    page.drawText("Firma", { x: sigCol1X, y: sigLineY - 10, size: TYPE.fine, font: helvetica, color: MONO.label })

    drawRule(page, sigCol2X, sigCol2X + sigColW, sigLineY, { color: MONO.ink })
    page.drawText("Aclaración", { x: sigCol2X, y: sigLineY - 10, size: TYPE.fine, font: helvetica, color: MONO.label })

    y = sigLineY - 10 - 8
  }

  // === FOOTER (drawn on every page, so a multi-page remito never leaves a
  // continuation page blank at the bottom) ===
  const footerY = margin + 50
  const fechaImpresion = formatDateTimeValue(new Date(), data.zonaHoraria || DEFAULT_TIMEZONE)
  const totalPages = pages.length

  for (let i = 0; i < pages.length; i++) {
    const pg = pages[i]
    drawRule(pg, margin, width - margin, footerY)
    pg.drawText("Remito interno — no válido como comprobante fiscal.", { x: margin, y: footerY - 15, size: TYPE.fine, font: helvetica, color: MONO.faint })
    pg.drawText(`Impreso: ${fechaImpresion}`, { x: width - margin - 110, y: footerY - 27, size: 7, font: helvetica, color: MONO.faint })
    if (totalPages > 1) {
      const pgText = `Página ${String(i + 1)} de ${String(totalPages)}`
      const pgW = helvetica.widthOfTextAtSize(pgText, TYPE.small)
      pg.drawText(pgText, { x: width - margin - pgW, y: footerY - 15, size: TYPE.small, font: helvetica, color: MONO.faint })
    }
  }

  const pdfBytes = await pdfDoc.save()
  return Buffer.from(pdfBytes)
}

export type { CotizacionPDFData, CotizacionItem, OrdenPDFData, VentaPDFData, VentaItem, GarantiaVentaPDFData, ComprobanteEntregaPDFData, FacturaPDFData, FacturaPago }
