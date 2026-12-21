/**
 * Armado PURO del comprobante WSFEv1 de una nota de crédito (B = 8, C = 13) que
 * anula una factura ya emitida. Sin red ni base de datos: recibe lo que la ruta
 * ya leyó (la fila de la factura y la consulta a ARCA) y devuelve el voucher, o
 * lanza un `ErrorDeNegocioFacturacion` con un motivo que el taller puede leer.
 *
 * Reglas de ARCA que se respetan (WSFE + RG 4540):
 *  - La NC lleva SIEMPRE `CbtesAsoc` apuntando a la factura (error 10197 si no).
 *  - Es la misma letra que la factura y va al MISMO receptor (DocTipo, DocNro y
 *    CondicionIVAReceptorId copiados).
 *  - Los importes son EXACTAMENTE los autorizados en la factura, tal como los
 *    devuelve ARCA: las filas legadas no guardan lo autorizado y la venta puede
 *    haber cambiado.
 *  - `Voucher.validate` del SDK solo conoce los tipos 1/6/11, así que las reglas
 *    de IVA de los tipos 8/13 se validan acá (C: sin `Iva` y `ImpIVA` 0; B: `Iva`
 *    con las sumas cerrando).
 *  - La consulta de ARCA no devuelve el `Iva[]`: una factura B emitida con el
 *    desglose guardado (`iva_desglose`, migración 451) lo reusa tal cual, con una
 *    o varias alícuotas; las anteriores usan una sola alícuota, la del detalle o
 *    la inferida de los importes.
 */

import { Voucher } from "@arcasdk/core"
// Mismo criterio que `voucher.ts`: tipo por ruta interna, a propósito.
import type { INextVoucher } from "@arcasdk/core/lib/domain/types/voucher.types"

import { ALICUOTA_ID, condicionIvaReceptorId } from "@/lib/facturacion/arca/voucher"
import { descripcionAnulacion } from "@/lib/facturacion/comprobante-asociado"
import { CBTE_TIPO_FACTURA, CBTE_TIPO_NOTA_CREDITO } from "@/lib/facturacion/cbte-tipo"
import { ErrorDeNegocioFacturacion } from "@/lib/facturacion/errores"
import type { ConsultaResult, EmitirInput, IvaDeAlicuota, TipoComprobante } from "@/lib/facturacion/types"
import { DEFAULT_TIMEZONE, todayInTimeZone } from "@/lib/timezone"

type ItemFactura = EmitirInput["items"][number]

/** Fila de `comprobantes_fiscales` de la factura a anular, en lo que importa para la NC. */
export interface FacturaOriginal {
  /** Letra de la factura. La NC la sigue; NUNCA la de las credenciales actuales. */
  tipo: TipoComprobante
  /** `cbte_tipo` persistido (6 / 11). NULL en filas anteriores a la migración 370. */
  cbteTipo: number | null
  /** `PPPP-NNNNNNNN`. */
  numero: string
  /** `cuit_emisor` persistido. NULL en filas legadas. */
  cuitEmisor: string | null
  /** `receptor_doc_tipo_cod` / `receptor_doc_nro_cod`: solo se cruzan con ARCA si existen. */
  receptorDocTipoCod: number | null
  receptorDocNroCod: string | null
  /** `receptor_condicion_iva` tal como se guardó al emitir ("CF", "RI"...). */
  receptorCondicionIva: string | null
  /** `detalle` JSONB: los ítems tal como se informaron al emitir. */
  detalle: unknown
  /**
   * `iva_desglose` JSONB: el `Iva[]` mandado a ARCA al emitir, como
   * `[{ alicuota, neto, iva }]`. NULL en Factura C y en las facturas anteriores
   * a la migración 451.
   */
  ivaDesglose: unknown
}

export interface OpcionesNotaCredito {
  /** Punto de venta con el que se emite la NC: el de las credenciales vigentes. */
  puntoVenta: number
  /** CUIT del emisor según las credenciales (el representado si la org delegó). */
  cuitEmisor: string
  /** Instante actual: la NC se fecha con el día de hoy en Argentina. */
  now: Date
}

export interface NotaCreditoArmada {
  /** Sin `CbteDesde`/`CbteHasta`: el número (último + 1) se conoce recién después. */
  voucher: INextVoucher
  /** Líneas que se persisten en la fila de la NC y que imprime su PDF. */
  detalle: ItemFactura[]
}

export interface ContextoDetalleNotaCredito {
  tipo: TipoComprobante
  /** Número de la factura anulada (`PPPP-NNNNNNNN`), para la línea sintética. */
  numero: string
  impTotal: number
  /** Alícuota de la línea sintética cuando la factura tiene una sola. */
  alicuota: number
  /**
   * Desglose de la factura con más de una alícuota: va una línea sintética por
   * alícuota (neto + IVA de cada una) en lugar de una sola por el total.
   */
  desglose?: IvaDeAlicuota[]
}

const DOC_TIPO_CONSUMIDOR_FINAL = 99
const COND_IVA_CONSUMIDOR_FINAL = 5
const CONCEPTO_PRODUCTOS = 1
/** Diferencia máxima (en centavos) entre el IVA informado y neto x alícuota. */
const TOLERANCIA_REDONDEO_CENTAVOS = 1

const negocio = (mensaje: string) => new ErrorDeNegocioFacturacion(mensaje)

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const aCentavos = (n: number) => Math.round(n * 100)

function esNumero(valor: unknown): valor is number {
  return typeof valor === "number" && Number.isFinite(valor)
}

function soloDigitos(valor: string): string {
  return valor.replace(/\D/g, "")
}

/** Número de documento comparable: solo dígitos y sin ceros a la izquierda. */
function normalizarDocNro(valor: string): string {
  const digitos = soloDigitos(valor).replace(/^0+/, "")
  return digitos === "" ? "0" : digitos
}

/** `AAAAMMDD` del día de hoy en Argentina: ARCA valida `CbteFch` contra su propia fecha. */
function fechaDeHoy(now: Date): string {
  return todayInTimeZone(DEFAULT_TIMEZONE, now).replaceAll("-", "")
}

/**
 * Alícuotas distintas que declaran las líneas legibles del `detalle` de la
 * factura. Vacío si no hay detalle usable (sin array, sin líneas con alícuota).
 */
function alicuotasDelDetalle(detalle: unknown): number[] {
  if (!Array.isArray(detalle)) return []
  const distintas = new Set<number>()
  for (const cruda of detalle) {
    if (typeof cruda !== "object" || cruda === null) continue
    const { alicuotaIva } = cruda as Record<string, unknown>
    if (esNumero(alicuotaIva)) distintas.add(alicuotaIva)
  }
  return [...distintas]
}

/**
 * Alícuota de la factura B que se manda en el `Iva[]` de la NC. Con detalle
 * manda el detalle: una sola alícuota se usa (y debe concordar con el IVA que
 * ARCA autorizó, a lo sumo un centavo de diferencia); más de una no se anula
 * automáticamente porque un único `Iva[]` autorizaría un IVA distinto del de la
 * factura. Sin detalle se infiere de los importes (`inferirAlicuotaIva`).
 */
function resolverAlicuota(detalle: unknown, impNeto: number, impIva: number): number {
  const delDetalle = alicuotasDelDetalle(detalle)
  if (delDetalle.length === 0) return inferirAlicuotaIva(impNeto, impIva)

  if (delDetalle.length > 1) {
    throw negocio(
      "No se puede anular automáticamente una factura con más de una alícuota de IVA. Contactá a soporte. No se emitió la nota de crédito."
    )
  }

  const [alicuota] = delDetalle
  if (!(alicuota in ALICUOTA_ID)) {
    throw negocio(
      `La alícuota de IVA de la factura (${alicuota}%) no es una de las que ARCA admite. No se emitió la nota de crédito.`
    )
  }
  const esperado = Math.round((aCentavos(impNeto) * alicuota) / 100)
  if (Math.abs(esperado - aCentavos(impIva)) > TOLERANCIA_REDONDEO_CENTAVOS) {
    throw negocio(
      `El IVA de la factura en ARCA (${impIva} sobre un neto de ${impNeto}) no concuerda con la alícuota de ${alicuota}% de su detalle. No se emitió la nota de crédito.`
    )
  }
  return alicuota
}

/**
 * Alícuota (en porcentaje) de una factura B a partir de su neto e IVA. La
 * consulta de ARCA descarta el array `Iva`, así que se infiere: la única alícuota
 * conocida cuyo IVA esperado difiere en a lo sumo un centavo del informado. Si
 * ninguna encaja, o encajan varias (importes diminutos), no se adivina: mandar
 * el `Id` equivocado autorizaría un IVA distinto del de la factura.
 */
export function inferirAlicuotaIva(impNeto: number, impIva: number): number {
  const netoCentavos = aCentavos(impNeto)
  const ivaCentavos = aCentavos(impIva)

  const candidatas = Object.keys(ALICUOTA_ID)
    .map(Number)
    .filter((alicuota) => {
      const esperado = Math.round((netoCentavos * alicuota) / 100)
      return Math.abs(esperado - ivaCentavos) <= TOLERANCIA_REDONDEO_CENTAVOS
    })

  if (candidatas.length === 0) {
    throw negocio(
      `No se pudo determinar la alícuota de IVA de la factura (IVA ${impIva} sobre un neto de ${impNeto}). No se emitió la nota de crédito.`
    )
  }
  if (candidatas.length > 1) {
    throw negocio(
      `La alícuota de IVA de la factura es ambigua (IVA ${impIva} sobre un neto de ${impNeto}). No se emitió la nota de crédito.`
    )
  }
  return candidatas[0]
}

interface Importes {
  total: number
  neto: number
  iva: number
}

/**
 * `Iva[]` guardado al emitir la factura B, validado contra lo que ARCA autorizó.
 * `null` si la fila no lo tiene (no es un array o está vacío): la factura es
 * anterior a la migración 451 y se sigue el camino de una sola alícuota. Si lo
 * tiene, tiene que ser legible, con alícuotas que ARCA admite y sumar el neto y
 * el IVA de la consulta (a lo sumo un centavo cada uno); si no, no se anula.
 * Devuelve el desglose ajustado para que sume exactamente lo de la consulta.
 */
function leerDesgloseGuardado(crudo: unknown, importes: Importes): IvaDeAlicuota[] | null {
  if (!Array.isArray(crudo) || crudo.length === 0) return null

  const desglose: IvaDeAlicuota[] = []
  for (const entrada of crudo) {
    const { alicuota, neto, iva } = (typeof entrada === "object" && entrada !== null ? entrada : {}) as Record<
      string,
      unknown
    >
    if (!esNumero(alicuota) || !esNumero(neto) || !esNumero(iva)) {
      throw negocio(
        "El IVA guardado de la factura no se puede leer. Contactá a soporte. No se emitió la nota de crédito."
      )
    }
    if (!(alicuota in ALICUOTA_ID)) {
      throw negocio(
        `La alícuota de IVA de la factura (${alicuota}%) no es una de las que ARCA admite. No se emitió la nota de crédito.`
      )
    }
    desglose.push({ alicuota, neto: round2(neto), iva: round2(iva) })
  }

  const netoGuardado = desglose.reduce((acc, g) => acc + aCentavos(g.neto), 0)
  const ivaGuardado = desglose.reduce((acc, g) => acc + aCentavos(g.iva), 0)
  if (
    Math.abs(netoGuardado - aCentavos(importes.neto)) > TOLERANCIA_REDONDEO_CENTAVOS ||
    Math.abs(ivaGuardado - aCentavos(importes.iva)) > TOLERANCIA_REDONDEO_CENTAVOS
  ) {
    throw negocio(
      `El IVA guardado de la factura (IVA ${ivaGuardado / 100} sobre un neto de ${netoGuardado / 100}) no concuerda con el que autorizó ARCA (IVA ${importes.iva} sobre un neto de ${importes.neto}). No se emitió la nota de crédito.`
    )
  }

  // WSFE exige que el Iva[] sume EXACTAMENTE el neto y el IVA del comprobante:
  // el centavo tolerado se acomoda en la alícuota de mayor base (empate: la primera).
  const mayor = desglose.reduce((iMax, g, i) => (aCentavos(g.neto) > aCentavos(desglose[iMax].neto) ? i : iMax), 0)
  desglose[mayor] = {
    ...desglose[mayor],
    neto: (aCentavos(desglose[mayor].neto) + aCentavos(importes.neto) - netoGuardado) / 100,
    iva: (aCentavos(desglose[mayor].iva) + aCentavos(importes.iva) - ivaGuardado) / 100,
  }
  return desglose
}

/** Importes de la consulta, validados para una NC con las reglas que el SDK no cubre. */
function validarImportes(tipo: TipoComprobante, consulta: ConsultaResult): Importes {
  const { impTotal, impNeto, impIva } = consulta
  if (!esNumero(impTotal) || !esNumero(impNeto) || !esNumero(impIva)) {
    throw negocio("ARCA no informó los importes de la factura (total, neto e IVA).")
  }
  if (aCentavos(impTotal) <= 0) {
    throw negocio("La factura no tiene un importe positivo para anular.")
  }
  if (consulta.concepto !== CONCEPTO_PRODUCTOS) {
    throw negocio("La anulación automática solo está disponible para facturas de productos.")
  }

  const extras = [consulta.impTrib, consulta.impOpEx, consulta.impTotConc].map((v) => v ?? 0)
  if (!extras.every(esNumero) || extras.some((v) => aCentavos(v) !== 0)) {
    throw negocio(
      "La factura tiene tributos, importes exentos o no gravados: la anulación automática no los contempla. Contactá a soporte."
    )
  }

  if (aCentavos(impNeto) + aCentavos(impIva) !== aCentavos(impTotal)) {
    throw negocio("Los importes de la factura en ARCA no cierran: el neto más el IVA no es igual al total.")
  }
  if (tipo === "C" && aCentavos(impIva) !== 0) {
    throw negocio("La Factura C informada por ARCA discrimina IVA: la nota de crédito C no puede emitirse así.")
  }

  return { total: round2(impTotal), neto: round2(impNeto), iva: round2(impIva) }
}

interface Receptor {
  docTipo: number
  docNro: number
  condicionIva: number
}

/** Receptor de la NC: el de la factura según ARCA, cruzado con la fila cuando esta lo tiene. */
function resolverReceptor(original: FacturaOriginal, consulta: ConsultaResult): Receptor {
  const { docTipo, docNro } = consulta
  if (!esNumero(docTipo) || docTipo <= 0 || docNro === undefined) {
    throw negocio("ARCA no informó el documento del receptor de la factura.")
  }

  if (original.receptorDocTipoCod != null && original.receptorDocTipoCod !== docTipo) {
    throw negocio("El tipo de documento del receptor guardado no coincide con el que tiene ARCA. No se emitió la nota de crédito.")
  }
  if (original.receptorDocNroCod != null && normalizarDocNro(original.receptorDocNroCod) !== normalizarDocNro(docNro)) {
    throw negocio("El documento del receptor guardado no coincide con el que tiene ARCA. No se emitió la nota de crédito.")
  }

  const nro = Number(normalizarDocNro(docNro))
  if (!Number.isSafeInteger(nro)) throw negocio("El documento del receptor informado por ARCA no es válido.")

  // La condición de IVA no sale de la consulta: se copia de la fila. Solo un
  // consumidor final puede prescindir de ella (es el receptor que ARCA acepta
  // sin identificar); a cualquier otro no se le inventa una.
  const condicionIva =
    condicionIvaReceptorId(original.receptorCondicionIva) ??
    (docTipo === DOC_TIPO_CONSUMIDOR_FINAL ? COND_IVA_CONSUMIDOR_FINAL : undefined)
  if (condicionIva === undefined) {
    throw negocio("No se pudo determinar la condición frente al IVA del receptor de la factura. No se emitió la nota de crédito.")
  }

  return { docTipo, docNro: nro, condicionIva }
}

/** `CbtesAsoc` de la NC: la factura anulada. */
function comprobanteAsociado(original: FacturaOriginal, consulta: ConsultaResult, cuitCredenciales: string) {
  if (original.cbteTipo != null && original.cbteTipo !== CBTE_TIPO_FACTURA[original.tipo]) {
    throw negocio("El tipo de comprobante guardado no coincide con la letra de la factura.")
  }

  const partes = /^(\d{1,5})-(\d{1,8})$/.exec(original.numero.trim())
  const ptoVta = partes ? Number(partes[1]) : 0
  const nro = partes ? Number(partes[2]) : 0
  if (ptoVta <= 0 || nro <= 0) {
    throw negocio(`El número de la factura (${original.numero}) no tiene el formato PPPP-NNNNNNNN.`)
  }

  const cuitCreds = soloDigitos(cuitCredenciales)
  const cuitFactura = original.cuitEmisor ? soloDigitos(original.cuitEmisor) : null
  if (cuitFactura && cuitFactura !== cuitCreds) {
    throw negocio(
      "El CUIT emisor de la factura no coincide con el de las credenciales de facturación: no se puede emitir la nota de crédito."
    )
  }
  const cuit = cuitFactura ?? cuitCreds
  if (!/^\d{11}$/.test(cuit)) throw negocio("El CUIT emisor no es válido: tiene que tener 11 dígitos.")

  const cbteFch = String(consulta.cbteFch ?? "")
  if (!/^\d{8}$/.test(cbteFch)) {
    throw negocio("ARCA no informó la fecha de la factura (se esperaba AAAAMMDD).")
  }

  return { Tipo: CBTE_TIPO_FACTURA[original.tipo], PtoVta: ptoVta, Nro: nro, Cuit: cuit, CbteFch: cbteFch }
}

/**
 * Líneas legibles del `detalle` persistido, o `null` si no hay ninguna o alguna
 * no se puede interpretar (una sola línea rota ya impide que el total cierre).
 */
function leerLineas(detalle: unknown): ItemFactura[] | null {
  if (!Array.isArray(detalle) || detalle.length === 0) return null

  const lineas: ItemFactura[] = []
  for (const cruda of detalle) {
    if (typeof cruda !== "object" || cruda === null) return null
    const { cantidad, descripcion, importeUnitario, importe, alicuotaIva } = cruda as Record<string, unknown>
    if (!esNumero(cantidad) || !esNumero(importeUnitario) || !esNumero(alicuotaIva)) return null
    lineas.push({
      cantidad,
      descripcion: typeof descripcion === "string" ? descripcion : "",
      importeUnitario,
      importe: esNumero(importe) ? round2(importe) : round2(importeUnitario * cantidad),
      alicuotaIva,
    })
  }
  return lineas
}

/**
 * Líneas de la NC. Se copian las de la factura solo si suman EXACTAMENTE lo
 * autorizado (al centavo): las facturas anteriores al arreglo de importes
 * guardaron líneas que suman menos que el `ImpTotal` que ARCA autorizó. En
 * cualquier otro caso (sin detalle, ilegible o que no cierra) va UNA línea
 * sintética por el total, que es siempre correcta.
 */
export function detalleNotaCredito(detalleOriginal: unknown, contexto: ContextoDetalleNotaCredito): ItemFactura[] {
  const lineas = leerLineas(detalleOriginal)
  if (lineas) {
    const suma = lineas.reduce((acc, l) => acc + aCentavos(l.importe ?? l.importeUnitario * l.cantidad), 0)
    if (suma === aCentavos(contexto.impTotal)) return lineas
  }

  const descripcion = descripcionAnulacion(contexto.tipo, contexto.numero)
  if (contexto.desglose && contexto.desglose.length > 1) {
    // Una línea por alícuota; la última absorbe el centavo que el desglose
    // pueda diferir de lo autorizado, para que las líneas sumen el total.
    const importes = contexto.desglose.map((g) => aCentavos(g.neto) + aCentavos(g.iva))
    const diferencia = aCentavos(contexto.impTotal) - importes.reduce((a, b) => a + b, 0)
    importes[importes.length - 1] += diferencia
    return contexto.desglose.map((g, i) => ({
      cantidad: 1,
      descripcion,
      importeUnitario: importes[i] / 100,
      importe: importes[i] / 100,
      alicuotaIva: g.alicuota,
    }))
  }

  return [
    {
      cantidad: 1,
      descripcion,
      importeUnitario: contexto.impTotal,
      importe: contexto.impTotal,
      alicuotaIva: contexto.alicuota,
    },
  ]
}

/**
 * Voucher de la NC que anula `original`, con los importes y el receptor que ARCA
 * tiene para esa factura (`consulta`). El número de la NC no va acá: se obtiene
 * después (último autorizado + 1) y la ruta lo agrega como `CbteDesde`/`CbteHasta`.
 */
export function buildNotaCreditoVoucher(
  original: FacturaOriginal,
  consulta: ConsultaResult,
  opciones: OpcionesNotaCredito
): NotaCreditoArmada {
  if (!consulta.existe) throw negocio("ARCA no tiene registrada la factura que se quiere anular.")

  const importes = validarImportes(original.tipo, consulta)
  const receptor = resolverReceptor(original, consulta)
  const asociado = comprobanteAsociado(original, consulta, opciones.cuitEmisor)

  if (!consulta.moneda || !esNumero(consulta.cotizacion) || consulta.cotizacion <= 0) {
    throw negocio("ARCA no informó la moneda o la cotización de la factura.")
  }

  // Factura C no discrimina IVA: ni array `Iva` ni alícuota (ARCA rechaza una C
  // que lo traiga). Factura B: el `Iva[]` guardado al emitir si lo tiene; si no,
  // una sola alícuota, la de la factura.
  const desglose = original.tipo === "B" ? leerDesgloseGuardado(original.ivaDesglose, importes) : null
  const alicuota = desglose
    ? desglose[0].alicuota
    : original.tipo === "B"
      ? resolverAlicuota(original.detalle, importes.neto, importes.iva)
      : 0
  const iva = desglose
    ? desglose.map((g) => ({ Id: ALICUOTA_ID[g.alicuota], BaseImp: g.neto, Importe: g.iva }))
    : original.tipo === "B"
      ? [{ Id: ALICUOTA_ID[alicuota], BaseImp: importes.neto, Importe: importes.iva }]
      : undefined

  const voucher: INextVoucher = {
    CantReg: 1,
    PtoVta: opciones.puntoVenta,
    CbteTipo: CBTE_TIPO_NOTA_CREDITO[original.tipo],
    Concepto: CONCEPTO_PRODUCTOS,
    DocTipo: receptor.docTipo,
    DocNro: receptor.docNro,
    CbteFch: fechaDeHoy(opciones.now),
    ImpTotal: importes.total,
    ImpTotConc: 0,
    ImpNeto: importes.neto,
    ImpOpEx: 0,
    ImpIVA: importes.iva,
    ImpTrib: 0,
    MonId: consulta.moneda,
    MonCotiz: consulta.cotizacion,
    CondicionIVAReceptorId: receptor.condicionIva,
    CbtesAsoc: [asociado],
    ...(iva ? { Iva: iva } : {}),
  }

  // Segunda red: el SDK valida lo que sí conoce (sumas del array `Iva`, total).
  // Si algo se le escapó a las reglas de arriba, falla ACÁ —antes de grabar
  // nada— y no dentro de `createVoucher`, donde un fallo se leería como "ARCA
  // pudo haberla emitido". El número es un placeholder: solo se valida la forma.
  try {
    Voucher.create({ ...voucher, CbteDesde: 1, CbteHasta: 1 })
  } catch (e) {
    throw negocio(`No se pudo armar la nota de crédito: ${e instanceof Error ? e.message : String(e)}`)
  }

  return {
    voucher,
    detalle: detalleNotaCredito(original.detalle, {
      tipo: original.tipo,
      numero: original.numero,
      impTotal: importes.total,
      alicuota,
      ...(desglose ? { desglose } : {}),
    }),
  }
}
