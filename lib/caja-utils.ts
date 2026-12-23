import { supabaseAdmin } from "@/lib/supabase"
import { OBS_ESPEJO_SENA, OBS_COBRO_SENA } from "@/lib/caja-observaciones"
import { isMissingColumnError } from "@/lib/db-errors"
import { round2 } from "@/lib/ventas/totales"
import { traerTodas } from "@/lib/supabase-paginar"

/**
 * Quien escribio una fila de movimientos_caja (columna `origen`, mig 335).
 * MANUAL = el usuario desde caja; el resto son filas automaticas.
 */
export type OrigenMovimientoCaja =
  | "MANUAL"
  | "DEVOLUCION"
  | "NOTA_CREDITO"
  | "RECURRENTE"
  | "COGS"

/**
 * Origenes que NO se pueden borrar desde caja: borrar el egreso de una
 * devolucion / nota de credito deja el reembolso registrado pero saca la salida
 * de efectivo, y el arqueo muestra un sobrante fantasma. RECURRENTE queda
 * fuera a proposito: cancelar un gasto materializado no desincroniza nada.
 */
export const ORIGENES_NO_ELIMINABLES: readonly OrigenMovimientoCaja[] = [
  "DEVOLUCION",
  "NOTA_CREDITO",
  "COGS",
]

export function esOrigenNoEliminable(origen: string | null | undefined): boolean {
  return ORIGENES_NO_ELIMINABLES.includes(origen as OrigenMovimientoCaja)
}

/**
 * true si el error de PostgREST/Postgres es "falta la columna origen": la
 * migracion 335 todavia no se aplico. Solo ese caso justifica reintentar sin
 * la columna; cualquier otro error es real.
 */
export function esErrorColumnaOrigen(error: unknown): boolean {
  if (!isMissingColumnError(error)) return false
  const msg = String((error as { message?: unknown }).message ?? "").toLowerCase()
  return msg.includes("origen")
}

/** Copia del payload sin la columna `origen` (fallback pre-migracion 335). */
export function sinOrigen<T extends { origen?: unknown }>(payload: T): Omit<T, "origen"> {
  const { origen: _origen, ...resto } = payload
  return resto
}

/**
 * Deduce el origen de una fila a partir de su concepto. Es el respaldo para
 * cuando la columna `origen` no existe (mig 335 sin aplicar). Debe coincidir
 * con el backfill de la migracion: un "Retiro de socio" tambien tiene
 * afecta_rentabilidad=false y sigue siendo MANUAL.
 */
export function origenPorConcepto(row: {
  tipo?: string | null
  afecta_rentabilidad?: boolean | null
  es_recurrente?: boolean | null
  concepto?: string | null
}): OrigenMovimientoCaja {
  if (row.es_recurrente === true) return "RECURRENTE"
  if (row.tipo !== "EGRESO" || row.afecta_rentabilidad !== false) return "MANUAL"
  const concepto = typeof row.concepto === "string" ? row.concepto.trim() : ""
  if (/^devoluci[oó]n\s/i.test(concepto)) return "DEVOLUCION"
  if (/^nota de cr[eé]dito\s/i.test(concepto)) return "NOTA_CREDITO"
  if (/^costo de mercader/i.test(concepto)) return "COGS"
  return "MANUAL"
}

/** Origen de la fila: la columna si existe, si no el deducido por concepto. */
export function resolverOrigen(row: {
  origen?: string | null
  tipo?: string | null
  afecta_rentabilidad?: boolean | null
  es_recurrente?: boolean | null
  concepto?: string | null
}): OrigenMovimientoCaja {
  if (typeof row.origen === "string" && row.origen) return row.origen as OrigenMovimientoCaja
  return origenPorConcepto(row)
}

/**
 * Registra un EGRESO de caja por un reembolso en EFECTIVO (devolución de venta o
 * nota de crédito). El efectivo sale del cajón; sin este movimiento el arqueo
 * del día queda con un faltante fantasma. Solo aplica a EFECTIVO (transferencia/
 * tarjeta no son caja física; el reembolso a cuenta corriente se maneja aparte).
 * `afecta_rentabilidad=false`: es un movimiento de caja, no un gasto operativo
 * del P&L (la reversión de ingreso va por notas de crédito). Best-effort: un
 * fallo se loguea, no rompe la operación ya registrada.
 */
export async function registrarEgresoCajaEfectivo(opts: {
  organizationId: string
  userId: string
  sucursalId: string | null
  monto: number
  metodoPago?: string | null
  concepto: string
  observaciones?: string
  /** Obligatorio: es lo que impide borrar este egreso desde caja. */
  origen: "DEVOLUCION" | "NOTA_CREDITO"
}): Promise<void> {
  if (opts.metodoPago !== "EFECTIVO" || !opts.monto || opts.monto <= 0) return

  let sesionQuery = supabaseAdmin
    .from("sesiones_caja")
    .select("id")
    .eq("organization_id", opts.organizationId)
    .eq("estado", "ABIERTA")
  if (opts.sucursalId) sesionQuery = sesionQuery.eq("sucursal_id", opts.sucursalId)
  const { data: sesion } = await sesionQuery.maybeSingle()

  const payload = {
    organization_id: opts.organizationId,
    sesion_caja_id: sesion?.id || null,
    tipo: "EGRESO",
    monto: opts.monto,
    metodo_pago: "EFECTIVO",
    concepto: opts.concepto,
    observaciones: opts.observaciones ?? null,
    usuario_id: opts.userId,
    afecta_rentabilidad: false,
    sucursal_id: opts.sucursalId,
    origen: opts.origen,
  }
  let { error } = await supabaseAdmin.from("movimientos_caja").insert(payload)
  // Mig 335 sin aplicar: PostgREST rechaza el payload entero (PGRST204) y, como
  // esto es best-effort, el egreso del reembolso se perderia en silencio.
  if (error && esErrorColumnaOrigen(error)) {
    ;({ error } = await supabaseAdmin.from("movimientos_caja").insert(sinOrigen(payload)))
  }
  if (error) console.error("Error registrando egreso de caja (efectivo):", error)
}

/** Tabla de la que sale cada movimiento unificado de la caja. */
export type FuenteMovimiento =
  | "cobros_orden"
  | "pagos_parciales"
  | "pagos_venta"
  | "cuenta_corriente"
  | "movimientos_caja"

export interface MovimientoUnificado {
  /** id de la fila en `fuente`: permite corregir el registro original. */
  id: string
  fuente: FuenteMovimiento
  tipo: string
  monto: number
  metodoPago: string
  fecha: string
  referencia: string
  referenciaId: string
  referenciaNumero?: string | null
  observaciones: string | null
  /** Número de operación del pago (transferencia, MercadoPago). Solo fuentes de pago. */
  numeroReferencia?: string | null
  esEgreso?: boolean
  /**
   * Reversa de una venta o un cobro anulado, asentada el día de la anulación.
   * No es un registro propio: `id` lleva el sufijo ":anulacion" y no se corrige.
   */
  esAnulacion?: boolean
  costoFinancieroMonto?: number | null
  costoFinancieroPorcentaje?: number | null
}

interface FetchMovimientosOptions {
  metodoPago?: string
  tipo?: string
}

/**
 * Identifica el egreso automático de COGS que `crear_venta_atomica` inserta en
 * `movimientos_caja` por cada venta (concepto "Costo de mercadería - Venta #N",
 * EGRESO/EFECTIVO, afecta_rentabilidad=false).
 *
 * Ese registro es contable (lo consume rentabilidad vía snapshots, no esta tabla)
 * y NO representa efectivo que salió del cajón. Debe excluirse del arqueo de caja
 * para no generar un "sobrante" fantasma igual al COGS del día.
 *
 * La firma es específica a propósito: un "Retiro de socio" también tiene
 * afecta_rentabilidad=false pero SÍ es efectivo real, por lo que no debe matchear.
 */
export function esMovimientoCogsAutomatico(row: {
  tipo?: string | null
  afecta_rentabilidad?: boolean | null
  concepto?: string | null
}): boolean {
  return (
    row.tipo === "EGRESO" &&
    row.afecta_rentabilidad === false &&
    typeof row.concepto === "string" &&
    /^costo de mercader/i.test(row.concepto.trim())
  )
}

export { OBS_ESPEJO_SENA, OBS_COBRO_SENA }

/** Ids por consulta en los `.in()` del arqueo: miles de ids no entran en la URL. */
const IDS_POR_CONSULTA = 200

/**
 * Lee una fuente del arqueo completa, de a páginas, y lanza si la consulta
 * falla. Antes cada fuente se leía una sola vez (PostgREST corta en 1000 filas
 * sin avisar) y un error se tomaba como "sin movimientos": el arqueo salía con
 * plata de menos y un cierre de caja guardaba ese total parcial.
 *
 * `armar` devuelve la consulta ya filtrada y ordenada; acá se le agrega `id`
 * como desempate para que las páginas sean estables.
 */
async function leerFuente<T = any>(fuente: string, armar: () => any): Promise<T[]> {
  const { data, error } = await traerTodas<T>(() => armar().order("id", { ascending: true }))
  if (error) {
    const detalle = (error as { message?: string })?.message ?? String(error)
    throw new Error(`Arqueo: no se pudo leer ${fuente}: ${detalle}`)
  }
  return data
}

/**
 * Saca de los pagos de remitos la copia de la seña cuando la orden ya tiene la
 * seña como cobro_orden: es la misma plata, y el arqueo la contaba dos veces
 * (al ingreso como cobro y el día del remito como pago). Si la orden no tiene
 * ese cobro (p. ej. la seña vino de una cotización convertida), la copia es el
 * único registro y se mantiene.
 */
async function sinEspejoDeSena<T extends { observaciones?: string | null; facturas?: unknown }>(
  pagos: T[],
): Promise<T[]> {
  const ordenDe = (p: T): string | null => {
    const f = p.facturas as { orden_id?: string | null } | { orden_id?: string | null }[] | null | undefined
    const factura = Array.isArray(f) ? f[0] : f
    return factura?.orden_id ?? null
  }
  const espejos = pagos.filter((p) => p.observaciones === OBS_ESPEJO_SENA && ordenDe(p))
  if (espejos.length === 0) return pagos

  const ordenIds = Array.from(new Set(espejos.map((p) => ordenDe(p)!)))
  const conCobro = new Set<string>()
  for (let i = 0; i < ordenIds.length; i += IDS_POR_CONSULTA) {
    const tramo = ordenIds.slice(i, i + IDS_POR_CONSULTA)
    const { data: cobrosSena, error } = await traerTodas<{ orden_id: string }>(() =>
      supabaseAdmin
        .from("cobros_orden")
        .select("orden_id")
        .in("orden_id", tramo)
        .eq("observaciones", OBS_COBRO_SENA)
        .order("id", { ascending: true })
    )
    // Sin poder confirmar el cobro no se descarta nada: mejor un duplicado
    // visible que esconder plata que sí entró.
    if (error) return pagos
    for (const c of cobrosSena) conCobro.add(c.orden_id)
  }

  return pagos.filter((p) => !(p.observaciones === OBS_ESPEJO_SENA && conCobro.has(ordenDe(p) ?? "")))
}

/**
 * Obtiene todos los movimientos de caja de un día, unificando las 5 fuentes:
 * cobros_orden, pagos_parciales, pagos_venta, cuenta_corriente, movimientos_caja
 */
export async function fetchMovimientosDia(
  organizationId: string,
  fechaDesde: string,
  fechaHasta: string,
  filters?: FetchMovimientosOptions,
  sucursalId?: string | null,
) {
  // 1. Cobros de órdenes. Los anulados se cuentan igual el día en que entraron:
  //    la plata entró. La anulación sale como egreso el día en que se anuló
  //    (ver 1b). Excluirlos reescribía el arqueo de un día ya cerrado y dejaba
  //    sin registrar la devolución en la caja del día de la anulación.
  const cobrosOrdenes = await leerFuente("cobros de órdenes", () => {
    let cobrosQuery = supabaseAdmin
      .from("cobros_orden")
      .select("id, monto, metodo_pago, created_at, orden_id, observaciones, numero_referencia, costo_financiero_porcentaje, costo_financiero_monto, ordenes_servicio:orden_id!inner(numero_orden, sucursal_id)")
      .eq("organization_id", organizationId)
      .gte("created_at", fechaDesde)
      .lte("created_at", fechaHasta)
      .order("created_at", { ascending: false })
    if (sucursalId) {
      cobrosQuery = cobrosQuery.eq("ordenes_servicio.sucursal_id", sucursalId)
    }
    return cobrosQuery
  })

  // 1b. Cobros anulados DENTRO del rango (por fecha de anulación): egreso.
  const cobrosAnulados = await leerFuente("cobros anulados", () => {
    let cobrosAnuladosQuery = supabaseAdmin
      .from("cobros_orden")
      .select("id, monto, metodo_pago, anulado_at, orden_id, anulado_motivo, ordenes_servicio:orden_id!inner(numero_orden, sucursal_id)")
      .eq("organization_id", organizationId)
      .eq("anulado", true)
      .gte("anulado_at", fechaDesde)
      .lte("anulado_at", fechaHasta)
    if (sucursalId) {
      cobrosAnuladosQuery = cobrosAnuladosQuery.eq("ordenes_servicio.sucursal_id", sucursalId)
    }
    return cobrosAnuladosQuery
  })

  // 2. Pagos de facturas (excluir facturas ANULADAS — su pago no es ingreso real
  //    de caja, igual que los cobros anulados de source 1).
  const pagosFacturasRaw = await leerFuente("pagos de remitos", () => {
    let pagosFacturasQuery = supabaseAdmin
      .from("pagos_parciales")
      .select(`
        id, monto, metodo_pago, fecha, factura_id, observaciones, numero_referencia,
        costo_financiero_porcentaje, costo_financiero_monto,
        facturas!inner(
          id, orden_id, numero_factura, estado_pago,
          ordenes_servicio!inner(organization_id, numero_orden, sucursal_id)
        )
      `)
      .eq("facturas.ordenes_servicio.organization_id", organizationId)
      .neq("facturas.estado_pago", "ANULADA")
      .gte("fecha", fechaDesde)
      .lte("fecha", fechaHasta)
      .order("fecha", { ascending: false })
    if (sucursalId) {
      pagosFacturasQuery = pagosFacturasQuery.eq("facturas.ordenes_servicio.sucursal_id", sucursalId)
    }
    return pagosFacturasQuery
  })
  const pagosFacturas = await sinEspejoDeSena<any>(pagosFacturasRaw)

  // 3. Pagos de ventas, anuladas incluidas: el día de la venta la plata entró.
  //    La devolución sale como egreso el día de la anulación (3b). Antes se
  //    excluían y el arqueo de días pasados cambiaba al anular; la caja del día
  //    de la anulación no mostraba la salida del efectivo devuelto.
  const pagosVentas = await leerFuente("pagos de ventas", () => {
    let pagosVentasQuery = supabaseAdmin
      .from("pagos_venta")
      .select(`
        id, monto, metodo_pago, fecha, venta_id, observaciones, numero_referencia,
        costo_financiero_porcentaje, costo_financiero_monto,
        ventas!inner(organization_id, numero_venta, estado, sucursal_id)
      `)
      .eq("ventas.organization_id", organizationId)
      .gte("fecha", fechaDesde)
      .lte("fecha", fechaHasta)
      .order("fecha", { ascending: false })
    if (sucursalId) {
      pagosVentasQuery = pagosVentasQuery.eq("ventas.sucursal_id", sucursalId)
    }
    return pagosVentasQuery
  })

  // 3b. Pagos de ventas anuladas DENTRO del rango (por fecha_anulacion): egreso.
  const anulacionesVenta = await leerFuente("ventas anuladas", () => {
    let anulacionesVentaQuery = supabaseAdmin
      .from("pagos_venta")
      .select(`
        id, monto, metodo_pago, venta_id,
        ventas!inner(organization_id, numero_venta, estado, sucursal_id, fecha_anulacion)
      `)
      .eq("ventas.organization_id", organizationId)
      .eq("ventas.estado", "ANULADA")
      .gte("ventas.fecha_anulacion", fechaDesde)
      .lte("ventas.fecha_anulacion", fechaHasta)
    if (sucursalId) {
      anulacionesVentaQuery = anulacionesVentaQuery.eq("ventas.sucursal_id", sucursalId)
    }
    return anulacionesVentaQuery
  })

  // 4. Depósitos cuenta corriente
  // cuenta_corriente.sucursal_id (mig 238) permite el arqueo por sucursal: cada
  // depósito queda atribuido a la sucursal donde se registró. Sin sucursalId se
  // incluyen todos los depósitos de la org, como antes.
  const depositosData = await leerFuente("depósitos a cuenta", () => {
    let depositosQuery = supabaseAdmin
      .from("cuenta_corriente")
      .select("id, monto, metodo_pago, created_at, observaciones, cliente_id")
      .eq("organization_id", organizationId)
      .eq("tipo", "DEPOSITO")
      .gte("created_at", fechaDesde)
      .lte("created_at", fechaHasta)
      .order("created_at", { ascending: false })
    if (sucursalId) {
      depositosQuery = depositosQuery.eq("sucursal_id", sucursalId)
    }
    return depositosQuery
  })

  // 5. Movimientos manuales de caja
  const movimientosManuales = await leerFuente("movimientos manuales", () => {
    let movimientosQuery = supabaseAdmin
      .from("movimientos_caja")
      .select("id, tipo, monto, metodo_pago, concepto, observaciones, fecha, afecta_rentabilidad")
      .eq("organization_id", organizationId)
      .gte("fecha", fechaDesde)
      .lte("fecha", fechaHasta)
      .order("fecha", { ascending: false })
    if (sucursalId) {
      movimientosQuery = movimientosQuery.eq("sucursal_id", sucursalId)
    }
    return movimientosQuery
  })

  // Construir lista unificada
  const movimientos: MovimientoUnificado[] = []

  for (const c of cobrosOrdenes) {
    const ordenNum = (c as any).ordenes_servicio?.numero_orden
    movimientos.push({
      id: c.id,
      fuente: "cobros_orden",
      tipo: "COBRO_ORDEN",
      monto: parseFloat(c.monto),
      metodoPago: c.metodo_pago,
      fecha: c.created_at,
      referencia: "Orden",
      referenciaId: c.orden_id,
      referenciaNumero: ordenNum ? `ORD-${String(ordenNum).padStart(4, "0")}` : null,
      observaciones: c.observaciones,
      numeroReferencia: c.numero_referencia ?? null,
      costoFinancieroMonto: c.costo_financiero_monto ? parseFloat(c.costo_financiero_monto) : null,
      costoFinancieroPorcentaje: c.costo_financiero_porcentaje ? parseFloat(c.costo_financiero_porcentaje) : null,
    })
  }

  for (const c of cobrosAnulados) {
    const ordenNum = (c as any).ordenes_servicio?.numero_orden
    movimientos.push({
      id: `${c.id}:anulacion`,
      fuente: "cobros_orden",
      tipo: "ANULACION_COBRO",
      monto: parseFloat(c.monto),
      metodoPago: c.metodo_pago,
      fecha: c.anulado_at,
      referencia: "Orden",
      referenciaId: c.orden_id,
      referenciaNumero: ordenNum ? `ORD-${String(ordenNum).padStart(4, "0")}` : null,
      observaciones: c.anulado_motivo ?? null,
      esEgreso: true,
      esAnulacion: true,
    })
  }

  for (const p of pagosFacturas) {
    const factura = (p as any).facturas
    const numFactura = factura?.numero_factura
    const numOrden = factura?.ordenes_servicio?.numero_orden
    movimientos.push({
      id: p.id,
      fuente: "pagos_parciales",
      tipo: "PAGO_FACTURA",
      monto: parseFloat(p.monto),
      metodoPago: p.metodo_pago,
      fecha: p.fecha,
      referencia: "Remito",
      referenciaId: p.factura_id,
      referenciaNumero: numFactura || (numOrden ? `ORD-${String(numOrden).padStart(4, "0")}` : null),
      observaciones: p.observaciones,
      numeroReferencia: p.numero_referencia ?? null,
      costoFinancieroMonto: p.costo_financiero_monto ? parseFloat(p.costo_financiero_monto) : null,
      costoFinancieroPorcentaje: p.costo_financiero_porcentaje ? parseFloat(p.costo_financiero_porcentaje) : null,
    })
  }

  for (const p of pagosVentas) {
    const numVenta = (p as any).ventas?.numero_venta
    movimientos.push({
      id: p.id,
      fuente: "pagos_venta",
      tipo: "PAGO_VENTA",
      monto: parseFloat(p.monto),
      metodoPago: p.metodo_pago,
      fecha: p.fecha,
      referencia: "Venta",
      referenciaId: p.venta_id,
      referenciaNumero: numVenta ? `V-${String(numVenta).padStart(4, "0")}` : null,
      observaciones: p.observaciones,
      numeroReferencia: p.numero_referencia ?? null,
      costoFinancieroMonto: p.costo_financiero_monto ? parseFloat(p.costo_financiero_monto) : null,
      costoFinancieroPorcentaje: p.costo_financiero_porcentaje ? parseFloat(p.costo_financiero_porcentaje) : null,
    })
  }

  for (const p of anulacionesVenta) {
    const venta = (p as any).ventas
    const numVenta = venta?.numero_venta
    movimientos.push({
      id: `${p.id}:anulacion`,
      fuente: "pagos_venta",
      tipo: "ANULACION_VENTA",
      monto: parseFloat(p.monto),
      metodoPago: p.metodo_pago,
      fecha: venta?.fecha_anulacion,
      referencia: "Venta",
      referenciaId: p.venta_id,
      referenciaNumero: numVenta ? `V-${String(numVenta).padStart(4, "0")}` : null,
      observaciones: null,
      esEgreso: true,
      esAnulacion: true,
    })
  }

  for (const d of depositosData) {
    movimientos.push({
      id: d.id,
      fuente: "cuenta_corriente",
      tipo: "DEPOSITO_CUENTA",
      monto: parseFloat(d.monto),
      metodoPago: d.metodo_pago,
      fecha: d.created_at,
      referencia: "Depósito a cuenta",
      referenciaId: d.cliente_id,
      observaciones: d.observaciones,
    })
  }

  for (const m of movimientosManuales) {
    // El egreso automático de COGS no es efectivo real: se excluye del arqueo.
    if (esMovimientoCogsAutomatico(m)) continue
    movimientos.push({
      id: m.id,
      fuente: "movimientos_caja",
      tipo: m.tipo === "INGRESO" ? "INGRESO_MANUAL" : "EGRESO_MANUAL",
      monto: parseFloat(m.monto),
      metodoPago: m.metodo_pago,
      fecha: m.fecha,
      referencia: m.concepto,
      referenciaId: m.id,
      observaciones: m.observaciones,
      esEgreso: m.tipo === "EGRESO",
    })
  }

  // Aplicar filtros
  let filtrados = movimientos
  if (filters?.metodoPago) {
    filtrados = filtrados.filter((m) => m.metodoPago === filters.metodoPago)
  }
  if (filters?.tipo) {
    filtrados = filtrados.filter((m) => m.tipo === filters.tipo)
  }

  // Ordenar por fecha desc
  filtrados.sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime())

  return filtrados
}

/**
 * Calcula totales a partir de una lista de movimientos unificados
 */
export interface TipoDetalle {
  count: number
  total: number
  items: Array<{ referenciaId: string; referenciaNumero?: string | null; monto: number }>
}

/**
 * Pagar con cuenta corriente no mueve plata: ya entró con el depósito. Va en
 * `porMetodo` y `porTipo`, pero no en los totales, que la contaban dos veces.
 */
export function computeTotales(movimientos: MovimientoUnificado[]) {
  const porMetodo: Record<string, number> = {}
  const porTipo: Record<string, TipoDetalle> = {}
  let totalIngresos = 0
  let totalEgresos = 0
  let totalIngresosEfectivo = 0
  let totalEgresosEfectivo = 0
  let totalCostosFinancieros = 0

  for (const m of movimientos) {
    const montoConSigno = m.esEgreso ? -m.monto : m.monto
    porMetodo[m.metodoPago] = (porMetodo[m.metodoPago] || 0) + montoConSigno

    if (!porTipo[m.tipo]) porTipo[m.tipo] = { count: 0, total: 0, items: [] }
    porTipo[m.tipo].count++
    porTipo[m.tipo].total += m.monto
    porTipo[m.tipo].items.push({
      referenciaId: m.referenciaId,
      referenciaNumero: m.referenciaNumero,
      monto: m.monto,
    })

    const mueveCaja = m.metodoPago !== "CUENTA_CORRIENTE"
    if (m.esEgreso) {
      if (mueveCaja) totalEgresos += m.monto
      if (m.metodoPago === "EFECTIVO") totalEgresosEfectivo += m.monto
    } else {
      if (mueveCaja) totalIngresos += m.monto
      if (m.metodoPago === "EFECTIVO") totalIngresosEfectivo += m.monto
    }

    // Acumular costos financieros
    if (m.costoFinancieroMonto && m.costoFinancieroMonto > 0) {
      totalCostosFinancieros += m.costoFinancieroMonto
    }
  }

  // Las sumas de floats arrastran ruido binario (0.1 + 0.2 = 0.30000000000000004).
  // Redondeamos a centavos para que el arqueo compare montos reales: sin esto
  // una caja cuadrada se ve como "Faltante $ 0,00".
  for (const metodo of Object.keys(porMetodo)) porMetodo[metodo] = round2(porMetodo[metodo])
  for (const tipo of Object.keys(porTipo)) porTipo[tipo].total = round2(porTipo[tipo].total)
  totalIngresos = round2(totalIngresos)
  totalEgresos = round2(totalEgresos)
  totalIngresosEfectivo = round2(totalIngresosEfectivo)
  totalEgresosEfectivo = round2(totalEgresosEfectivo)
  totalCostosFinancieros = round2(totalCostosFinancieros)

  const totalDia = round2(totalIngresos - totalEgresos)
  const ingresoReal = round2(totalDia - totalCostosFinancieros)

  return {
    totalDia,
    porMetodo,
    porTipo,
    totalIngresos,
    totalEgresos,
    totalIngresosEfectivo,
    totalEgresosEfectivo,
    totalCostosFinancieros,
    ingresoReal,
  }
}
