import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { sucursalParaLectura } from "@/lib/sucursal"
import { ESTADOS_ORDEN_NUNCA_DEVENGAN, NC_ORDEN_ESTADO_EMBED, notaCreditoRestaDevengado } from "@/lib/reportes/notas-credito-devengado"
import { traerTodasOFallar } from "@/lib/supabase-paginar"
import { fetchAllRowsIn } from "@/lib/fetch-all-rows"
import { DEFAULT_TIMEZONE, dayRangeUtc, getZonedParts, monthRangeUtc } from "@/lib/timezone"
import { comisionVendedorDevengada } from "@/lib/reportes/comision-vendedor"
import { contextoCostoInventario, costoCotizacionesAceptadas, inventariosDeRespaldo } from "@/lib/reportes/costo-inventario"

/**
 * Estado de Resultados (P&L) — devengado
 *
 * Estructura:
 *   Ingresos
 *     - Ventas (productos)
 *     - Servicios (órdenes reparadas/entregadas)
 *     - Otros ingresos (movimientos manuales tipo INGRESO)
 *   - Costos
 *     - Costo de productos vendidos (items_venta.costo_unitario_snapshot)
 *     - Costo de repuestos en servicios
 *   = Ganancia bruta
 *   - Gastos operativos (movimientos_caja EGRESO con afecta_rentabilidad = true)
 *   = Ganancia neta
 *
 * Notas:
 *   - Las ventas previas a la migración 090 quedan con costo_unitario_snapshot NULL.
 *     Se cuentan como "costo desconocido" y se reportan aparte para que el usuario
 *     sepa que hay un margen de incertidumbre en el dato histórico.
 *   - "Retiro de socio" y similar (afecta_rentabilidad = false) se excluyen de gastos.
 *   - Todas las lecturas van paginadas y tiran si fallan: antes PostgREST
 *     cortaba en 1000 filas en silencio y un error dejaba el rubro en 0 (si
 *     fallaba la lectura de cobros previos, el ingreso se contaba dos veces).
 */
export async function GET(request: Request) {
  try {
    const { error, organizationId, role, session } = await requireAdmin()
    if (error) return error

    // Resolve branch filter — applied to every P&L sub-source
    const filtro = await sucursalParaLectura({ role, userSucursalId: session!.user.sucursalId ?? null })
    const sid = !filtro.verTodas && filtro.sucursalId ? filtro.sucursalId : null

    const { searchParams } = new URL(request.url)
    const desdeParam = searchParams.get("desde")
    const hastaParam = searchParams.get("hasta")

    const { data: orgData } = await supabaseAdmin
      .from("organizations")
      .select("zona_horaria, comision_aplica_sin_reparacion")
      .eq("id", organizationId!)
      .single()
    const tz: string = orgData?.zona_horaria ?? DEFAULT_TIMEZONE
    // ENTREGADO_SIN_REPARACION solo genera comisión si la org lo habilitó
    const comisionAplicaSinReparacion = orgData?.comision_aplica_sin_reparacion ?? false

    const FECHA = /^\d{4}-\d{2}-\d{2}$/
    if ((desdeParam && !FECHA.test(desdeParam)) || (hastaParam && !FECHA.test(hastaParam))) {
      return NextResponse.json({ error: "Fechas inválidas (formato YYYY-MM-DD)" }, { status: 400 })
    }

    // Días y meses de la organización (default: mes actual). Con la hora del
    // servidor (UTC) lo vendido después de las 21 h de Argentina caía en el día
    // o mes siguiente, y este reporte no coincidía con resumen-ingresos.
    const hoy = getZonedParts(new Date(), tz)
    const mesActual = monthRangeUtc(hoy.year, hoy.month, tz)
    const fechaDesde = desdeParam ? new Date(dayRangeUtc(desdeParam, tz).desde) : mesActual.desde
    const fechaHasta = hastaParam ? new Date(dayRangeUtc(hastaParam, tz).hasta) : mesActual.hasta

    const desdeISO = fechaDesde.toISOString()
    const hastaISO = fechaHasta.toISOString()
    const hastaMs = fechaHasta.getTime()

    // ========================================
    // 1. VENTAS (productos) en el período
    // ========================================
    const ventas = await traerTodasOFallar<any>(() => {
      let q = supabaseAdmin
        .from("ventas")
        .select(`
          id, total, iva_neto, created_at, estado,
          porcentaje_comision, vendedor_id, comision_pagada,
          items_venta (cantidad, precio_unitario, costo_unitario_snapshot),
          devoluciones_venta (monto_devolucion)
        `)
        .eq("organization_id", organizationId!)
        .eq("estado", "COMPLETADA")
        .gte("created_at", desdeISO)
        .lte("created_at", hastaISO)
        .order("id")
      if (sid) q = q.eq("sucursal_id", sid)
      return q
    })

    let ingresosVentas = 0
    let costoProductos = 0
    let comisionVendedores = 0
    let itemsConCostoConocido = 0
    let itemsSinCostoConocido = 0

    for (const v of ventas) {
      const total = parseFloat(v.total || "0")
      ingresosVentas += total
      const items = (v.items_venta || []) as any[]
      for (const it of items) {
        const cantidad = it.cantidad || 0
        if (it.costo_unitario_snapshot != null) {
          costoProductos += cantidad * parseFloat(it.costo_unitario_snapshot)
          itemsConCostoConocido++
        } else {
          itemsSinCostoConocido++
        }
      }

      // Comisión vendedor devengada: neto sin IVA y menos lo devuelto (regla
      // compartida con tendencia-financiera).
      comisionVendedores += comisionVendedorDevengada(v)
    }

    // ========================================
    // 2. SERVICIOS (órdenes) — modelo HÍBRIDO devengado + cobros adelantados
    // ========================================
    // (A) Órdenes terminales en período: ingreso = costo_final - cobros_previos_al_periodo
    //     (resta lo ya contado como adelanto en períodos anteriores).
    // (B) Cobros en período de órdenes NO terminales en período: ingreso adelanto.
    // Evita doble counting cross-período.
    const ordenes = await traerTodasOFallar<any>(() => {
      let q = supabaseAdmin
        .from("ordenes_servicio")
        .select(`
          id, costo_final, fecha_completado, estado,
          porcentaje_comision, tecnico_id,
          repuestos_orden (cantidad, precio_unitario),
          cotizaciones!cotizaciones_orden_id_fkey (
            estado, deleted_at,
            items_cotizacion (cantidad, costo_unitario, inventario:inventario_id(precio_compra, moneda))
          )
        `)
        .eq("organization_id", organizationId!)
        .in("estado", ["REPARADO", "ENTREGADO", "ENTREGADO_SIN_REPARACION", "ENTREGADO_SIN_COBRO"])
        .not("fecha_completado", "is", null)
        .gte("fecha_completado", desdeISO)
        .lte("fecha_completado", hastaISO)
        .order("id")
      if (sid) q = q.eq("sucursal_id", sid)
      return q
    })

    // Cotización para los ítems de cotización sin costo guardado cuyo
    // inventario está en divisa (precio_compra no es en pesos).
    const ctxCosto = await contextoCostoInventario(organizationId!, inventariosDeRespaldo(ordenes))

    // Cobros previos al inicio del período para órdenes terminales en período.
    // De a tramos de ids: un .in() con miles de ids no entra en la URL.
    const terminalIds = ordenes.map((o: any) => o.id)
    const cobrosPreviosByOrden = new Map<string, number>()
    const cobrosPrevios = await fetchAllRowsIn<any>(
      "cobros_orden",
      "orden_id, monto",
      "orden_id",
      terminalIds,
      (q) => q.neq("anulado", true).lt("created_at", desdeISO)
    )
    for (const c of cobrosPrevios) {
      cobrosPreviosByOrden.set(c.orden_id, (cobrosPreviosByOrden.get(c.orden_id) || 0) + Number(c.monto))
    }

    let ingresosServicios = 0
    let ingresosAdelantos = 0
    let costoRepuestos = 0
    let comisionTecnicos = 0

    for (const o of ordenes) {
      const cobrosPrev = cobrosPreviosByOrden.get(o.id) || 0
      const costoFinal = parseFloat(o.costo_final || "0")
      const ingreso = o.estado === "ENTREGADO_SIN_COBRO" ? 0 : Math.max(0, costoFinal - cobrosPrev)
      ingresosServicios += ingreso

      let costoRepO = 0
      for (const r of (o.repuestos_orden || [])) {
        costoRepO += (r.cantidad || 0) * parseFloat(r.precio_unitario || "0")
      }
      // Snapshot (costo_unitario) o, si falta, el costo actual del inventario
      // pasado a moneda local.
      costoRepO += costoCotizacionesAceptadas(o.cotizaciones, ctxCosto)
      costoRepuestos += costoRepO

      // Comisión técnico sobre ganancia devengada (costo_final completo, no neto).
      // El % es contractual y se devenga con el trabajo, no con el cobro.
      // ENTREGADO_SIN_REPARACION only generates commission when the org flag is enabled.
      if (o.tecnico_id && costoFinal > 0 && o.estado !== "ENTREGADO_SIN_COBRO" && (o.estado !== "ENTREGADO_SIN_REPARACION" || comisionAplicaSinReparacion)) {
        const pct = parseFloat(o.porcentaje_comision || "0")
        if (pct > 0) {
          const ganancia = Math.max(0, costoFinal - costoRepO)
          comisionTecnicos += (ganancia * pct) / 100
        }
      }
    }

    // (B) Cobros adelantados: cobros en período de órdenes NO completadas y NO canceladas.
    //     Excluye:
    //       - Terminales del período actual (ya en (A))
    //       - Terminales con fecha_completado <= hasta (ya devengaron full costo_final en su mes)
    //       - CANCELADO / SIN_REPARACION (nunca devengarán)
    const terminalIdsSet = new Set(terminalIds)
    const cobrosPeriodo = await traerTodasOFallar<any>(() => {
      let q = supabaseAdmin
        .from("cobros_orden")
        .select("orden_id, monto, ordenes_servicio!inner(estado, fecha_completado, organization_id, sucursal_id)")
        .eq("ordenes_servicio.organization_id", organizationId!)
        .neq("anulado", true)
        .gte("created_at", desdeISO)
        .lte("created_at", hastaISO)
        .order("id")
      if (sid) q = q.eq("ordenes_servicio.sucursal_id", sid)
      return q
    })

    const ESTADOS_TERMINALES_DEV = new Set(["REPARADO", "ENTREGADO", "ENTREGADO_SIN_REPARACION", "ENTREGADO_SIN_COBRO"])

    for (const c of cobrosPeriodo) {
      if (terminalIdsSet.has(c.orden_id)) continue // ya contado en (A) del período actual
      const os = c.ordenes_servicio
      if (!os) continue
      if (ESTADOS_ORDEN_NUNCA_DEVENGAN.has(os.estado)) continue // nunca devengará
      // Órdenes ya terminales con devengado en período anterior:
      if (ESTADOS_TERMINALES_DEV.has(os.estado) && os.fecha_completado && new Date(os.fecha_completado).getTime() <= hastaMs) {
        continue
      }
      ingresosAdelantos += parseFloat(c.monto || "0")
    }

    ingresosServicios += ingresosAdelantos

    // ========================================
    // 3. OTROS INGRESOS (movimientos manuales tipo INGRESO)
    // ========================================
    const movIngresos = await traerTodasOFallar<any>(() => {
      let q = supabaseAdmin
        .from("movimientos_caja")
        .select("monto, afecta_rentabilidad")
        .eq("organization_id", organizationId!)
        .eq("tipo", "INGRESO")
        .gte("fecha", desdeISO)
        .lte("fecha", hastaISO)
        .order("id")
      if (sid) q = q.eq("sucursal_id", sid)
      return q
    })

    let otrosIngresos = 0
    for (const m of movIngresos) {
      if (m.afecta_rentabilidad !== false) {
        otrosIngresos += parseFloat(m.monto || "0")
      }
    }

    // ========================================
    // 4. COSTOS FINANCIEROS (comisiones de terminales de pago)
    // ========================================
    // Pagos de ventas con costo financiero — scopeado por org + período EN LA
    // PROPIA query (vía ventas!inner). El fetch sin scoping traía filas de todas
    // las orgs y PostgREST lo truncaba a 1000, subestimando el costo financiero
    // de esta org (y sobreestimando la ganancia neta). Espeja tendencia-financiera.
    const pagosVentaCF = await traerTodasOFallar<any>(() => {
      let q = supabaseAdmin
        .from("pagos_venta")
        .select("costo_financiero_monto, ventas!inner(organization_id, estado, created_at, sucursal_id)")
        .eq("ventas.organization_id", organizationId!)
        .eq("ventas.estado", "COMPLETADA")
        .not("costo_financiero_monto", "is", null)
        .gt("costo_financiero_monto", 0)
        .gte("ventas.created_at", desdeISO)
        .lte("ventas.created_at", hastaISO)
        .order("id")
      if (sid) q = q.eq("ventas.sucursal_id", sid)
      return q
    })

    let costosFinancierosVentas = 0
    for (const p of pagosVentaCF) {
      costosFinancierosVentas += parseFloat(p.costo_financiero_monto || "0")
    }

    // Pagos de facturas (servicios) con costo financiero — scopeado por org +
    // período en la query vía facturas!inner→ordenes_servicio!inner (alineado por
    // fecha_completado). Mismo bug/fix que pagos_venta arriba.
    const pagosParcialCF = await traerTodasOFallar<any>(() => {
      let q = supabaseAdmin
        .from("pagos_parciales")
        .select("costo_financiero_monto, facturas!inner(ordenes_servicio!inner(organization_id, fecha_completado, sucursal_id))")
        .eq("facturas.ordenes_servicio.organization_id", organizationId!)
        .not("costo_financiero_monto", "is", null)
        .gt("costo_financiero_monto", 0)
        .not("facturas.ordenes_servicio.fecha_completado", "is", null)
        .gte("facturas.ordenes_servicio.fecha_completado", desdeISO)
        .lte("facturas.ordenes_servicio.fecha_completado", hastaISO)
        .order("id")
      if (sid) q = q.eq("facturas.ordenes_servicio.sucursal_id", sid)
      return q
    })

    let costosFinancierosServicios = 0
    for (const p of pagosParcialCF) {
      costosFinancierosServicios += parseFloat(p.costo_financiero_monto || "0")
    }

    // CF de cobros directos a orden (sin factura) en período
    const cobrosCF = await traerTodasOFallar<any>(() => {
      let q = supabaseAdmin
        .from("cobros_orden")
        .select("costo_financiero_monto, created_at, ordenes_servicio!inner(organization_id, sucursal_id)")
        .eq("organization_id", organizationId!)
        .eq("ordenes_servicio.organization_id", organizationId!)
        .neq("anulado", true)
        .not("costo_financiero_monto", "is", null)
        .gt("costo_financiero_monto", 0)
        .gte("created_at", desdeISO)
        .lte("created_at", hastaISO)
        .order("id")
      if (sid) q = q.eq("ordenes_servicio.sucursal_id", sid)
      return q
    })

    let costosFinancierosCobrosOrden = 0
    for (const c of cobrosCF) {
      costosFinancierosCobrosOrden += parseFloat(c.costo_financiero_monto || "0")
    }

    const totalCostosFinancieros = costosFinancierosVentas + costosFinancierosServicios + costosFinancierosCobrosOrden

    // ========================================
    // 4.4 NOTAS DE CRÉDITO en período → restan ingresos
    // ========================================
    const notasCredito = await traerTodasOFallar<any>(() => {
      let q = supabaseAdmin
        .from("notas_credito")
        .select(`monto, venta_id, orden_id, ${NC_ORDEN_ESTADO_EMBED}`)
        .eq("organization_id", organizationId!)
        .eq("anulada", false)
        .gte("fecha", desdeISO)
        .lte("fecha", hastaISO)
        .order("id")
      if (sid) q = q.eq("sucursal_id", sid)
      return q
    })

    let ncVentas = 0
    let ncServicios = 0
    for (const n of notasCredito) {
      // La NC de una orden que nunca devenga no resta: su ingreso nunca entró.
      if (!notaCreditoRestaDevengado(n)) continue
      const monto = parseFloat(n.monto || "0")
      if (n.venta_id) ncVentas += monto
      else if (n.orden_id) ncServicios += monto
    }
    const totalNotasCredito = ncVentas + ncServicios

    // ========================================
    // 4.4b DEVOLUCIONES de ventas en el período → restan ingresos
    // ========================================
    // Antes no se restaban: una venta devuelta entera seguía sumando como
    // ingreso (y su costo como costo de venta). Se toman en la fecha de la
    // devolución, como las notas de crédito. Solo de ventas vigentes: una
    // venta anulada ya sale entera de los ingresos. Lo que volvió al stock
    // deja de ser costo de venta; lo que no (roto, descartado) sigue siéndolo.
    const devoluciones = await traerTodasOFallar<any>(() => {
      let q = supabaseAdmin
        .from("devoluciones_venta")
        .select(`
          monto_devolucion,
          ventas!inner(estado, sucursal_id),
          items_devolucion (cantidad, restaurar_stock, items_venta (costo_unitario_snapshot))
        `)
        .eq("organization_id", organizationId!)
        .eq("ventas.estado", "COMPLETADA")
        .gte("created_at", desdeISO)
        .lte("created_at", hastaISO)
        .order("id")
      if (sid) q = q.eq("ventas.sucursal_id", sid)
      return q
    })

    let devolucionesVentas = 0
    let costoDevueltoAStock = 0
    for (const d of devoluciones) {
      devolucionesVentas += parseFloat(d.monto_devolucion || "0")
      for (const it of (d.items_devolucion || []) as any[]) {
        const costo = it.items_venta?.costo_unitario_snapshot
        if (it.restaurar_stock && costo != null) {
          costoDevueltoAStock += (it.cantidad || 0) * parseFloat(costo)
        }
      }
    }

    // ========================================
    // 4.5 MERMAS / AJUSTES DE INVENTARIO (SALIDA con afecta_rentabilidad=true)
    // ========================================
    const ajustes = await traerTodasOFallar<any>(() => {
      let q = supabaseAdmin
        .from("ajustes_inventario")
        .select("tipo, cantidad, costo_unitario_snapshot, afecta_rentabilidad")
        .eq("organization_id", organizationId!)
        .eq("direccion", "SALIDA")
        .gte("fecha", desdeISO)
        .lte("fecha", hastaISO)
        .order("id")
      if (sid) q = q.eq("sucursal_id", sid)
      return q
    })

    let costoMerma = 0
    const mermaPorTipo: Record<string, number> = {}
    for (const a of ajustes) {
      if (a.afecta_rentabilidad === false) continue
      const monto = (a.cantidad || 0) * parseFloat(a.costo_unitario_snapshot || "0")
      costoMerma += monto
      mermaPorTipo[a.tipo] = (mermaPorTipo[a.tipo] || 0) + monto
    }

    // ========================================
    // 5. GASTOS (movimientos manuales tipo EGRESO con afecta_rentabilidad = true)
    // ========================================
    const movEgresos = await traerTodasOFallar<any>(() => {
      let q = supabaseAdmin
        .from("movimientos_caja")
        .select(`
          monto, afecta_rentabilidad, categoria_gasto_id,
          categorias_gasto (id, nombre, tipo, color)
        `)
        .eq("organization_id", organizationId!)
        .eq("tipo", "EGRESO")
        .gte("fecha", desdeISO)
        .lte("fecha", hastaISO)
        .order("id")
      if (sid) q = q.eq("sucursal_id", sid)
      return q
    })

    let gastosFijos = 0
    let gastosVariables = 0
    let gastosSinCategorizar = 0
    let gastosNoComputables = 0 // afecta_rentabilidad = false (retiros, etc)
    const porCategoria: Record<
      string,
      { id: string; nombre: string; tipo: string; color: string | null; monto: number }
    > = {}

    for (const m of movEgresos) {
      const monto = parseFloat(m.monto || "0")
      if (m.afecta_rentabilidad === false) {
        gastosNoComputables += monto
        continue
      }
      const cat = (m.categorias_gasto as any) || null
      if (!cat) {
        gastosSinCategorizar += monto
        continue
      }
      if (cat.tipo === "FIJO") gastosFijos += monto
      else gastosVariables += monto

      if (!porCategoria[cat.id]) {
        porCategoria[cat.id] = {
          id: cat.id,
          nombre: cat.nombre,
          tipo: cat.tipo,
          color: cat.color,
          monto: 0,
        }
      }
      porCategoria[cat.id].monto += monto
    }

    if (gastosSinCategorizar > 0) {
      porCategoria["_sin_categorizar"] = {
        id: "_sin_categorizar",
        nombre: "Sin categorizar",
        tipo: "VARIABLE",
        color: "#94a3b8",
        monto: gastosSinCategorizar,
      }
      gastosVariables += gastosSinCategorizar
    }

    // ========================================
    // Cálculos finales
    // ========================================
    const ingresosVentasNeto = Math.max(0, ingresosVentas - ncVentas - devolucionesVentas)
    costoProductos = Math.max(0, costoProductos - costoDevueltoAStock)
    const ingresosServiciosNeto = Math.max(0, ingresosServicios - ncServicios)
    const totalIngresos = ingresosVentasNeto + ingresosServiciosNeto + otrosIngresos
    const totalCostos = costoProductos + costoRepuestos + costoMerma
    const gananciaBruta = totalIngresos - totalCostos
    const totalComisiones = comisionTecnicos + comisionVendedores
    const totalGastos = gastosFijos + gastosVariables
    const gananciaNeta = gananciaBruta - totalGastos - totalCostosFinancieros - totalComisiones

    const margenBruto = totalIngresos > 0 ? (gananciaBruta / totalIngresos) * 100 : 0
    const margenNeto = totalIngresos > 0 ? (gananciaNeta / totalIngresos) * 100 : 0

    return NextResponse.json({
      periodo: {
        desde: fechaDesde.toISOString(),
        hasta: fechaHasta.toISOString(),
      },
      ingresos: {
        ventas: round(ingresosVentasNeto),
        ventasBruto: round(ingresosVentas),
        servicios: round(ingresosServiciosNeto),
        serviciosBruto: round(ingresosServicios),
        serviciosAdelantos: round(ingresosAdelantos),
        otros: round(otrosIngresos),
        total: round(totalIngresos),
      },
      notasCredito: {
        ventas: round(ncVentas),
        servicios: round(ncServicios),
        total: round(totalNotasCredito),
      },
      devoluciones: {
        ventas: round(devolucionesVentas),
        costoDevueltoAStock: round(costoDevueltoAStock),
      },
      costos: {
        productos: round(costoProductos),
        repuestos: round(costoRepuestos),
        merma: round(costoMerma),
        mermaPorTipo: Object.fromEntries(
          Object.entries(mermaPorTipo).map(([k, v]) => [k, round(v)])
        ),
        total: round(totalCostos),
      },
      gananciaBruta: round(gananciaBruta),
      margenBruto: round(margenBruto, 1),
      costosFinancieros: {
        ventas: round(costosFinancierosVentas),
        servicios: round(costosFinancierosServicios),
        cobrosOrden: round(costosFinancierosCobrosOrden),
        total: round(totalCostosFinancieros),
      },
      comisiones: {
        tecnicos: round(comisionTecnicos),
        vendedores: round(comisionVendedores),
        total: round(totalComisiones),
      },
      gastos: {
        fijos: round(gastosFijos),
        variables: round(gastosVariables),
        total: round(totalGastos),
        porCategoria: Object.values(porCategoria)
          .map((c) => ({
            ...c,
            monto: round(c.monto),
            porcentaje: totalGastos > 0 ? round((c.monto / totalGastos) * 100, 1) : 0,
          }))
          .sort((a, b) => b.monto - a.monto),
      },
      gananciaNeta: round(gananciaNeta),
      margenNeto: round(margenNeto, 1),
      // Datos auxiliares
      meta: {
        ventasCount: ventas.length,
        ordenesCount: ordenes.length,
        itemsConCostoConocido,
        itemsSinCostoConocido,
        gastosNoComputables: round(gastosNoComputables),
        movEgresosCount: movEgresos.length,
        movEgresosSinCategoria: movEgresos.filter((m: any) => !m.categorias_gasto && m.afecta_rentabilidad !== false).length,
      },
    })
  } catch (err) {
    console.error("Error en estado-resultados:", err)
    return NextResponse.json(
      { error: "Error al calcular estado de resultados" },
      { status: 500 }
    )
  }
}

function round(n: number, decimals = 2): number {
  const f = Math.pow(10, decimals)
  return Math.round(n * f) / f
}
