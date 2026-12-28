/**
 * Resolver un reclamo de VENTA por cambio o reintegro (migración 445).
 *
 * La plata y el stock se mueven adentro de una sola transacción de la base
 * (resolver_reclamo_venta_cambio / resolver_reclamo_venta_reintegro): acá solo
 * se leen las opciones, se llama a la función y se traducen sus errores.
 */
import { supabaseAdmin } from "@/lib/supabase"
import { createAuditLogger } from "@/lib/audit"
import { emitWebhookEvent } from "@/lib/webhooks/dispatcher"
import { despuesDeResponder } from "@/lib/despues-de-responder"
import { computeDevolucionMonto, conIvaDeVenta, type RefundSaleItem } from "@/lib/devolucion-refund"
import { ErrorReclamo } from "./errores"
import type { FilaVistaGarantia } from "./listado"
import type { CausaReclamo } from "./cobertura"
import type { MetodoReintegro, OpcionesResolucion, SerieOpcion, UnidadesGarantiaVenta } from "./resolucion"

const ESTADOS_SERIE_VENDIDA = ["VENDIDO", "GARANTIA_ACTIVA"]
const MAX_SERIES = 200

interface LineaVendida {
  itemId: string
  ventaId: string
  inventarioId: string | null
  vendidas: number
  devueltas: number
}

async function leerLinea(organizationId: string, garantia: Pick<FilaVistaGarantia, "id" | "venta_id">): Promise<LineaVendida> {
  const { data: gv, error } = await supabaseAdmin
    .from("garantias_venta")
    .select("item_venta_id, venta_id")
    .eq("id", garantia.id)
    .eq("organization_id", organizationId)
    .maybeSingle()
  if (error) throw error
  if (!gv) throw new ErrorReclamo(404, "GARANTIA_NO_ENCONTRADA", "Garantía no encontrada")
  const [itemR, devR] = await Promise.all([
    supabaseAdmin.from("items_venta").select("id, inventario_id, cantidad").eq("id", gv.item_venta_id).eq("venta_id", gv.venta_id).maybeSingle(),
    supabaseAdmin.from("items_devolucion").select("cantidad").eq("item_venta_id", gv.item_venta_id),
  ])
  if (itemR.error) throw itemR.error
  if (devR.error) throw devR.error
  if (!itemR.data) throw new ErrorReclamo(404, "GARANTIA_NO_ENCONTRADA", "No encontramos el producto de esa garantía")
  return {
    itemId: itemR.data.id as string,
    ventaId: gv.venta_id as string,
    inventarioId: (itemR.data.inventario_id as string | null) ?? null,
    vendidas: Number(itemR.data.cantidad) || 0,
    devueltas: (devR.data ?? []).reduce((s: number, d: { cantidad: unknown }) => s + (Number(d.cantidad) || 0), 0),
  }
}

async function seriesDeLinea(organizationId: string, linea: LineaVendida): Promise<SerieOpcion[]> {
  if (!linea.inventarioId) return []
  const { data, error } = await supabaseAdmin
    .from("inventario_series")
    .select("id, numero_serie")
    .eq("organization_id", organizationId)
    .eq("venta_id", linea.ventaId)
    .eq("inventario_id", linea.inventarioId)
    .in("estado", ESTADOS_SERIE_VENDIDA)
    .order("numero_serie", { ascending: true })
  if (error) throw error
  return ((data ?? []) as { id: string; numero_serie: string }[]).map((s) => ({ id: s.id, numero: s.numero_serie }))
}

/** Qué unidades de la línea se pueden reclamar: series, o cantidad si no lleva. */
export async function unidadesDeGarantiaVenta(
  organizationId: string,
  garantia: Pick<FilaVistaGarantia, "id" | "venta_id">
): Promise<UnidadesGarantiaVenta> {
  const linea = await leerLinea(organizationId, garantia)
  return { series: await seriesDeLinea(organizationId, linea), disponible: Math.max(linea.vendidas - linea.devueltas, 0) }
}

/** La unidad que se reclama, validada contra la línea vendida. */
export async function resolverUnidadReclamada(
  organizationId: string,
  garantia: Pick<FilaVistaGarantia, "id" | "venta_id">,
  pedido: { serieId?: string | null; cantidad?: number | null }
): Promise<{ serie_id: string | null; cantidad: number }> {
  const u = await unidadesDeGarantiaVenta(organizationId, garantia)
  if (u.disponible <= 0) {
    throw new ErrorReclamo(409, "UNIDAD_NO_DISPONIBLE", "El cliente ya devolvió todas las unidades de esa línea.")
  }
  if (u.series.length > 0) {
    if (!pedido.serieId) throw new ErrorReclamo(400, "SERIE_REQUERIDA", "Elegí el número de serie de la unidad que falló.")
    if (!u.series.some((s) => s.id === pedido.serieId)) {
      throw new ErrorReclamo(400, "SERIE_INVALIDA", "Ese número de serie no es de esta venta o ya se devolvió.")
    }
    return { serie_id: pedido.serieId, cantidad: 1 }
  }
  if (pedido.serieId) throw new ErrorReclamo(400, "SERIE_INVALIDA", "Este producto se vendió sin número de serie.")
  const cantidad = pedido.cantidad ?? 1
  if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > u.disponible) {
    throw new ErrorReclamo(400, "CANTIDAD_INVALIDA", `Indicá cuántas unidades fallaron: entre 1 y ${u.disponible}.`)
  }
  return { serie_id: null, cantidad }
}

type ReclamoConUnidad = { serie_id?: string | null; cantidad?: number | null }

/** Número de la serie reclamada (o null), acotado a la organización. */
export async function numeroSerieReclamada(organizationId: string, reclamo: ReclamoConUnidad): Promise<string | null> {
  if (!reclamo.serie_id) return null
  const { data } = await supabaseAdmin
    .from("inventario_series")
    .select("numero_serie")
    .eq("id", reclamo.serie_id)
    .eq("organization_id", organizationId)
    .maybeSingle()
  return (data?.numero_serie as string | undefined) ?? null
}

/** Lo que el ADMIN necesita para elegir entre re-ingreso, cambio y reintegro. */
export async function opcionesResolucion(
  organizationId: string,
  reclamo: ReclamoConUnidad,
  garantia: FilaVistaGarantia
): Promise<OpcionesResolucion> {
  const linea = await leerLinea(organizationId, garantia)
  const cantidad = reclamo.cantidad ?? 1
  const [seriesVendidas, numeroSerie, ventaR, itemsR, devolucionesR, invR] = await Promise.all([
    seriesDeLinea(organizationId, linea),
    numeroSerieReclamada(organizationId, reclamo),
    supabaseAdmin
      .from("ventas")
      .select("id, total, monto_abonado, cliente_id, estado, iva_regimen, iva_tasa")
      .eq("id", linea.ventaId)
      .eq("organization_id", organizationId)
      .single(),
    supabaseAdmin
      .from("items_venta")
      .select("id, cantidad, precio_unitario, descuento, tipo_descuento, porcentaje_descuento, iva_tasa")
      .eq("venta_id", linea.ventaId),
    supabaseAdmin.from("devoluciones_venta").select("id, monto_devolucion, monto_aplicado_deuda").eq("venta_id", linea.ventaId),
    linea.inventarioId
      ? supabaseAdmin
          .from("inventario")
          .select("id, stock, stock_reservado, trackea_series, deleted_at")
          .eq("id", linea.inventarioId)
          .eq("organization_id", organizationId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ])
  for (const r of [ventaR, itemsR, devolucionesR, invR]) if (r.error) throw r.error
  const venta = ventaR.data as {
    total: unknown; monto_abonado: unknown; cliente_id: string | null; estado: string
    iva_regimen?: string | null; iva_tasa?: number | string | null
  }
  const items = conIvaDeVenta((itemsR.data ?? []) as RefundSaleItem[], { regimen: venta.iva_regimen, tasa: venta.iva_tasa })
  const devoluciones = (devolucionesR.data ?? []) as { id: string; monto_devolucion: unknown; monto_aplicado_deuda: unknown }[]
  const inv = invR.data as { id: string; stock: number | null; stock_reservado: number | null; trackea_series: boolean | null; deleted_at: string | null } | null

  let bloqueo: string | null = null
  if (venta.estado !== "COMPLETADA") bloqueo = "La venta está anulada."
  else if (garantia.anulada) bloqueo = "La garantía está anulada."
  else if (cantidad > linea.vendidas - linea.devueltas) bloqueo = "El cliente ya devolvió esas unidades."
  else if (reclamo.serie_id && !seriesVendidas.some((s) => s.id === reclamo.serie_id)) bloqueo = "La unidad reclamada ya se devolvió."

  // Cambio: hay de dónde sacar otra igual. Lo reservado no cuenta (como en el POS).
  const enInventario = !!inv && !inv.deleted_at
  const disponible = enInventario ? Math.max((inv!.stock ?? 0) - Math.max(inv!.stock_reservado ?? 0, 0), 0) : 0
  const llevaSerie = enInventario && inv!.trackea_series === true
  let series: SerieOpcion[] = []
  if (llevaSerie && !bloqueo) {
    const { data, error } = await supabaseAdmin
      .from("inventario_series")
      .select("id, numero_serie")
      .eq("organization_id", organizationId)
      .eq("inventario_id", inv!.id)
      .eq("estado", "DISPONIBLE")
      .order("numero_serie", { ascending: true })
      .limit(MAX_SERIES)
    if (error) throw error
    series = ((data ?? []) as { id: string; numero_serie: string }[]).map((s) => ({ id: s.id, numero: s.numero_serie }))
  }
  const motivoCambio = !enInventario
    ? "El producto no está en el inventario."
    : disponible < cantidad || (llevaSerie && series.length === 0)
      ? "No hay stock para el cambio."
      : null

  // Reintegro: la misma cuenta que la devolución de una venta.
  const { data: devueltosR, error: errDevueltos } = await supabaseAdmin
    .from("items_devolucion")
    .select("item_venta_id, cantidad")
    .in("item_venta_id", items.map((i) => i.id))
  if (errDevueltos) throw errDevueltos
  const devuelto = new Map<string, number>()
  for (const d of (devueltosR ?? []) as { item_venta_id: string; cantidad: unknown }[]) {
    devuelto.set(d.item_venta_id, (devuelto.get(d.item_venta_id) ?? 0) + (Number(d.cantidad) || 0))
  }
  const esTotal = items.every(
    (i) => (devuelto.get(i.id) ?? 0) + (i.id === linea.itemId ? cantidad : 0) >= Number(i.cantidad)
  )
  const suma = (campo: "monto_devolucion" | "monto_aplicado_deuda") =>
    devoluciones.reduce((s, d) => s + (Number(d[campo]) || 0), 0)
  const total = Number(venta.total) || 0
  const valor = bloqueo
    ? 0
    : computeDevolucionMonto(total, items, [{ itemVentaId: linea.itemId, cantidad }], {
        priorRefunded: suma("monto_devolucion"),
        isTotal: esTotal,
      })
  const pendiente = Math.max(total - (Number(venta.monto_abonado) || 0) - suma("monto_aplicado_deuda"), 0)
  const aplicadoDeuda = Math.min(valor, pendiente)

  return {
    unidad: { serieId: reclamo.serie_id ?? null, numeroSerie, cantidad },
    seriesVendidas,
    bloqueo,
    cambio: { disponible, llevaSerie, series, motivo: motivoCambio },
    reintegro: {
      valor,
      aplicadoDeuda,
      reembolso: Math.round((valor - aplicadoDeuda) * 100) / 100,
      tieneCliente: !!venta.cliente_id,
    },
  }
}

const ESTADO_HTTP: Record<string, number> = {
  RECLAMO_NO_ENCONTRADO: 404,
  RECLAMO_YA_DECIDIDO: 409,
  VENTA_ANULADA: 409,
  GARANTIA_ANULADA: 409,
  UNIDAD_NO_DISPONIBLE: 409,
  STOCK_INSUFICIENTE: 409,
  SIN_PRODUCTO: 409,
  SERIE_REQUERIDA: 400,
  SERIE_INVALIDA: 400,
  SERIE_REEMPLAZO_REQUERIDA: 400,
  SERIE_REEMPLAZO_INVALIDA: 409,
  METODO_REQUERIDO: 400,
}

/** "CODIGO: texto" de la base → la respuesta que espera la UI. Cualquier otro error sigue como está. */
export function errorDeResolucion(error: { code?: string; message?: string }): unknown {
  const m = /^([A-Z_]+): ([\s\S]+)$/.exec(error.message ?? "")
  if (m && ESTADO_HTTP[m[1]]) return new ErrorReclamo(ESTADO_HTTP[m[1]], m[1], m[2])
  if (/tiene que tener un cliente/.test(error.message ?? "")) {
    return new ErrorReclamo(400, "VENTA_SIN_CLIENTE", "Para dejarlo como saldo a favor, la venta tiene que tener un cliente.")
  }
  if (error.code === "PGRST202" || error.code === "42883") {
    return new ErrorReclamo(503, "NO_DISPONIBLE", "Esta opción no está disponible en este momento. Probá más tarde.")
  }
  return error
}

export interface ParametrosResolverVenta {
  organizationId: string
  userId: string
  reclamoId: string
  causa?: CausaReclamo | null
  serieFalladaId?: string | null
  request?: Request
}

export interface ResultadoCambio {
  ventaId: string
  cantidad: number
  numeroSerieReemplazo: string | null
}

/** Entrega otra unidad igual. El segundo clic recibe RECLAMO_YA_DECIDIDO y no mueve stock. */
export async function resolverConCambio(p: ParametrosResolverVenta & { serieReemplazoId?: string | null }): Promise<ResultadoCambio> {
  const { data, error } = await supabaseAdmin.rpc("resolver_reclamo_venta_cambio", {
    p_org_id: p.organizationId,
    p_reclamo_id: p.reclamoId,
    p_user_id: p.userId,
    p_serie_fallada_id: p.serieFalladaId ?? null,
    p_serie_reemplazo_id: p.serieReemplazoId ?? null,
    p_causa: p.causa ?? null,
  })
  if (error) throw errorDeResolucion(error)
  const r = data as unknown as ResultadoCambio & { movimientoId: string; costoReemplazo: number | null }
  await auditar(p, "movimientos_inventario", r.movimientoId, {
    tipo: "cambio_garantia",
    reclamo_id: p.reclamoId,
    venta_id: r.ventaId,
    cantidad: r.cantidad,
    serie_entregada: r.numeroSerieReemplazo,
  })
  return r
}

export interface ResultadoReintegro {
  id: string
  numero: string
  tipo: string
  ventaId: string
  montoDevolucion: number
  montoAplicadoDeuda: number
  montoReembolso: number
  metodoReembolso: string | null
}

/** Devuelve la plata de la unidad fallada. El egreso de caja (efectivo) va adentro de la función de la base. */
export async function resolverConReintegro(
  p: ParametrosResolverVenta & { metodo?: MetodoReintegro | null; referencia?: string | null }
): Promise<ResultadoReintegro> {
  const { data, error } = await supabaseAdmin.rpc("resolver_reclamo_venta_reintegro", {
    p_org_id: p.organizationId,
    p_reclamo_id: p.reclamoId,
    p_user_id: p.userId,
    p_serie_fallada_id: p.serieFalladaId ?? null,
    p_metodo_reembolso: p.metodo ?? null,
    p_reembolso_referencia: p.referencia ?? null,
    p_causa: p.causa ?? null,
  })
  if (error) throw errorDeResolucion(error)
  const r = data as unknown as ResultadoReintegro
  await auditar(p, "devoluciones_venta", r.id, {
    numero_devolucion: r.numero,
    venta_id: r.ventaId,
    reclamo_id: p.reclamoId,
    tipo: r.tipo,
    monto_devolucion: r.montoDevolucion,
    monto_aplicado_deuda: r.montoAplicadoDeuda,
  })
  // El mismo evento que una devolución: para quien integra, es una.
  despuesDeResponder(emitWebhookEvent(p.organizationId, "venta.devolucion", {
    id: r.id,
    ventaId: r.ventaId,
    numeroDevolucion: r.numero,
    tipo: r.tipo,
    montoDevolucion: r.montoDevolucion,
    montoAplicadoDeuda: r.montoAplicadoDeuda,
    metodoReembolso: r.metodoReembolso,
  }).catch(() => {}))
  return r
}

/** Lo resuelto ya quedó guardado: una falla de la auditoría no lo deshace ni lo muestra como error. */
async function auditar(
  p: ParametrosResolverVenta,
  entidad: "movimientos_inventario" | "devoluciones_venta",
  id: string,
  datos: Record<string, unknown>
): Promise<void> {
  try {
    await createAuditLogger(p.organizationId, p.userId, p.request).create(entidad, id, datos)
  } catch (err) {
    console.error("Error auditando la resolución del reclamo:", err)
  }
}
