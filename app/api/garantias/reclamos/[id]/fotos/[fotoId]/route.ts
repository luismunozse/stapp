import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { resolverAlcanceOrdenesPorId } from "@/lib/ordenes/alcance-lectura"
import { leerReclamoEnAlcance } from "@/lib/garantias/reclamos"
import { esErrorReclamo } from "@/lib/garantias/errores"
import { borrarFotoReclamo } from "@/lib/garantias/fotos-reclamo"

/**
 * DELETE /api/garantias/reclamos/[id]/fotos/[fotoId] — la borra el ADMIN o
 * quien la subió.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string; fotoId: string }> }) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error
    const { id, fotoId } = await params
    const alcance = await resolverAlcanceOrdenesPorId({
      role,
      userId,
      userSucursalId: session!.user.sucursalId ?? null,
    })
    await leerReclamoEnAlcance(organizationId!, id, alcance)
    const resultado = await borrarFotoReclamo(
      organizationId!,
      id,
      fotoId,
      (creadaPor) => role === "ADMIN" || (creadaPor !== null && creadaPor === userId)
    )
    if (resultado === "no_existe") return NextResponse.json({ error: "Foto no encontrada" }, { status: 404 })
    if (resultado === "prohibido") {
      return NextResponse.json({ error: "Solo quien subió la foto o un administrador puede borrarla." }, { status: 403 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (esErrorReclamo(err)) return err.toResponse()
    console.error("Error borrando la foto del reclamo:", err)
    return NextResponse.json({ error: "Error al borrar la foto" }, { status: 500 })
  }
}
