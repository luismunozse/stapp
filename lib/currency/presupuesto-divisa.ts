/**
 * Multimoneda S7: presupuestos con líneas en divisa. Cálculo puro, sin imports de servidor: lo
 * usan el formulario y las rutas de /api/cotizaciones.
 *
 * Los montos de siempre quedan en moneda local; la divisa vive en la foto de origen de la línea
 * (moneda_origen, precio_origen, tipo_cambio). Un presupuesto tiene una sola cotización.
 */
import { round2 } from "@/lib/ventas/totales"
import { convertirALocal, unidadRedondeo, type MonedaExtranjera } from "./convert"
import type { ConfigMoneda } from "./config-moneda"
import { mensajeNoVendible, type MotivoNoVendible } from "./venta-divisa"

/** Las columnas de monto por línea son NUMERIC(10,2). */
const MAX_PRECIO_LOCAL = 1e8

export interface LineaPedidaPresupuesto {
  descripcion: string
  inventarioId?: string | null
  servicioId?: string | null
  /** undefined = el cliente no dijo nada; null = moneda local, explícito. */
  moneda?: MonedaExtranjera | null
  precioOrigen?: number | null
}

/** Fila guardada de items_cotizacion, solo lo que decide la moneda de la línea. */
export interface FilaGuardada {
  inventario_id?: string | null
  servicio_id?: string | null
  precio_unitario?: number | string | null
  costo_unitario?: number | string | null
  moneda_origen?: string | null
  precio_origen?: number | string | null
  tipo_cambio?: number | string | null
}

export interface ItemCatalogoPresupuesto {
  nombre: string
  moneda: MonedaExtranjera | null
  /** Precio de compra en la moneda del ítem (solo inventario). */
  precioCompra?: number | null
}

export interface CotizacionDocumento {
  tipoCambio: number
  fuente: string
  /** ISO. null = la que ya tenía el presupuesto (no se toca su fecha). */
  en: string | null
}

export interface LineaDivisaPresupuesto {
  moneda: MonedaExtranjera
  precioOrigen: number
  precioLocal: number
  /** undefined = la línea no tiene producto del inventario: vale el costo que resuelva la ruta. */
  costoLocal: number | null | undefined
}

export type CodigoRechazo = "ITEM_EN_DIVISA" | "PRECIO_ORIGEN" | "DIVISAS_MEZCLADAS"

export type ResultadoPresupuestoDivisa =
  | { ok: true; lineas: Array<LineaDivisaPresupuesto | null> }
  | { ok: false; status: 400 | 409; code: CodigoRechazo; motivo?: MotivoNoVendible; error: string }

const comoMoneda = (m: string | null | undefined): MonedaExtranjera | null => (m === "USD" || m === "EUR" ? m : null)
const comoNumero = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * Decide la moneda de cada línea y la convierte. Devuelve null por cada línea en moneda local
 * (que sigue el camino de siempre).
 *
 * - Línea guardada con el mismo vínculo: conserva su moneda. En divisa, si no cambió el precio de
 *   origen, conserva también el importe local guardado. Una local sigue local aunque su producto
 *   hoy tenga precio en divisa, salvo que el pedido la traiga de nuevo en divisa.
 * - Línea nueva: con producto o servicio, manda la moneda del catálogo; sin vínculo, la del pedido.
 *
 * `cotizacion` es la del presupuesto (o la de hoy si no tenía líneas en divisa); null = no hay.
 */
export function resolverLineasPresupuesto(params: {
  lineas: LineaPedidaPresupuesto[]
  /** Fila guardada que corresponde a cada línea (misma posición), o undefined si es nueva. */
  guardadas?: Array<FilaGuardada | undefined>
  inventario: Map<string, ItemCatalogoPresupuesto>
  servicios: Map<string, ItemCatalogoPresupuesto>
  config: ConfigMoneda
  cotizacion: CotizacionDocumento | null
}): ResultadoPresupuestoDivisa {
  const { inventario, servicios, config, cotizacion } = params
  const unidad = unidadRedondeo(config.redondeoConversion, config.monedaLocal)
  const lineas: Array<LineaDivisaPresupuesto | null> = []

  for (const [i, l] of params.lineas.entries()) {
    const fila = params.guardadas?.[i]
    const inventarioId = l.inventarioId || null
    const servicioId = l.servicioId || null
    const vinculada = !!inventarioId || !!servicioId
    const mismoVinculo =
      !!fila &&
      (fila.inventario_id ?? null) === inventarioId &&
      (l.servicioId === undefined || (fila.servicio_id ?? null) === servicioId)
    const pedida = l.moneda ?? null
    const guardada = mismoVinculo ? comoMoneda(fila?.moneda_origen) : null
    const pedidoOrigen = comoNumero(l.precioOrigen)
    const origenValido = pedidoOrigen !== null && pedidoOrigen > 0 ? round2(pedidoOrigen) : null

    // ── Línea que ya estaba en divisa ──
    if (guardada && !(l.moneda === null && !vinculada) && (pedida === null || pedida === guardada)) {
      const origenGuardado = comoNumero(fila?.precio_origen)
      const localGuardado = comoNumero(fila?.precio_unitario)
      const costoGuardado = inventarioId ? comoNumero(fila?.costo_unitario) : undefined
      const origen = origenValido ?? origenGuardado
      if (origen === null) return faltaOrigen(l.descripcion, guardada)
      if (origen === origenGuardado && localGuardado !== null) {
        lineas.push({ moneda: guardada, precioOrigen: origen, precioLocal: localGuardado, costoLocal: costoGuardado })
        continue
      }
      const motivo = motivoPara(guardada, config, cotizacion)
      if (motivo || !cotizacion) return rechazo(motivo ?? "SIN_COTIZACION", l.descripcion, guardada)
      const precioLocal = convertirALocal(origen, cotizacion.tipoCambio, unidad)
      const fuera = fueraDeRango(precioLocal, l.descripcion)
      if (fuera) return fuera
      lineas.push({ moneda: guardada, precioOrigen: origen, precioLocal, costoLocal: costoGuardado })
      continue
    }

    // ── Línea guardada en moneda local, sin pedido de divisa ──
    if (mismoVinculo && !fila?.moneda_origen && pedida === null) {
      lineas.push(null)
      continue
    }

    // ── Línea nueva, o que cambió de producto o de moneda ──
    const item = inventarioId ? inventario.get(inventarioId) : servicioId ? servicios.get(servicioId) : undefined
    const moneda = vinculada ? (item?.moneda ?? null) : pedida
    if (!moneda) {
      lineas.push(null)
      continue
    }
    const nombre = item?.nombre ?? l.descripcion
    const motivo = motivoPara(moneda, config, cotizacion)
    if (motivo || !cotizacion) return rechazo(motivo ?? "SIN_COTIZACION", nombre, moneda)
    // Sin precio en la divisa no se adivina: puede venir de una pantalla vieja, con el número crudo
    // del catálogo o con un precio local cargado a mano.
    if (origenValido === null) return faltaOrigen(nombre, moneda)
    const precioLocal = convertirALocal(origenValido, cotizacion.tipoCambio, unidad)
    const fuera = fueraDeRango(precioLocal, nombre)
    if (fuera) return fuera
    const compra = comoNumero(item?.precioCompra)
    lineas.push({
      moneda,
      precioOrigen: origenValido,
      precioLocal,
      costoLocal: inventarioId
        ? compra !== null && compra >= 0 ? convertirALocal(round2(compra), cotizacion.tipoCambio, unidad) : null
        : undefined,
    })
  }

  const monedas = new Set(lineas.flatMap((l) => (l ? [l.moneda] : [])))
  if (monedas.size > 1) {
    return {
      ok: false,
      status: 409,
      code: "DIVISAS_MEZCLADAS",
      error: "Un presupuesto usa una sola divisa: tiene líneas en USD y en EUR.",
    }
  }
  return { ok: true, lineas }
}

function motivoPara(moneda: MonedaExtranjera, config: ConfigMoneda, cotizacion: CotizacionDocumento | null): MotivoNoVendible | null {
  if (!config.habilitada) return "DESHABILITADA"
  if (moneda !== config.monedaExtranjera) return "OTRA_DIVISA"
  return cotizacion ? null : "SIN_COTIZACION"
}

function rechazo(motivo: MotivoNoVendible, nombre: string, moneda: MonedaExtranjera): ResultadoPresupuestoDivisa {
  return { ok: false, status: 409, code: "ITEM_EN_DIVISA", motivo, error: mensajeNoVendible(motivo, nombre, moneda) }
}

function faltaOrigen(nombre: string, moneda: MonedaExtranjera): ResultadoPresupuestoDivisa {
  return {
    ok: false,
    status: 409,
    code: "PRECIO_ORIGEN",
    error: `"${nombre}" tiene precio en ${moneda}: volvé a elegirlo del buscador para cargarlo con su precio en ${moneda}.`,
  }
}

function fueraDeRango(precioLocal: number, nombre: string): ResultadoPresupuestoDivisa | null {
  if (precioLocal > 0 && precioLocal < MAX_PRECIO_LOCAL) return null
  return {
    ok: false,
    status: 400,
    code: "PRECIO_ORIGEN",
    error:
      precioLocal > 0
        ? `El precio convertido de "${nombre}" es demasiado grande.`
        : `El precio de "${nombre}" queda en 0 al convertirlo a moneda local.`,
  }
}

/** Columnas de la foto de origen; vacío si la línea es local (la fila queda igual que siempre). */
export function columnasDivisa(linea: LineaDivisaPresupuesto | null | undefined, tipoCambio: number | null) {
  if (!linea || tipoCambio == null) return {}
  return { moneda_origen: linea.moneda, precio_origen: linea.precioOrigen, tipo_cambio: tipoCambio }
}

/** Foto de origen de una fila guardada, para copiarla tal cual (duplicar, revisar). */
export function fotoDivisa(item: FilaGuardada) {
  if (!item.moneda_origen) return {}
  return {
    moneda_origen: item.moneda_origen,
    precio_origen: item.precio_origen ?? null,
    tipo_cambio: item.tipo_cambio ?? null,
  }
}

/** Campos de una línea en divisa para la respuesta de la API; vacío si es local. */
export function camposDivisa(item: FilaGuardada) {
  if (!item.moneda_origen) return {}
  return {
    monedaOrigen: item.moneda_origen as MonedaExtranjera,
    precioOrigen: comoNumero(item.precio_origen),
    tipoCambio: comoNumero(item.tipo_cambio),
    servicioId: item.servicio_id ?? null,
  }
}

export interface LineaTotales {
  cantidad: number
  precioUnitario: number
  descuentoTipo?: string | null
  descuentoValor?: number | null
}

/** Total del presupuesto, con el mismo orden que las rutas: línea, descuento global, IVA. */
export function totalPresupuesto(
  lineas: LineaTotales[],
  doc: { descuentoGlobalTipo?: string | null; descuentoGlobalValor?: number | null; ivaPorcentaje?: number | null }
): number {
  const subtotal = lineas.reduce((s, l) => {
    const bruto = l.cantidad * l.precioUnitario
    const dv = Number(l.descuentoValor) || 0
    if (dv <= 0) return s + bruto
    return s + Math.max(0, l.descuentoTipo === "fijo" ? bruto - dv : bruto * (1 - dv / 100))
  }, 0)
  const dg = Number(doc.descuentoGlobalValor) || 0
  const descuento = dg <= 0 ? 0 : doc.descuentoGlobalTipo === "fijo" ? Math.min(dg, subtotal) : subtotal * (dg / 100)
  return round2((subtotal - descuento) * (1 + (Number(doc.ivaPorcentaje) || 0) / 100))
}

// ── Formulario ───────────────────────────────────────────────────────────────

/** Línea del formulario: `precioOrigen` es lo que se edita; `precioUnitario` se deriva. */
export interface LineaFormulario {
  precioUnitario: number
  moneda?: MonedaExtranjera | null
  precioOrigen?: number | null
  /** Importes con los que se cargó la línea; undefined si es nueva. */
  guardada?: { precioOrigen: number; precioUnitario: number }
}

/** Precio local de una línea del formulario. 0 si está en divisa y no se puede convertir. */
export function precioLocalDeLinea(l: LineaFormulario, tipoCambio: number | null, unidad: number): number {
  if (!l.moneda) return l.precioUnitario
  const origen = l.precioOrigen
  if (typeof origen !== "number" || !Number.isFinite(origen) || origen <= 0) return 0
  if (l.guardada && l.guardada.precioOrigen === origen) return l.guardada.precioUnitario
  return tipoCambio ? convertirALocal(origen, tipoCambio, unidad) : 0
}

// ── Documento ────────────────────────────────────────────────────────────────

/**
 * Divisa del presupuesto del que nació la orden, o null. Mismo criterio que
 * asegurar_tipo_cambio_orden (455): convertido en esta orden, vigente y con líneas en divisa.
 */
export function monedaDelPresupuestoOrigen(
  ordenId: string,
  presupuestos:
    | Array<{
        estado?: string | null
        deleted_at?: string | null
        reemplazada_por?: string | null
        convertida_a_orden_id?: string | null
        items_cotizacion?: Array<{ moneda_origen?: string | null }> | null
      }>
    | null
    | undefined
): MonedaExtranjera | null {
  for (const p of presupuestos ?? []) {
    if (p.convertida_a_orden_id !== ordenId || p.deleted_at || p.reemplazada_por || p.estado === "RECHAZADA") continue
    const linea = p.items_cotizacion?.find((i) => i.moneda_origen)
    if (linea) return comoMoneda(linea.moneda_origen)
  }
  return null
}

/** Cotización de un presupuesto tal como lo devuelve la API, o null si no tiene líneas en divisa. */
export function cotizacionDePresupuesto(p: {
  items?: Array<{ monedaOrigen?: MonedaExtranjera | null; tipoCambio?: number | null }> | null
}): { moneda: MonedaExtranjera; tipoCambio: number } | null {
  const linea = p.items?.find((i) => i.monedaOrigen && Number(i.tipoCambio) > 0)
  return linea?.monedaOrigen ? { moneda: linea.monedaOrigen, tipoCambio: Number(linea.tipoCambio) } : null
}

/** ¿Se ofrece "Cambiar cotización"? El servidor es el que manda (REQ-5.3). */
export function puedeRecotizar(p: {
  estado: string
  reemplazadaPor?: string | null
  ventaId?: string | null
  convertidaAOrdenId?: string | null
  items?: Array<{ monedaOrigen?: MonedaExtranjera | null; tipoCambio?: number | null }> | null
}): boolean {
  return (
    (p.estado === "BORRADOR" || p.estado === "ENVIADA") &&
    !p.reemplazadaPor &&
    !p.ventaId &&
    !p.convertidaAOrdenId &&
    cotizacionDePresupuesto(p) !== null
  )
}
