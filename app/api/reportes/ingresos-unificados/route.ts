import { NextResponse } from "next/server"
import { requireIngresosAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { sucursalParaLectura } from "@/lib/sucursal"
import { traerTodasOFallar } from "@/lib/supabase-paginar"
import { facturasSinCobro } from "@/lib/reportes/facturas-sin-cobro"
import { leerDevolucionesPeriodo } from "@/lib/reportes/devoluciones-periodo"

export async function GET(request: Request) {
  try {
    const { error, organizationId, role, session } = await requireIngresosAccess()
    if (error) return error

    const filtro = await sucursalParaLectura({ role, userSucursalId: session!.user.sucursalId ?? null })

    const { searchParams } = new URL(request.url)
    const desde = searchParams.get("desde")
    const hasta = searchParams.get("hasta")
    const tipo = searchParams.get("tipo") // VENTA, SERVICIO, o vacío para ambos

    let fechaDesde: Date
    let fechaHasta: Date | null = null

    if (desde && hasta) {
      fechaDesde = new Date(desde)
      fechaHasta = new Date(hasta)
    } else {
      fechaDesde = new Date()
      fechaDesde.setDate(fechaDesde.getDate() - 30)
    }

    // Lecturas paginadas y que tiran si fallan: PostgREST corta en 1000 filas
    // sin avisar, y un error dejaba esa fuente en 0.
    const desdeISO = fechaDesde.toISOString()
    const hastaISO = fechaHasta?.toISOString() ?? null

    // Obtener ventas POS completadas (branch-filtered directly)
    let ventasData: any[] = []
    if (!tipo || tipo === "VENTA") {
      const ventas = await traerTodasOFallar<any>(() => {
        let q = supabaseAdmin
          .from("ventas")
          .select("id, numero_venta, cliente_nombre, total, iva_neto, iva_monto, descuento, metodo_pago, estado, created_at")
          .eq("organization_id", organizationId!)
          .eq("estado", "COMPLETADA")
          .gte("created_at", desdeISO)
          .order("id")
        if (!filtro.verTodas && filtro.sucursalId) q = q.eq("sucursal_id", filtro.sucursalId)
        if (hastaISO) q = q.lte("created_at", hastaISO)
        return q
      })
      ventasData = ventas.map((v) => ({
        id: v.id,
        tipoIngreso: "VENTA" as const,
        numero: String(v.numero_venta),
        clienteNombre: v.cliente_nombre,
        // NET: COALESCE(iva_neto, total) — iva_neto is NULL for EXENTO/legacy (no-op)
        monto: v.iva_neto != null ? parseFloat(v.iva_neto) : parseFloat(v.total),
        montoIva: parseFloat(v.iva_monto || "0"),
        descuento: parseFloat(v.descuento),
        metodoPago: v.metodo_pago,
        estado: v.estado,
        fecha: v.created_at,
      }))
    }

    // Obtener ingresos de facturas de servicio + cobros directos (dedupe por orden)
    // Branch filter: facturas via ordenes_servicio!inner, cobros via ordenes_servicio!inner
    let facturasData: any[] = []
    let cobrosData: any[] = []
    if (!tipo || tipo === "SERVICIO") {
      const [facturasDelPeriodo, cobros] = await Promise.all([
        traerTodasOFallar<any>(() => {
          let q = supabaseAdmin
            .from("facturas")
            .select(`
              id, numero_factura, total, subtotal, iva, estado_pago, fecha, orden_id,
              pagos_parciales (monto),
              ordenes_servicio!inner (
                id, organization_id, sucursal_id,
                clientes (nombre)
              )
            `)
            .eq("ordenes_servicio.organization_id", organizationId!)
            .eq("estado_pago", "PAGADO")
            .gte("fecha", desdeISO)
            .order("id")
          if (!filtro.verTodas && filtro.sucursalId) q = q.eq("ordenes_servicio.sucursal_id", filtro.sucursalId)
          if (hastaISO) q = q.lte("fecha", hastaISO)
          return q
        }),
        traerTodasOFallar<any>(() => {
          let q = supabaseAdmin
            .from("cobros_orden")
            .select(`
              id, monto, created_at, orden_id, metodo_pago,
              ordenes_servicio!inner (
                id, organization_id, sucursal_id, numero_orden, codigo_orden,
                clientes (nombre)
              )
            `)
            .eq("organization_id", organizationId!)
            .eq("ordenes_servicio.organization_id", organizationId!)
            .neq("anulado", true)
            .gte("created_at", desdeISO)
            .order("id")
          if (!filtro.verTodas && filtro.sucursalId) q = q.eq("ordenes_servicio.sucursal_id", filtro.sucursalId)
          if (hastaISO) q = q.lte("created_at", hastaISO)
          return q
        }),
      ])

      facturasData = (await facturasSinCobro(organizationId!, facturasDelPeriodo, cobros))
        .map((f) => ({
          id: f.id,
          tipoIngreso: "SERVICIO" as const,
          numero: f.numero_factura,
          clienteNombre: f.ordenes_servicio?.clientes?.nombre || "Sin cliente",
          // NET income: subtotal (== total when no IVA — EXENTO no-op)
          monto: parseFloat(f.subtotal || f.total),
          montoIva: Number(f.iva || 0),
          descuento: 0,
          metodoPago: "PENDIENTE",
          estado: f.estado_pago,
          fecha: f.fecha,
        }))

      cobrosData = cobros.map((c) => ({
        id: c.id,
        tipoIngreso: "SERVICIO" as const,
        numero: c.ordenes_servicio?.codigo_orden || String(c.ordenes_servicio?.numero_orden || ""),
        clienteNombre: c.ordenes_servicio?.clientes?.nombre || "Sin cliente",
        // Direct order payments have no IVA breakdown — kept at gross (face value)
        monto: parseFloat(c.monto),
        montoIva: 0,
        descuento: 0,
        metodoPago: c.metodo_pago || "EFECTIVO",
        estado: "COBRADO",
        fecha: c.created_at,
      }))
    }

    // Combinar y ordenar por fecha
    const ingresos = [...ventasData, ...facturasData, ...cobrosData].sort(
      (a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime()
    )

    // NET income aggregation (IVA collected is a fiscal liability, not income)
    const totalVentas = ventasData.reduce((sum, v) => sum + v.monto, 0)
    const totalServiciosFacturas = facturasData.reduce((sum, f) => sum + f.monto, 0)
    const totalServiciosCobros = cobrosData.reduce((sum, c) => sum + c.monto, 0)
    const totalServicios = totalServiciosFacturas + totalServiciosCobros
    const totalDescuentos = ventasData.reduce((sum, v) => sum + v.descuento, 0)
    // IVA breakdown: ventas iva_monto + facturas iva; cobros_orden have no breakdown (0)
    const totalIvaVentas = ventasData.reduce((sum, v) => sum + (v.montoIva || 0), 0)
    const totalIvaFacturas = facturasData.reduce((sum, f) => sum + (f.montoIva || 0), 0)
    const totalIva = totalIvaVentas + totalIvaFacturas

    // Notas de crédito de órdenes y devoluciones de ventas — restan ingresos
    // (mismo período + org + sucursal)
    const notasCredito = await traerTodasOFallar<{ monto: string | number | null }>(() => {
      let q = supabaseAdmin
        .from("notas_credito")
        .select("monto")
        .eq("organization_id", organizationId!)
        .eq("anulada", false)
        .gte("fecha", desdeISO)
        .order("id")
      if (!filtro.verTodas && filtro.sucursalId) q = q.eq("sucursal_id", filtro.sucursalId)
      if (hastaISO) q = q.lte("fecha", hastaISO)
      return q
    })
    // Solo servicios: las ventas no están en el total, sus devoluciones tampoco.
    const devoluciones = tipo === "SERVICIO"
      ? []
      : await leerDevolucionesPeriodo({ organizationId: organizationId!, desdeISO, hastaISO, filtro })
    const totalNotasCredito = [...notasCredito, ...devoluciones].reduce((sum, n) => sum + Number(n.monto || 0), 0)

    return NextResponse.json({
      data: ingresos,
      resumen: {
        // NET income (base imponible) after notas de crédito y devoluciones
        totalGeneral: totalVentas + totalServicios - totalNotasCredito,
        totalVentas,
        totalServicios,
        totalIva,
        totalDescuentos,
        totalNotasCredito,
        cantidadVentas: ventasData.length,
        cantidadServicios: facturasData.length + cobrosData.length,
        cantidadTotal: ingresos.length,
      },
    })
  } catch (error) {
    console.error("Error fetching ingresos unificados:", error)
    return NextResponse.json(
      { error: "Error al obtener ingresos unificados" },
      { status: 500 }
    )
  }
}
