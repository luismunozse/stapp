import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { generateSampleData } from "@/lib/onboarding/sample-data"
import { borrarEjemplos, resumenLimpieza } from "@/lib/onboarding/borrar-ejemplos"

export async function POST() {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error

    const result = await generateSampleData(organizationId!)

    return NextResponse.json({
      message: "Datos de ejemplo cargados exitosamente",
      counts: {
        clientes: result.clientes.length,
        ordenes: result.ordenes.length,
        inventario: result.inventario.length,
      },
    })
  } catch (err) {
    console.error("Error generating sample data:", err)
    return NextResponse.json({ error: "Error al generar datos de ejemplo" }, { status: 500 })
  }
}

export async function DELETE() {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error

    const resultado = await borrarEjemplos(organizationId!)

    return NextResponse.json({ message: resumenLimpieza(resultado), ...resultado })
  } catch (err) {
    console.error("Error cleaning sample data:", err)
    return NextResponse.json({ error: "No pudimos borrar los datos de ejemplo. Probá de nuevo." }, { status: 500 })
  }
}
