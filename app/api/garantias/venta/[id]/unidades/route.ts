import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { resolverAlcanceOrdenesPorId } from "@/lib/ordenes/alcance-lectura"
import { leerGarantiaEnAlcance } from "@/lib/garantias/reclamos"
import { unidadesDeGarantiaVenta } from "@/lib/garantias/resolver-venta"
import { esErrorReclamo } from "@/lib/garantias/errores"

/**
 * GET /api/garantias/venta/[id]/unidades — qué unidades de una garantía de
 * venta se pueden reclamar (445): las series que tiene el cliente o, si la
 * línea no lleva, cuántas le quedan sin devolver. Cualquier rol con la garantía
 * en su alcance, igual que registrar el reclamo.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error
    const { id } = await params
    const alcance = await resolverAlcanceOrdenesPorId({
      role,
      userId,
      userSucursalId: session!.user.sucursalId ?? null,
    })
    const garantia = await leerGarantiaEnAlcance(organizationId!, "VENTA", id, alcance)
    return NextResponse.json(await unidadesDeGarantiaVenta(organizationId!, garantia))
  } catch (err) {
    if (esErrorReclamo(err)) return err.toResponse()
    console.error("Error leyendo las unidades de la garantía:", err)
    return NextResponse.json({ error: "Error al leer las unidades de la garantía" }, { status: 500 })
  }
}
