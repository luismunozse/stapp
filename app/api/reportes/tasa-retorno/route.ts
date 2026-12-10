import { NextResponse } from "next/server"
import { requireAdminOrVendedor } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { hasPlanFeature } from "@/lib/subscriptions"
import { sucursalParaLectura } from "@/lib/sucursal"
import { traerTodasOFallar } from "@/lib/supabase-paginar"

export async function GET() {
  try {
    const { error, organizationId, role, session } = await requireAdminOrVendedor()
    if (error) return error

    const hasFeature = await hasPlanFeature(organizationId!, "advanced_reports")
    if (!hasFeature) {
      return NextResponse.json(
        { error: "Este reporte requiere el plan Profesional", code: "FEATURE_REQUIRED", feature: "advanced_reports" },
        { status: 403 }
      )
    }

    const seisAtras = new Date()
    seisAtras.setMonth(seisAtras.getMonth() - 6)

    const filtro = await sucursalParaLectura({ role, userSucursalId: session!.user.sucursalId ?? null })

    // Obtener clientes con cantidad de órdenes
    // Paginado y sin tragarse el error (PostgREST corta en 1000 filas).
    const clientes = await traerTodasOFallar<any>(() =>
      supabaseAdmin
        .from("clientes")
        .select("id, nombre, telefono")
        .eq("organization_id", organizationId!)
        .order("id")
    )

    if (clientes.length === 0) {
      return NextResponse.json({ tasaRetorno: 0, totalClientes: 0, clientesRecurrentes: 0, topClientes: [] })
    }

    // Obtener órdenes de los últimos 6 meses agrupadas por cliente
    // Exclude CANCELADO: cancelled orders should not count toward return-rate calculation
    const ordenes = await traerTodasOFallar<any>(() => {
      let q = supabaseAdmin
        .from("ordenes_servicio")
        .select("cliente_id")
        .eq("organization_id", organizationId!)
        .gte("fecha_ingreso", seisAtras.toISOString())
        .neq("estado", "CANCELADO")
        .order("id")
      if (!filtro.verTodas && filtro.sucursalId) {
        q = q.eq("sucursal_id", filtro.sucursalId)
      }
      return q
    })

    if (ordenes.length === 0) {
      return NextResponse.json({ tasaRetorno: 0, totalClientes: clientes.length, clientesRecurrentes: 0, topClientes: [] })
    }

    // Contar órdenes por cliente
    const conteo: Record<string, number> = {}
    for (const o of ordenes) {
      conteo[o.cliente_id] = (conteo[o.cliente_id] || 0) + 1
    }

    const clientesConOrdenes = Object.keys(conteo).length
    const clientesRecurrentes = Object.values(conteo).filter((c) => c > 1).length
    const tasaRetorno = clientesConOrdenes > 0
      ? Math.round((clientesRecurrentes / clientesConOrdenes) * 100)
      : 0

    // Top 10 clientes recurrentes
    const topClientes = Object.entries(conteo)
      .filter(([, count]) => count > 1)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 10)
      .map(([clienteId, ordenes]) => {
        const cliente = clientes.find((c) => c.id === clienteId)
        return {
          id: clienteId,
          nombre: cliente?.nombre || "Desconocido",
          telefono: cliente?.telefono || "",
          ordenes,
        }
      })

    return NextResponse.json({
      tasaRetorno,
      totalClientes: clientes.length,
      clientesConOrdenes,
      clientesRecurrentes,
      topClientes,
    })
  } catch (err) {
    console.error("Error en reporte tasa-retorno:", err)
    return NextResponse.json({ error: "Error interno" }, { status: 500 })
  }
}
