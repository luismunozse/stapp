import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { hasPlanFeature } from "@/lib/subscriptions"

/**
 * GET /api/configuracion/disponible — qué ajustes con requisito puede usar la
 * organización. Lo consulta el buscador de ajustes, que no debería traerse toda
 * la configuración (con el logo) para saber si ofrece ARCA.
 */
export async function GET() {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error

    const [org, facturacion, importaciones] = await Promise.all([
      supabaseAdmin.from("organizations").select("pais").eq("id", organizationId!).single(),
      hasPlanFeature(organizationId!, "facturacion_electronica"),
      hasPlanFeature(organizationId!, "import_export"),
    ])
    if (org.error) throw org.error

    return NextResponse.json({
      // Mismo criterio que la tarjeta de ARCA (facturacionElectronicaDisponible en /api/configuracion).
      arca: org.data?.pais === "AR" && facturacion,
      importaciones,
    })
  } catch (err) {
    console.error("Error leyendo los ajustes disponibles:", err)
    return NextResponse.json({ error: "No pudimos cargar los datos." }, { status: 500 })
  }
}
