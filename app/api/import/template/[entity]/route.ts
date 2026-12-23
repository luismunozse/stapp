import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { generateCSVTemplate, type EjemploPlantilla } from "@/lib/csv-parser"

/** Rubro, primer tipo y su primera categoría: la fila de ejemplo sale de ahí. */
async function ejemploDelNegocio(organizationId: string): Promise<EjemploPlantilla> {
  const [{ data: org }, { data: tipo }] = await Promise.all([
    supabaseAdmin.from("organizations").select("rubro").eq("id", organizationId).single(),
    supabaseAdmin
      .from("tipos_dispositivo")
      .select("codigo, config")
      .eq("organization_id", organizationId)
      .eq("activo", true)
      .order("orden", { ascending: true })
      .limit(1)
      .maybeSingle(),
  ])
  return { rubro: org?.rubro, tipo: tipo?.codigo, categoria: tipo?.config?.categoriasInventario?.[0] }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ entity: string }> }
) {
  try {
    const { error, organizationId } = await requireAuth()
    if (error) return error

    const { entity } = await params

    if (entity !== 'CLIENTES' && entity !== 'INVENTARIO' && entity !== 'SERVICIOS') {
      return NextResponse.json(
        { error: "Tipo de entidad inválido" },
        { status: 400 }
      )
    }

    const csvContent = generateCSVTemplate(entity, await ejemploDelNegocio(organizationId!))

    const filename = `plantilla_${entity.toLowerCase()}.csv`

    return new NextResponse(csvContent, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    })
  } catch (error) {
    console.error("Error generating template:", error)
    return NextResponse.json(
      { error: "Error al generar plantilla" },
      { status: 500 }
    )
  }
}
