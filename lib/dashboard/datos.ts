import { supabaseAdmin } from "@/lib/supabase"
import { aplicarAlcanceOrdenes, type AlcanceOrdenes } from "@/lib/ordenes/alcance-lectura"
import { contarReclamosAbiertos, resumenGarantiasPorVencer } from "@/lib/garantias/listado"
import { ordenesYaCobradas, type FacturaDeOrden } from "@/lib/reportes/facturas-sin-cobro"
import {
  DEFAULT_TIMEZONE,
  dayRangeUtc,
  getZonedParts,
  monthRangeUtc,
  todayInTimeZone,
} from "@/lib/timezone"

/**
 * Dashboard queries, uncached (the page wraps this in unstable_cache; the
 * `alcance` and `timeZone` arguments are part of that cache key). The order-derived numbers
 * (counts, estados, recent orders, invoices, collections) follow the caller's
 * order read scope; ventas and clientes stay org-wide. Warranties come from
 * lib/garantias (same query and scope as the /garantias page).
 */
/** "YYYY-MM-DD" menos `dias` días calendario. */
export function restarDias(fecha: string, dias: number): string {
  const [y, m, d] = fecha.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d - dias)).toISOString().split("T")[0]
}

/**
 * Los últimos 7 días calendario de la organización (el más viejo primero), como
 * "YYYY-MM-DD": las barras del gráfico de ingresos.
 */
export function ultimos7Dias(timeZone: string = DEFAULT_TIMEZONE, now: Date = new Date()): string[] {
  const hoy = todayInTimeZone(timeZone, now)
  return [6, 5, 4, 3, 2, 1, 0].map((i) => restarDias(hoy, i))
}

/**
 * Día calendario ("YYYY-MM-DD") de un timestamp en la zona de la organización.
 * Un valor que ya es una fecha sin hora se devuelve tal cual.
 */
export function diaDeLaOrg(valor: string, timeZone: string = DEFAULT_TIMEZONE): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(valor)) return valor
  return todayInTimeZone(timeZone, new Date(valor))
}

/**
 * Los remitos cuya plata no está ya en un cobro de la orden, sea del
 * período o de otro (`ordenesCobradas`): son el mismo servicio.
 */
export function remitosSinCobro<T extends { orden_id: string }>(
  remitos: T[] | null | undefined,
  cobrosDelPeriodo: Array<{ orden_id: string }>,
  ordenesCobradas: string[] | null | undefined
): T[] {
  const cobradas = new Set([...(ordenesCobradas ?? []), ...cobrosDelPeriodo.map((c) => c.orden_id)])
  return (remitos ?? []).filter((r) => !cobradas.has(r.orden_id))
}

export async function consultarDatosDashboard(
  organizationId: string,
  alcance: AlcanceOrdenes,
  timeZone: string = DEFAULT_TIMEZONE
) {
  // Order-derived queries follow the caller's order read scope. The scope is also
  // part of the cache key of the page's unstable_cache (it is an argument).
  // The builders are deliberately loosely typed: a select string held in a variable
  // cannot be parsed by the typed client, and the call sites cast what they read.
  const ordenesQ = (columnas: string, opciones?: { count: "exact"; head: boolean }): any =>
    aplicarAlcanceOrdenes(
      supabaseAdmin
        .from("ordenes_servicio")
        .select(columnas as any, opciones)
        .eq("organization_id", organizationId),
      alcance
    )
  const viaOrden = (query: any): any =>
    aplicarAlcanceOrdenes(query, alcance, { referencedTable: "ordenes_servicio" })
  // cobros_orden carries no branch of its own: it follows the branch of its order.
  const cobrosQ = (columnas: string): any =>
    alcance.tipo === "todas"
      ? supabaseAdmin.from("cobros_orden").select(columnas as any).eq("organization_id", organizationId)
      : viaOrden(
          supabaseAdmin
            .from("cobros_orden")
            .select(`${columnas}, ordenes_servicio!inner(id)` as any)
            .eq("organization_id", organizationId)
        )
  // "Hoy", "este mes" y "últimos 7 días" son días calendario de la organización.
  // Con la hora del servidor (UTC) el día cambiaba a las 21:00 de Argentina y el
  // mes arrancaba a la hora en que se abría el dashboard, no a las 00:00 del 1.
  const ahora = new Date()
  const hoyStr = todayInTimeZone(timeZone, ahora)
  const inicioHoy = new Date(dayRangeUtc(hoyStr, timeZone).desde)
  const { year: anio, month: mes } = getZonedParts(ahora, timeZone)
  const primerDiaMes = monthRangeUtc(anio, mes, timeZone).desde
  // Arranque del primer día del gráfico de 7 días (hoy y los 6 anteriores).
  const hace7Dias = new Date(dayRangeUtc(restarDias(hoyStr, 6), timeZone).desde)
  // Mes anterior (para comparativa)
  const { desde: primerDiaMesAnterior, hasta: ultimoDiaMesAnterior } = monthRangeUtc(anio, mes - 1, timeZone)

  // "Reclamos abiertos" del strip del ADMIN: el total de la pestaña Reclamos
  // abiertos de /garantias (misma consulta). Arranca ya y se espera al final.
  const reclamosAbiertosQ = contarReclamosAbiertos(organizationId, alcance).catch((err) => {
    console.error("Dashboard: no se pudieron contar los reclamos abiertos:", err)
    return 0
  })

  // Remitos pagados de cada período. Salen antes que el resto porque de ellos
  // depende una consulta más (qué órdenes ya tienen la plata en un cobro, de
  // cualquier fecha): una sola para los cuatro, en paralelo con las demás.
  const facturasQ = (columnas: string, desde: Date): any =>
    viaOrden(
      supabaseAdmin
        .from("facturas")
        .select(`${columnas}, orden_id, pagos_parciales(monto), ordenes_servicio!inner(organization_id)` as any)
        .eq("ordenes_servicio.organization_id", organizationId)
    )
      .eq("estado_pago", "PAGADO")
      .gte("fecha", desde.toISOString())
  // Promise.resolve: un builder de supabase-js consulta de nuevo en cada await.
  const facturasMesQ: Promise<any> = Promise.resolve(facturasQ("total", primerDiaMes))
  const facturas7DiasQ: Promise<any> = Promise.resolve(
    facturasQ("total, fecha", hace7Dias).order("fecha", { ascending: true })
  )
  const facturasHoyQ: Promise<any> = Promise.resolve(facturasQ("total", inicioHoy))
  const facturasMesAnteriorQ: Promise<any> = Promise.resolve(
    facturasQ("total", primerDiaMesAnterior).lte("fecha", ultimoDiaMesAnterior.toISOString())
  )
  const ordenesYaCobradasQ = Promise.all([facturasMesQ, facturas7DiasQ, facturasHoyQ, facturasMesAnteriorQ])
    .then((rs) => ordenesYaCobradas(organizationId, rs.flatMap((r) => (r.data ?? []) as FacturaDeOrden[])))
    .catch((err) => {
      // La página igual descarta las que tienen un cobro en el mismo período.
      console.error("Dashboard: no se pudieron leer los cobros de los remitos:", err)
      return new Set<string>()
    })

  const [
    totalOrdenesResult,
    ordenesPendientesResult,
    totalClientesResult,
    itemsBajoStockResult,
    ingresosMensualesResult,
    garantiasPorVencer,
    ordenesPorEstadoResult,
    ingresosUltimos7DiasResult,
    ordenesRecientesResult,
    ventasHoyResult,
    facturasHoyResult,
    cobrosOrdenHoyResult,
    ventasMesResult,
    ventasUltimos7DiasResult,
    ordenesPorTecnicoResult,
    ordenesPendienteCobroResult,
    ordenesFechaVencidaResult,
    cobrosOrdenMesResult,
    cobrosOrdenUltimos7DiasResult,
    // Mes anterior
    ordenesMesAnteriorResult,
    ingresosMesAnteriorResult,
    ventasMesAnteriorResult,
    cobrosMesAnteriorResult,
    clientesMesAnteriorResult,
  ] = await Promise.all([
    ordenesQ("id", { count: "exact", head: true }),
    ordenesQ("id", { count: "exact", head: true })
      .in("estado", ["RECIBIDO", "EN_DIAGNOSTICO", "PRESUPUESTADO", "APROBADO", "EN_REPARACION", "ESPERANDO_REPUESTO"]),
    supabaseAdmin
      .from("clientes")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId),
    supabaseAdmin
      .from("inventario")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .lt("stock", 5),
    facturasMesQ,
    // Garantías por vencer (reparación + venta): la misma consulta que la
    // pestaña "Por vencer" de /garantias, así el número coincide con la lista.
    // Una falla no tumba el dashboard: las otras lecturas tampoco lanzan.
    resumenGarantiasPorVencer(organizationId, alcance).catch((err) => {
      console.error("Dashboard: no se pudieron contar las garantías por vencer:", err)
      return { total: 0, primeras: [] }
    }),
    ordenesQ("estado"),
    facturas7DiasQ,
    ordenesQ(`
        id, numero_orden, codigo_orden, dispositivo, estado, fecha_ingreso,
        clientes (nombre)
      `)
      .order("fecha_ingreso", { ascending: false })
      .limit(5),
    // Ventas de hoy
    supabaseAdmin
      .from("ventas")
      .select("id, total")
      .eq("organization_id", organizationId)
      .eq("estado", "COMPLETADA")
      .gte("created_at", inicioHoy.toISOString()),
    // Facturas pagadas hoy
    facturasHoyQ,
    // Cobros directos a órdenes de hoy
    cobrosQ("monto, orden_id")
      .neq("anulado", true)
      .gte("created_at", inicioHoy.toISOString()),

    // Ventas del mes
    supabaseAdmin
      .from("ventas")
      .select("id, total")
      .eq("organization_id", organizationId)
      .eq("estado", "COMPLETADA")
      .gte("created_at", primerDiaMes.toISOString()),

    // Ventas últimos 7 días (para gráfica de ingresos)
    supabaseAdmin
      .from("ventas")
      .select("total, created_at")
      .eq("organization_id", organizationId)
      .eq("estado", "COMPLETADA")
      .gte("created_at", hace7Dias.toISOString())
      .order("created_at", { ascending: true }),

    ordenesQ(`
        tecnico_id, estado,
        users!ordenes_servicio_tecnico_id_fkey (nombre)
      `)
      .not("tecnico_id", "is", null)
      .in("estado", ["RECIBIDO", "EN_DIAGNOSTICO", "PRESUPUESTADO", "APROBADO", "EN_REPARACION", "ESPERANDO_REPUESTO", "REPARADO", "ENTREGADO", "ENTREGADO_SIN_REPARACION", "ENTREGADO_SIN_COBRO"]),
    // Órdenes con cobro pendiente (para antigüedad de deuda)
    ordenesQ(`
        id, numero_orden, codigo_orden, costo_final, total_cobrado, descuento_cobro,
        estado_cobro, fecha_ingreso, estado,
        clientes (nombre)
      `)
      .in("estado_cobro", ["PENDIENTE", "PARCIAL"])
      .in("estado", ["REPARADO", "ENTREGADO", "ENTREGADO_SIN_REPARACION"])
      .gt("costo_final", 0),
    // Órdenes con fecha prometida vencida
    ordenesQ(`
        id, numero_orden, codigo_orden, dispositivo, estado, fecha_prometida,
        clientes (nombre)
      `)
      .in("estado", ["RECIBIDO", "EN_DIAGNOSTICO", "PRESUPUESTADO", "APROBADO", "EN_REPARACION", "ESPERANDO_REPUESTO"])
      .lt("fecha_prometida", inicioHoy.toISOString())
      .not("fecha_prometida", "is", null),
    // Cobros directos a órdenes (sin factura) del mes actual
    cobrosQ("monto, orden_id")
      .neq("anulado", true)
      .gte("created_at", primerDiaMes.toISOString()),
    // Cobros directos a órdenes últimos 7 días (para gráfica)
    cobrosQ("monto, orden_id, created_at")
      .neq("anulado", true)
      .gte("created_at", hace7Dias.toISOString())
      .order("created_at", { ascending: true }),
    // --- Datos del mes anterior (para comparativa) ---
    // Órdenes pendientes mes anterior
    ordenesQ("id", { count: "exact", head: true })
      .gte("fecha_ingreso", primerDiaMesAnterior.toISOString())
      .lte("fecha_ingreso", ultimoDiaMesAnterior.toISOString()),
    // Ingresos facturas mes anterior
    facturasMesAnteriorQ,
    // Ventas mes anterior
    supabaseAdmin
      .from("ventas")
      .select("id, total")
      .eq("organization_id", organizationId)
      .eq("estado", "COMPLETADA")
      .gte("created_at", primerDiaMesAnterior.toISOString())
      .lte("created_at", ultimoDiaMesAnterior.toISOString()),
    // Cobros directos mes anterior
    cobrosQ("monto, orden_id")
      .neq("anulado", true)
      .gte("created_at", primerDiaMesAnterior.toISOString())
      .lte("created_at", ultimoDiaMesAnterior.toISOString()),
    // Clientes mes anterior
    supabaseAdmin
      .from("clientes")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .lte("created_at", ultimoDiaMesAnterior.toISOString()),
  ])
  const reclamosAbiertos = await reclamosAbiertosQ
  const ordenesCobradas = await ordenesYaCobradasQ

  return {
    totalOrdenesResult,
    ordenesPendientesResult,
    totalClientesResult,
    itemsBajoStockResult,
    ingresosMensualesResult,
    garantiasPorVencer,
    reclamosAbiertos,
    ordenesPorEstadoResult,
    ingresosUltimos7DiasResult,
    ordenesRecientesResult,
    ventasHoyResult,
    facturasHoyResult,
    cobrosOrdenHoyResult,
    ventasMesResult,
    ventasUltimos7DiasResult,
    ordenesPorTecnicoResult,
    ordenesPendienteCobroResult,
    ordenesFechaVencidaResult,
    cobrosOrdenMesResult,
    cobrosOrdenUltimos7DiasResult,
    ordenesMesAnteriorResult,
    ingresosMesAnteriorResult,
    ventasMesAnteriorResult,
    cobrosMesAnteriorResult,
    clientesMesAnteriorResult,
    // Lista y no Set: la página guarda este resultado en caché (JSON).
    ordenesCobradas: [...ordenesCobradas],
    hace7Dias: hace7Dias.toISOString(),
  }
}

