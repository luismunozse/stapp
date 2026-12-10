import { NextResponse } from "next/server"
import { requireAdminOrVendedor } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { hasPlanFeature } from "@/lib/subscriptions"
import { sucursalParaLectura } from "@/lib/sucursal"
import { traerTodasOFallar } from "@/lib/supabase-paginar"
import { DEFAULT_TIMEZONE, getZonedParts, monthRangeUtc } from "@/lib/timezone"

export async function GET(request: Request) {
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

    const { searchParams } = new URL(request.url)
    const periodo = searchParams.get("periodo") || "mes" // mes, trimestre, anio

    const { data: orgTz } = await supabaseAdmin
      .from("organizations")
      .select("zona_horaria")
      .eq("id", organizationId!)
      .single()
    const tz: string = orgTz?.zona_horaria ?? DEFAULT_TIMEZONE

    // Fecha de inicio según período, en meses de la organización (no del
    // servidor, que corre en UTC).
    const hoy = getZonedParts(new Date(), tz)
    let fechaInicio: Date
    switch (periodo) {
      case "trimestre":
        fechaInicio = monthRangeUtc(hoy.year, hoy.month - 3, tz).desde
        break
      case "anio":
        fechaInicio = monthRangeUtc(hoy.year - 1, hoy.month, tz).desde
        break
      default: // mes
        fechaInicio = monthRangeUtc(hoy.year, hoy.month - 1, tz).desde
    }

    const filtro = await sucursalParaLectura({ role, userSucursalId: session!.user.sucursalId ?? null })

    // Obtener órdenes completadas con fechas
    const ordenes = await traerTodasOFallar<any>(() => {
      let q = supabaseAdmin
        .from("ordenes_servicio")
        .select("tipo_dispositivo, fecha_ingreso, fecha_completado")
        .eq("organization_id", organizationId!)
        .not("fecha_completado", "is", null)
        .gte("fecha_completado", fechaInicio.toISOString())
        .in("estado", ["REPARADO", "ENTREGADO"])
        .order("id")
      if (!filtro.verTodas && filtro.sucursalId) {
        q = q.eq("sucursal_id", filtro.sucursalId)
      }
      return q
    })

    if (ordenes.length === 0) {
      return NextResponse.json({ data: [], promedioGeneral: 0 })
    }

    // Calcular promedio por tipo de dispositivo
    const porTipo: Record<string, { total: number; count: number }> = {}

    for (const orden of ordenes) {
      const tipo = orden.tipo_dispositivo || "OTRO"
      const ingreso = new Date(orden.fecha_ingreso).getTime()
      const completado = new Date(orden.fecha_completado).getTime()
      const horasReparacion = (completado - ingreso) / (1000 * 60 * 60)

      if (!porTipo[tipo]) {
        porTipo[tipo] = { total: 0, count: 0 }
      }
      porTipo[tipo].total += horasReparacion
      porTipo[tipo].count++
    }

    const data = Object.entries(porTipo).map(([tipo, stats]) => ({
      tipoDispositivo: tipo,
      promedioHoras: Math.round((stats.total / stats.count) * 10) / 10,
      promedioDias: Math.round((stats.total / stats.count / 24) * 10) / 10,
      cantidad: stats.count,
    }))

    const totalHoras = Object.values(porTipo).reduce((acc, s) => acc + s.total, 0)
    const totalCount = Object.values(porTipo).reduce((acc, s) => acc + s.count, 0)
    const promedioGeneral = totalCount > 0 ? Math.round((totalHoras / totalCount / 24) * 10) / 10 : 0

    return NextResponse.json({ data, promedioGeneral })
  } catch (err) {
    console.error("Error en reporte tiempo-reparacion:", err)
    return NextResponse.json({ error: "Error interno" }, { status: 500 })
  }
}
