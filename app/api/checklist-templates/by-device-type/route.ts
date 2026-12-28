import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { buscarPlantillaChecklist, plantillaParaTipo } from "@/lib/ordenes/plantilla-checklist"

// GET - Obtener template de checklist por tipo de dispositivo
export async function GET(request: Request) {
  try {
    const { error, organizationId } = await requireAuth()
    if (error) return error

    const { searchParams } = new URL(request.url)
    const tipoDispositivoId = searchParams.get("tipoDispositivoId")

    const plantilla = await buscarPlantillaChecklist(organizationId!, tipoDispositivoId)
    if (!plantilla) {
      return NextResponse.json({ template: null })
    }

    return NextResponse.json({
      template: await plantillaParaTipo(organizationId!, tipoDispositivoId, plantilla),
    })
  } catch (error) {
    console.error("Error fetching checklist template by device type:", error)
    return NextResponse.json(
      { error: "Error al obtener template" },
      { status: 500 }
    )
  }
}
