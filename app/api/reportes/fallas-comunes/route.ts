import { NextResponse } from "next/server"
import { requireAdminOrVendedor } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { hasPlanFeature } from "@/lib/subscriptions"
import { sucursalParaLectura } from "@/lib/sucursal"
import { traerTodasOFallar } from "@/lib/supabase-paginar"
import { contarFallas } from "@/lib/reportes/fallas-comunes"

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
    const tipoDispositivo = searchParams.get("tipo") || null

    const filtro = await sucursalParaLectura({ role, userSucursalId: session!.user.sucursalId ?? null })

    // Obtener problemas reportados y diagnósticos
    // BUG-9 fix: exclude CANCELADO so the denominator (ordenes.length) only counts
    // real orders — consistent with top-clientes/tasa-retorno fixes (PR #143).
    // Paginado y sin tragarse el error: con más de 1000 órdenes PostgREST
    // cortaba en silencio y los porcentajes salían sobre una muestra.
    const ordenes = await traerTodasOFallar<any>(() => {
      let query = supabaseAdmin
        .from("ordenes_servicio")
        .select("problema_reportado, diagnostico, tipo_dispositivo")
        .eq("organization_id", organizationId!)
        .neq("estado", "CANCELADO")
        .order("id")

      if (!filtro.verTodas && filtro.sucursalId) {
        query = query.eq("sucursal_id", filtro.sucursalId)
      }

      if (tipoDispositivo) {
        query = query.eq("tipo_dispositivo", tipoDispositivo)
      }
      return query
    })

    if (ordenes.length === 0) {
      return NextResponse.json({ data: [], total: 0 })
    }

    // Las fallas configuradas de cada tipo. Los inactivos también cuentan:
    // sus órdenes siguen en el reporte. Si no se pueden leer van las del rubro.
    const { data: tipos, error: tiposError } = await supabaseAdmin
      .from("tipos_dispositivo")
      .select("codigo, config")
      .eq("organization_id", organizationId!)
    if (tiposError) console.error("fallas-comunes: no se pudieron leer los tipos:", tiposError)

    const data = contarFallas(ordenes, tipos ?? []).map(({ falla, cantidad }) => ({
      falla,
      cantidad,
      porcentaje: Math.round((cantidad / ordenes.length) * 100),
    }))

    return NextResponse.json({ data, total: ordenes.length })
  } catch (err) {
    console.error("Error en reporte fallas-comunes:", err)
    return NextResponse.json({ error: "Error interno" }, { status: 500 })
  }
}
