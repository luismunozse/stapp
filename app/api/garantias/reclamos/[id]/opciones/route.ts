import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { leerReclamoEnAlcance } from "@/lib/garantias/reclamos"
import { opcionesResolucion } from "@/lib/garantias/resolver-venta"
import { esErrorReclamo } from "@/lib/garantias/errores"

/**
 * GET /api/garantias/reclamos/[id]/opciones — cómo se puede resolver un
 * reclamo de VENTA (445, solo ADMIN): la unidad que falló, si hay otra igual en
 * stock (y sus series) y cuánto se reintegraría. Es informativo: al decidir, la
 * base vuelve a validar todo con las filas tomadas.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { error, organizationId, role } = await requireAuth()
    if (error) return error
    if (role !== "ADMIN") {
      return NextResponse.json(
        { error: "Solo un administrador puede resolver reclamos.", code: "SOLO_ADMIN" },
        { status: 403 }
      )
    }
    const { id } = await params
    const { reclamo, garantia } = await leerReclamoEnAlcance(organizationId!, id, { tipo: "todas" })
    if (garantia.origen !== "VENTA") {
      return NextResponse.json(
        { error: "Una reparación en garantía solo se resuelve con un re-ingreso.", code: "RESOLUCION_INVALIDA" },
        { status: 400 }
      )
    }
    return NextResponse.json(await opcionesResolucion(organizationId!, reclamo, garantia))
  } catch (err) {
    if (esErrorReclamo(err)) return err.toResponse()
    console.error("Error leyendo las opciones del reclamo:", err)
    return NextResponse.json({ error: "Error al leer las opciones del reclamo" }, { status: 500 })
  }
}
