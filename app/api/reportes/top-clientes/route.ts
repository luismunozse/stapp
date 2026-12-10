import { NextRequest, NextResponse } from "next/server"
import { requireIngresosAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { sucursalParaLectura } from "@/lib/sucursal"
import { traerTodasOFallar } from "@/lib/supabase-paginar"

interface ClienteTop {
  clienteId: string
  nombre: string
  telefono: string | null
  email: string | null
  totalOrdenes: number
  totalGastado: number
  ultimaVisita: string | null
}

/**
 * GET /api/reportes/top-clientes
 * Top 10 clientes por órdenes o monto gastado
 * Solo usuarios Premium
 */
export async function GET(request: NextRequest) {
  try {
    const { error, organizationId, role, session } = await requireIngresosAccess()
    if (error) return error

    const filtro = await sucursalParaLectura({ role, userSucursalId: session!.user.sucursalId ?? null })

    const searchParams = request.nextUrl.searchParams
    const tipo = searchParams.get("tipo") || "ordenes" // 'ordenes' | 'monto'
    const limite = parseInt(searchParams.get("limite") || "10")

    // Query 1: Get all clientes. Paginado: con más de 1000 clientes u órdenes
    // PostgREST cortaba en silencio y el ranking salía con datos de menos.
    const clientes = await traerTodasOFallar<any>(() =>
      supabaseAdmin
        .from("clientes")
        .select("id, nombre, telefono, email")
        .eq("organization_id", organizationId!)
        .order("id")
    )

    // Query 2: Get ordenes with facturas, branch-filtered directly on ordenes_servicio
    // Exclude CANCELADO: cancelled orders are not real work and inflate client ranking
    const ordenes = await traerTodasOFallar<any>(() => {
      let q = supabaseAdmin
        .from("ordenes_servicio")
        .select("id, cliente_id, fecha_ingreso, facturas(total, estado_pago)")
        .eq("organization_id", organizationId!)
        .neq("estado", "CANCELADO")
        .order("id")
      if (!filtro.verTodas && filtro.sucursalId) {
        q = q.eq("sucursal_id", filtro.sucursalId)
      }
      return q
    })

    // Aggregate by client
    const metricsMap = new Map<string, { totalOrdenes: number; totalGastado: number; ultimaVisita: string | null }>()

    for (const orden of ordenes) {
      if (!orden.cliente_id) continue
      const m = metricsMap.get(orden.cliente_id) || { totalOrdenes: 0, totalGastado: 0, ultimaVisita: null }
      m.totalOrdenes++

      const facturasRaw = (orden as any).facturas
      const facturas = Array.isArray(facturasRaw) ? facturasRaw : facturasRaw ? [facturasRaw] : []
      for (const f of facturas) {
        if (f.estado_pago === "PAGADO") {
          m.totalGastado += Number(f.total) || 0
        }
      }

      if (orden.fecha_ingreso && (!m.ultimaVisita || orden.fecha_ingreso > m.ultimaVisita)) {
        m.ultimaVisita = orden.fecha_ingreso
      }

      metricsMap.set(orden.cliente_id, m)
    }

    // Build final list
    const clientesConMetricas: ClienteTop[] = clientes.map((cliente) => {
      const m = metricsMap.get(cliente.id) || { totalOrdenes: 0, totalGastado: 0, ultimaVisita: null }
      return {
        clienteId: cliente.id,
        nombre: cliente.nombre,
        telefono: cliente.telefono,
        email: cliente.email,
        totalOrdenes: m.totalOrdenes,
        totalGastado: m.totalGastado,
        ultimaVisita: m.ultimaVisita,
      }
    })

    // Filtrar clientes sin actividad
    const clientesActivos = clientesConMetricas.filter(
      (c) => c.totalOrdenes > 0 || c.totalGastado > 0
    )

    // Ordenar según el tipo solicitado
    if (tipo === "monto") {
      clientesActivos.sort((a, b) => b.totalGastado - a.totalGastado)
    } else {
      clientesActivos.sort((a, b) => b.totalOrdenes - a.totalOrdenes)
    }

    // Limitar resultados
    const topClientes = clientesActivos.slice(0, limite)

    // Estadísticas generales
    const estadisticas = {
      totalClientes: clientes.length,
      clientesActivos: clientesActivos.length,
      totalOrdenes: clientesActivos.reduce((sum, c) => sum + c.totalOrdenes, 0),
      totalIngresos: clientesActivos.reduce((sum, c) => sum + c.totalGastado, 0),
      promedioOrdenesCliente:
        clientesActivos.length > 0
          ? clientesActivos.reduce((sum, c) => sum + c.totalOrdenes, 0) /
            clientesActivos.length
          : 0,
      promedioGastoCliente:
        clientesActivos.length > 0
          ? clientesActivos.reduce((sum, c) => sum + c.totalGastado, 0) /
            clientesActivos.length
          : 0,
    }

    return NextResponse.json({
      clientes: topClientes,
      estadisticas,
      ordenadoPor: tipo,
    })
  } catch (error) {
    console.error("Error en top clientes:", error)
    return NextResponse.json(
      { error: "Error al obtener top clientes" },
      { status: 500 }
    )
  }
}
