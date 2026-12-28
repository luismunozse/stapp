/**
 * Orden de ingreso en dos hojas A4 (papel "A4X2"): una para el cliente y otra para el taller.
 *
 * La A4 de una hoja reparte la página entre la parte del cliente y el talón, y a los términos
 * les queda letra 6 y seis renglones. Acá cada copia tiene su hoja: los términos salen en
 * `TERMINOS_MAX` y nunca se cortan. Si no entran, la letra baja hasta `TERMINOS_MIN`; si tampoco
 * así, vuelven a la letra grande y siguen en otra hoja, con la firma después del último.
 *
 * Todo se dibuja con una `Pluma`: un cursor que baja por la página y abre otra cuando no hay
 * lugar. La misma función de dibujo corre primero sobre una página que no dibuja nada, para
 * contar cuántas hojas lleva cada tamaño de letra, así lo medido y lo dibujado no difieren.
 *
 * El código de acceso del equipo sale SOLO en la hoja del taller: la otra se la lleva el cliente.
 * Con una impresora a doble faz quedaría en el dorso, por eso el PDF pide una sola cara.
 *
 * Se llega solo por generateOrdenPDF({ paperSize: "A4X2" }) en órdenes sin entregar.
 */
import { Duplex, PDFDocument as PDFLib, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib"
import QRCode from "qrcode"
import { embedExpedienteFonts, type OrdenPDFData } from "@/lib/pdf"
import { clampLines, etiquetaIdentificador, safe, wrapText } from "@/lib/pdf-orden-compact"
import { ORDEN_PAGE_POINTS } from "@/lib/orden-papel"
import { MONO, drawPatternLock, drawRule, isPatternLockCode } from "@/lib/pdf-style"
import { fetchLogo, marcoLogo } from "@/lib/pdf-logo"
import { dibujarEstadoFisico, hayEstadoFisico, medirEstadoFisico, type OpcionesEstadoFisico } from "@/lib/pdf-estado-fisico"
import { detallePresupuesto } from "@/lib/ordenes/trabajo-a-realizar"
import { montosIngreso } from "@/lib/ordenes/montos-ingreso"
import { formatCurrencyValue, type CurrencyCode, DEFAULT_CURRENCY } from "@/lib/currency"
import { formatDateValue, DEFAULT_TIMEZONE } from "@/lib/timezone"
import { getPersonalIdLabel, getTaxIdLabel } from "@/lib/countries"
import { parseRecepcionTerminos } from "@/lib/terminos"
import { resolveTerminologia, t } from "@/lib/terminologia"

/** Letra de los términos: la normal y la más chica a la que bajan para no sumar una hoja. */
export const TERMINOS_MAX = 11
export const TERMINOS_MIN = 9
const TERMINOS_PASO = 0.5
/** La letra más chica de las dos hojas (títulos de sección y etiquetas). */
export const TEXTO_MIN = 8.5

const MARGEN = 36
const TITULO = TEXTO_MIN
const CUERPO = 11.5
const CHICO = 10
const INTERLINEA = 1.28
const LOGO = 62
const QR = 74
const PIE = QR + 6
/** Tope de renglones de un nombre (negocio, cliente, equipo): solo lo alcanza un dato absurdo. */
const RENGLONES_NOMBRE = 3
const SIGUEN = "Los términos siguen en la hoja siguiente."

const alto = (size: number) => size * INTERLINEA

type Linea = { text: string; font: PDFFont; size: number; color?: RGB; max?: number }
type Celda = { peso: number; titulo: string; lineas: Linea[]; alto?: number; dibujar?: (page: PDFPage, x: number, w: number, top: number) => void }

/** Página que no dibuja nada: sobre ella corre la medición. */
const EN_BLANCO = {
  drawText() {},
  drawRectangle() {},
  drawImage() {},
  drawLine() {},
  drawCircle() {},
} as unknown as PDFPage

export async function generateOrdenDosHojasPDF(data: OrdenPDFData): Promise<Buffer> {
  const [width, height] = ORDEN_PAGE_POINTS.A4X2
  const left = MARGEN
  const right = width - MARGEN
  const anchoUtil = right - left
  const altoUtil = height - MARGEN * 2

  const term = resolveTerminologia(data.terminologia ?? null)
  const tz = data.zonaHoraria || DEFAULT_TIMEZONE
  const fecha = (d: Date | string | null | undefined) => formatDateValue(d, tz)
  const dinero = (n: number) => formatCurrencyValue(n, (data.moneda as CurrencyCode) || DEFAULT_CURRENCY)

  // ---- datos, leídos igual que en la A4 de una hoja ----
  const empresa = safe(data.nombreEmpresa) || "Servicio Técnico"
  const sucursal = safe(data.sucursal?.nombre)
  const contacto = [
    sucursal,
    safe(data.sucursal?.direccion) || safe(data.direccionEmpresa),
    [safe(data.ciudadEmpresa), safe(data.provinciaEmpresa)].filter(Boolean).join(", "),
    safe(data.sucursal?.telefono) || safe(data.telefonoEmpresa),
  ].filter(Boolean)
  const numero = `#${safe(data.numeroOrden).padStart(4, "0")}`
  const codigoOrden = safe(data.codigoOrden)
  const estado = (safe(data.estado).toUpperCase() || "RECIBIDO").replace(/_/g, " ")
  const ingreso = fecha(data.fechaIngreso)
  const prometida = fecha(data.fechaPrometida)

  const cliente = data.cliente || { nombre: "", telefono: "" }
  const nombre = safe(cliente.nombre) || "Sin nombre"
  const telefono = safe(cliente.telefono) || "Sin teléfono"
  const telefonoOrden = safe(data.telefonoContacto)
  const dni = safe(cliente.dni) ? `${getPersonalIdLabel(data.pais)} ${safe(cliente.dni)}` : ""
  const cuit = safe(cliente.cuit) ? `${getTaxIdLabel(data.pais)} ${safe(cliente.cuit)}` : ""
  const razonSocial = safe(cliente.tipoCliente).toUpperCase() === "EMPRESA" ? safe(cliente.razonSocial) : ""

  const equipo = [[safe(data.marca), safe(data.dispositivo) || "Sin especificar"].filter(Boolean).join(" "), safe(data.color)].filter(Boolean).join(" · ")
  const imei = safe(data.imei) ? `${etiquetaIdentificador(data.tipoDispositivo, t(term, "serie"))} ${safe(data.imei)}` : ""
  const extras = (data.metadataCampos ?? []).map((m) => `${m.label}: ${m.valor}`).join(" · ")
  const falla = safe(data.problemaReportado) || "Sin descripción"
  const accesorios = safe(data.accesorios)
  const observaciones = safe(data.observaciones)
  const trabajos = detallePresupuesto(data.trabajoARealizar, data.trabajos).map(safe).filter(Boolean)
  const presupuesto = Number(data.presupuesto) || 0
  const sena = Number(data.sena) || 0
  const terminos = parseRecepcionTerminos(data.recepcionTerminos)
  const danos = hayEstadoFisico(data.estadoFisico) ? data.estadoFisico : null

  // ---- documento, letras e imágenes ----
  const doc = await PDFLib.create()
  doc.catalog.getOrCreateViewerPreferences().setDuplex(Duplex.Simplex)
  const { archivoRegular: reg, archivoBold: bold, archivoBlack: black, archivoCondensedBold: condBold, archivoCondensedBlack: condBlack, plexMonoRegular: mono } =
    await embedExpedienteFonts(doc)

  /** Una imagen que no se puede leer se saltea, igual que en las otras hojas. */
  const incrustar = async (cargar: () => Promise<PDFImage | null>): Promise<PDFImage | null> => {
    try {
      return await cargar()
    } catch {
      return null
    }
  }
  const deBase64 = (b64: string) => doc.embedPng(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
  const datosLogo = await fetchLogo(data.logoUrl)
  const logo = datosLogo ? await incrustar(() => (datosLogo.format === "png" ? doc.embedPng(datosLogo.data) : doc.embedJpg(datosLogo.data))) : null
  const firma = data.firmaRecepcion ? await incrustar(() => deBase64(data.firmaRecepcion!)) : null
  const qr =
    data.publicToken && data.baseUrl
      ? await incrustar(async () => {
          const url = `${data.baseUrl}/seguimiento/${data.publicToken}`
          const png = await QRCode.toDataURL(url, { width: 300, margin: 1, color: { dark: "#111111", light: "#ffffff" } })
          return deBase64(png.split(",")[1])
        })
      : null

  // ---- medir texto ----
  const medir = (font: PDFFont, size: number) => (s: string) => font.widthOfTextAtSize(s, size)
  // Las mediciones repiten los mismos párrafos una y otra vez: se guardan los renglones.
  const memoria = new Map<string, string[]>()
  const renglones = (l: Linea, w: number): string[] => {
    const clave = `${l.font.name}|${l.size}|${w}|${l.max ?? ""}|${l.text}`
    let r = memoria.get(clave)
    if (!r) {
      r = wrapText(l.text, medir(l.font, l.size), w)
      if (l.max) r = clampLines(r, l.max, medir(l.font, l.size), w)
      memoria.set(clave, r)
    }
    return r
  }
  /** Un renglón solo: achica la letra hasta `min` y, si aun así no entra, lo cierra con "…". */
  const enUnRenglon = (text: string, font: PDFFont, size: number, min: number, w: number) => {
    let s = size
    while (s > min && font.widthOfTextAtSize(text, s) > w) s = Math.max(min, s - 0.5)
    return { size: s, text: renglones({ text, font, size: s, max: 1 }, w)[0] ?? "" }
  }

  /** Cursor que baja por la hoja y abre otra cuando lo que sigue no entra. */
  const crearPluma = (medicion: boolean, titulo: string) => {
    let page = EN_BLANCO
    let y = 0
    let hojas = 0
    /** Espacio reservado abajo y lo que se escribe ahí si el texto sigue en otra hoja. */
    let aviso = ""
    const piso = () => MARGEN + (aviso ? alto(CHICO) + 4 : 0)

    const p = {
      get page() {
        return page
      },
      get y() {
        return y
      },
      get hojas() {
        return hojas
      },
      get medicion() {
        return medicion
      },
      bajar(n: number) {
        y -= n
      },
      hojaNueva() {
        if (hojas > 0 && aviso) page.drawText(aviso, { x: left, y: MARGEN + 2, size: CHICO, font: bold, color: MONO.ink })
        page = medicion ? EN_BLANCO : doc.addPage([width, height])
        hojas += 1
        y = height - MARGEN
        if (hojas > 1) {
          p.derecha(`Orden ${numero}`, right, y - CHICO, CHICO, bold)
          p.texto({ text: `${titulo} (continuación)`, font: bold, size: CHICO }, left, anchoUtil * 0.7)
          drawRule(page, left, right, y - 2, { color: MONO.ink, thickness: 1 })
          y -= 14
        }
      },
      /** Asegura `h` puntos en esta hoja; si no hay, sigue en otra. */
      reservar(h: number) {
        if (y - h < piso() - 0.01) p.hojaNueva()
      },
      derecha(text: string, x: number, base: number, size: number, font: PDFFont, color: RGB = MONO.ink) {
        page.drawText(text, { x: x - font.widthOfTextAtSize(text, size), y: base, size, font, color })
      },
      /** Párrafo que baja renglón por renglón y puede seguir en otra hoja. */
      texto(l: Linea, x = left, w = anchoUtil) {
        for (const r of renglones(l, w)) {
          p.reservar(alto(l.size))
          page.drawText(r, { x, y: y - l.size, size: l.size, font: l.font, color: l.color ?? MONO.ink })
          y -= alto(l.size)
        }
      },
      /** Título de sección; no queda solo al pie de la hoja. */
      titulo(text: string) {
        p.reservar(10 + alto(TITULO) + 3 + alto(CUERPO))
        y -= 10
        page.drawText(text.toUpperCase(), { x: left, y: y - TITULO, size: TITULO, font: bold, color: MONO.label })
        y -= alto(TITULO) + 3
      },
      seccion(titulo: string, text: string, font = reg) {
        p.titulo(titulo)
        p.texto({ text, font, size: CUERPO })
      },
      /** Fila de celdas con borde, todas del alto de la más llena. */
      fila(celdas: Celda[]) {
        const PAD = 8
        const total = celdas.reduce((s, c) => s + c.peso, 0)
        const anchos = celdas.map((c) => (anchoUtil * c.peso) / total)
        const cuerpos = celdas.map((c, i) => c.lineas.filter((l) => l.text).flatMap((l) => renglones(l, anchos[i] - PAD * 2).map((text) => ({ ...l, text }))))
        const altos = cuerpos.map((ls, i) => Math.max(ls.reduce((s, l) => s + alto(l.size), 0), celdas[i].alto ?? 0))
        const h = PAD + alto(TITULO) + 3 + Math.max(...altos) + PAD - 2
        p.reservar(h)
        page.drawRectangle({ x: left, y: y - h, width: anchoUtil, height: h, borderColor: MONO.label, borderWidth: 0.75 })
        let x = left
        celdas.forEach((c, i) => {
          if (i > 0) page.drawLine({ start: { x, y }, end: { x, y: y - h }, thickness: 0.75, color: MONO.label })
          const t1 = enUnRenglon(c.titulo.toUpperCase(), bold, TITULO, TITULO, anchos[i] - PAD * 2)
          page.drawText(t1.text, { x: x + PAD, y: y - PAD - TITULO, size: TITULO, font: bold, color: MONO.label })
          let cy = y - PAD - alto(TITULO) - 3
          c.dibujar?.(page, x + PAD, anchos[i] - PAD * 2, cy)
          for (const l of cuerpos[i]) {
            page.drawText(l.text, { x: x + PAD, y: cy - l.size, size: l.size, font: l.font, color: l.color ?? MONO.ink })
            cy -= alto(l.size)
          }
          x += anchos[i]
        })
        y -= h
      },
      /** Mientras corre `escribir`, si el texto pasa a otra hoja, `texto` queda avisado al pie. */
      conAviso(texto: string, escribir: () => void) {
        aviso = texto
        escribir()
        aviso = ""
      },
    }
    p.hojaNueva()
    return p
  }
  type Pluma = ReturnType<typeof crearPluma>

  const lineasCliente = (): Linea[] => [
    { text: razonSocial || nombre, font: bold, size: CUERPO, max: RENGLONES_NOMBRE },
    { text: razonSocial ? `Contacto: ${nombre}` : "", font: reg, size: CHICO, max: RENGLONES_NOMBRE },
    { text: (razonSocial ? [cuit, dni] : [dni || cuit]).filter(Boolean).join(" · "), font: reg, size: CHICO, max: 2 },
    { text: `Tel. ${telefono}`, font: reg, size: CHICO, max: 2 },
    { text: telefonoOrden && telefonoOrden !== telefono ? `Tel. de esta orden: ${telefonoOrden}` : "", font: reg, size: CHICO, max: 2 },
  ]
  const lineasEquipo = (): Linea[] => [
    { text: equipo, font: bold, size: CUERPO, max: RENGLONES_NOMBRE },
    { text: imei, font: mono, size: CHICO, max: 2 },
    { text: extras, font: reg, size: CHICO, max: 6 },
  ]
  /** A la par si son cortos, para dejarles lugar a los términos; si no, uno debajo del otro. */
  const accesoriosYObservaciones = (p: Pluma) => {
    const partes = [
      { titulo: "Accesorios recibidos", text: accesorios || "—" },
      ...(observaciones ? [{ titulo: "Observaciones", text: observaciones }] : []),
    ].map((x) => ({ peso: 1, titulo: x.titulo, lineas: [{ text: x.text, font: reg, size: CUERPO }] }))
    const entran = partes.every((c) => renglones(c.lineas[0], anchoUtil / 2 - 16).length <= 4)
    if (partes.length > 1 && entran) {
      p.bajar(10)
      p.fila(partes)
      return
    }
    for (const c of partes) p.seccion(c.titulo, c.lineas[0].text)
  }
  const trabajoARealizar = (p: Pluma) => {
    if (trabajos.length === 0) return
    p.titulo("Trabajo a realizar")
    for (const text of trabajos) p.texto({ text, font: bold, size: CUERPO })
  }

  // ============================================================
  // HOJA DEL CLIENTE
  // ============================================================
  type Ajuste = { letra: number; danos: OpcionesEstadoFisico }
  const altosDanos = new Map<string, number>()
  const altoDanos = (o: OpcionesEstadoFisico): number => {
    if (!danos) return 0
    const clave = JSON.stringify(o)
    if (!altosDanos.has(clave)) altosDanos.set(clave, medirEstadoFisico(doc, danos, anchoUtil, { regular: reg, bold }, o))
    return altosDanos.get(clave)!
  }

  const encabezadoCliente = (p: Pluma) => {
    const top = p.y
    const marco = logo ? marcoLogo(logo.scale(1), LOGO, 4) : null
    if (logo && marco) {
      p.page.drawImage(logo, { x: left + marco.dx, y: top - LOGO + marco.dy, width: marco.ancho, height: marco.alto })
    }
    const n = enUnRenglon(numero, condBlack, 30, 14, 150)
    p.derecha(n.text, right, top - 25, n.size, condBlack)
    let yDer = top - 42
    for (const [text, font] of [[codigoOrden, mono], [ingreso ? `Ingreso: ${ingreso}` : "", bold]] as const) {
      if (!text) continue
      const l = enUnRenglon(text, font, CHICO + 0.5, TEXTO_MIN, 150)
      p.derecha(l.text, right, yDer, l.size, font)
      yDer -= 15
    }
    const x = left + (marco ? marco.anchoMarco + 14 : 0)
    const w = right - 160 - x
    p.texto({ text: empresa, font: black, size: 18, max: 2 }, x, w)
    for (const text of contacto) p.texto({ text, font: reg, size: CHICO, color: MONO.label, max: 2 }, x, w)
    const base = Math.min(p.y, top - (marco ? LOGO : 0), yDer + 10)
    p.bajar(p.y - base + 8)
    drawRule(p.page, left, right, p.y, { color: MONO.ink, thickness: 1.4 })
    p.bajar(6)
    p.derecha(estado, right, p.y - TITULO, TITULO, bold)
    p.texto({ text: "COPIA PARA EL CLIENTE", font: bold, size: TITULO, color: MONO.label })
    p.bajar(5)
  }

  const montos = (p: Pluma) => {
    if (!data.presupuesto && !data.sena) return
    const H = 48
    const w = anchoUtil / 3
    p.reservar(H + 12)
    p.bajar(12)
    const m = montosIngreso(data)
    const celdas = [
      [m.final ? "Total final" : trabajos.length > 0 ? "Presupuesto" : "Presupuesto estimado", dinero(m.total)],
      [safe(m.etiquetaCobrado), dinero(m.cobrado)],
      [m.final ? "Saldo" : "Saldo estimado", m.final && m.saldo <= 0 ? `${dinero(0)} — PAGADO` : dinero(m.saldo)],
    ] as const
    p.page.drawRectangle({ x: left, y: p.y - H, width: anchoUtil, height: H, borderColor: MONO.ink, borderWidth: 1 })
    celdas.forEach(([titulo, monto], i) => {
      const x = left + i * w
      const ultima = i === 2
      if (ultima) p.page.drawRectangle({ x, y: p.y - H, width: w, height: H, color: MONO.ink })
      else if (i > 0) p.page.drawLine({ start: { x, y: p.y }, end: { x, y: p.y - H }, thickness: 0.75, color: MONO.label })
      const color = ultima ? MONO.white : MONO.ink
      const tit = enUnRenglon(titulo.toUpperCase(), bold, TITULO, TITULO, w - 16)
      const importe = enUnRenglon(monto, condBold, 19, 10, w - 16)
      p.page.drawText(tit.text, { x: x + 8, y: p.y - 16, size: tit.size, font: bold, color: ultima ? MONO.white : MONO.label })
      p.page.drawText(importe.text, { x: x + 8, y: p.y - 38, size: importe.size, font: condBold, color })
    })
    p.bajar(H)
  }

  /** QR y firma, apoyados en el margen de abajo de la última hoja del cliente. */
  const pieCliente = (p: Pluma) => {
    p.reservar(PIE + 10)
    const top = MARGEN + PIE
    let x = left
    if (qr) {
      p.page.drawImage(qr, { x, y: top - QR, width: QR, height: QR })
      x += QR + 10
      let ty = top - 22
      for (const r of renglones({ text: "Escaneá el código para seguir tu reparación", font: reg, size: CHICO }, 120)) {
        p.page.drawText(r, { x, y: ty, size: CHICO, font: reg, color: MONO.ink })
        ty -= alto(CHICO)
      }
      x += 130
    }
    const w = Math.min(right - x, anchoUtil * 0.52)
    const fx = right - w
    const linea = top - PIE + 16
    if (firma) {
      const d = firma.scale(1)
      const e = Math.min((w - 10) / d.width, (PIE - 22) / d.height)
      p.page.drawImage(firma, { x: fx + (w - d.width * e) / 2, y: linea + 2, width: d.width * e, height: d.height * e })
    }
    drawRule(p.page, fx, right, linea, { color: MONO.ink, thickness: 0.8 })
    p.page.drawText("FIRMA DEL CLIENTE", { x: fx, y: linea - 12, size: TITULO, font: bold, color: MONO.label })
  }

  const hojaCliente = (medicion: boolean, ajuste: Ajuste): number => {
    const p = crearPluma(medicion, "COPIA PARA EL CLIENTE")
    encabezadoCliente(p)
    p.fila([
      { peso: 1, titulo: "Cliente", lineas: lineasCliente() },
      { peso: 1, titulo: t(term, "equipo"), lineas: lineasEquipo() },
    ])
    p.seccion("Falla declarada", falla)
    accesoriosYObservaciones(p)
    if (danos) {
      const h = altoDanos(ajuste.danos)
      p.reservar(h + 10)
      p.bajar(10)
      if (!medicion) dibujarEstadoFisico(p.page, danos, { x: left, y: p.y, w: anchoUtil }, { regular: reg, bold }, ajuste.danos)
      p.bajar(h)
    }
    trabajoARealizar(p)
    montos(p)
    if (prometida) {
      p.reservar(10 + alto(CUERPO))
      p.bajar(10)
      const antes = "Retiro estimado: "
      const xFecha = left + reg.widthOfTextAtSize(antes, CUERPO)
      const xResto = xFecha + bold.widthOfTextAtSize(prometida, CUERPO)
      p.page.drawText(antes, { x: left, y: p.y - CUERPO, size: CUERPO, font: reg, color: MONO.ink })
      p.page.drawText(prometida, { x: xFecha, y: p.y - CUERPO, size: CUERPO, font: bold, color: MONO.ink })
      p.page.drawText(". Te avisamos ante cada cambio de estado.", { x: xResto, y: p.y - CUERPO, size: CUERPO, font: reg, color: MONO.ink })
      p.bajar(alto(CUERPO))
    }
    p.conAviso(SIGUEN, () => {
      p.titulo("Términos y condiciones")
      for (const text of terminos) {
        p.texto({ text, font: reg, size: ajuste.letra })
        p.bajar(ajuste.letra * 0.25)
      }
    })
    pieCliente(p)
    return p.hojas
  }

  // Dibujo de daños: la lista grande con el dibujo grande o chico. Si ni así entra en una hoja
  // sola (decenas de marcas con notas largas), la letra de la A4 de siempre.
  const paraDanos: OpcionesEstadoFisico[] = [{ grande: true }, { grande: true, compacto: true }].filter((o) => altoDanos(o) < altoUtil - 60)
  if (paraDanos.length === 0) paraDanos.push({ compacto: true })

  // La letra más grande que no suma hojas respecto de la más chica. Si la chica ya necesita
  // otra hoja, la grande suele entrar en las mismas y gana.
  const ultimo = paraDanos[paraDanos.length - 1]
  const minimo = hojaCliente(true, { letra: TERMINOS_MIN, danos: ultimo })
  const elegir = (): Ajuste => {
    for (let letra = TERMINOS_MAX; letra > TERMINOS_MIN; letra -= TERMINOS_PASO) {
      for (const o of paraDanos) if (hojaCliente(true, { letra, danos: o }) <= minimo) return { letra, danos: o }
    }
    return { letra: TERMINOS_MIN, danos: ultimo }
  }
  hojaCliente(false, elegir())

  // ============================================================
  // HOJA DEL TALLER
  // ============================================================
  const p = crearPluma(false, "COPIA PARA EL TALLER")
  const top = p.y
  const n = enUnRenglon(numero, condBlack, 42, 16, 200)
  p.derecha(n.text, right, top - 34, n.size, condBlack)
  p.texto({ text: "COPIA PARA EL TALLER", font: black, size: 15 }, left, anchoUtil - 210)
  p.texto({ text: "Uso interno: no se entrega al cliente.", font: reg, size: CHICO, color: MONO.label }, left, anchoUtil - 210)
  p.texto({ text: [codigoOrden, ingreso && `Ingreso ${ingreso}`, sucursal].filter(Boolean).join(" · "), font: mono, size: CHICO, max: 2 }, left, anchoUtil - 210)
  p.bajar(Math.max(0, p.y - (top - 46)) + 4)
  drawRule(p.page, left, right, p.y, { color: MONO.ink, thickness: 1.4 })
  p.bajar(8)

  p.fila([
    { peso: 1, titulo: "Cliente", lineas: lineasCliente() },
    { peso: 1, titulo: t(term, "equipo"), lineas: lineasEquipo() },
  ])
  const codigo = safe(data.codigoAccesoDispositivo)
  const esPatron = isPatternLockCode(codigo)
  const CELDA_PATRON = 16
  p.fila([
    {
      peso: 2,
      titulo: "Código de acceso",
      lineas: [{ text: codigo || "—", font: codigo ? mono : reg, size: esPatron ? CHICO : 15, max: 3 }],
      alto: esPatron ? alto(CHICO) + CELDA_PATRON * 2 + 14 : 0,
      dibujar: esPatron ? (page, x, _w, yTop) => drawPatternLock(page, codigo, x + CELDA_PATRON + 6, yTop - alto(CHICO) - 9, CELDA_PATRON) : undefined,
    },
    {
      peso: 1.3,
      titulo: "Presupuesto",
      lineas: [
        { text: dinero(presupuesto), font: bold, size: CUERPO, max: 2 },
        { text: `Seña: ${sena ? dinero(sena) : "—"}`, font: reg, size: CHICO, max: 2 },
      ],
    },
    { peso: 1.2, titulo: "Fecha prometida", lineas: [{ text: prometida || "—", font: bold, size: 14, max: 1 }] },
  ])
  const recibio = safe(data.recibidoPorNombre)
  const tecnico = safe(data.tecnicoNombre)
  if (recibio || tecnico) {
    p.fila([
      { peso: 1, titulo: "Recibió", lineas: [{ text: recibio || "—", font: reg, size: CUERPO, max: 2 }] },
      { peso: 1, titulo: "Técnico asignado", lineas: [{ text: tecnico || "—", font: reg, size: CUERPO, max: 2 }] },
    ])
  }

  p.seccion("Falla declarada", falla)
  trabajoARealizar(p)
  accesoriosYObservaciones(p)

  // Chequeo: lo que es sí o no, en dos columnas para recorrerlo de un vistazo; lo escrito, abajo.
  const chequeo = data.checklistItems ?? []
  const siNo = chequeo.filter((i) => typeof i.valor === "boolean")
  const escritos = chequeo.filter((i) => typeof i.valor !== "boolean" && safe(i.valor))
  const notaChequeo = safe(data.checklistNotas)
  if (siNo.length > 0 || escritos.length > 0 || notaChequeo) {
    p.titulo("Chequeo de ingreso")
    const col = (anchoUtil - 16) / 2
    for (let i = 0; i < siNo.length; i += 2) {
      const par = siNo.slice(i, i + 2).map((item) => ({
        valor: item.valor ? "OK" : "NO",
        lineas: renglones({ text: safe(item.label), font: reg, size: CHICO }, col - 26),
      }))
      const h = Math.max(1, ...par.map((c) => c.lineas.length)) * alto(CHICO)
      p.reservar(h)
      par.forEach((c, j) => {
        const x = left + j * (col + 16)
        p.page.drawText(c.valor, { x, y: p.y - CHICO, size: CHICO, font: bold, color: MONO.ink })
        c.lineas.forEach((l, k) => p.page.drawText(l, { x: x + 26, y: p.y - CHICO - k * alto(CHICO), size: CHICO, font: reg, color: MONO.ink }))
      })
      p.bajar(h)
    }
    for (const i of escritos) p.texto({ text: `${safe(i.label)}: ${safe(i.valor)}`, font: reg, size: CHICO })
    if (notaChequeo) p.texto({ text: notaChequeo, font: reg, size: CHICO })
  }

  // Renglones para escribir a mano, en lo que quede de la hoja (nunca abren otra).
  const RENGLON = 25
  const cuantos = Math.floor((p.y - MARGEN - 10 - alto(TITULO)) / RENGLON)
  if (cuantos >= 2) {
    p.titulo("Notas del taller")
    for (let i = 1; i <= cuantos; i++) drawRule(p.page, left, right, p.y - i * RENGLON + 4, { color: MONO.faint })
  }

  return Buffer.from(await doc.save())
}
