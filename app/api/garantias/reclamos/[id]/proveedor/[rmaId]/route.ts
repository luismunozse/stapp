import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { createAuditLogger } from "@/lib/audit"
import { borrarRma, editarRma, rmaSchema } from "@/lib/garantias/rma-servidor"
import { esErrorReclamo } from "@/lib/garantias/errores"

type Ctx = { params: Promise<{ id: string; rmaId: string }> }

/** PUT /api/garantias/reclamos/[id]/proveedor/[rmaId] — estado, monto y datos (446, solo ADMIN). */
export async function PUT(request: Request, { params }: Ctx) {
  try {
    const { error, organizationId, userId } = await requireAdmin()
    if (error) return error
    const { id, rmaId } = await params
    const parsed = rmaSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 })
    }
    const { antes, rma } = await editarRma({ organizationId: organizationId!, reclamoId: id, rmaId, datos: parsed.data })
    await createAuditLogger(organizationId!, userId!, request)
      .update("reclamos_proveedor", rmaId, { ...antes }, { ...rma })
      .catch((e) => console.error("Error auditando el reclamo al proveedor:", e))
    return NextResponse.json(rma)
  } catch (err) {
    if (esErrorReclamo(err)) return err.toResponse()
    console.error("Error guardando el reclamo al proveedor:", err)
    return NextResponse.json({ error: "Error al guardar el reclamo al proveedor" }, { status: 500 })
  }
}

/** DELETE — borrar uno cargado por error, mientras está por enviar. */
export async function DELETE(request: Request, { params }: Ctx) {
  try {
    const { error, organizationId, userId } = await requireAdmin()
    if (error) return error
    const { id, rmaId } = await params
    await borrarRma({ organizationId: organizationId!, reclamoId: id, rmaId })
    await createAuditLogger(organizationId!, userId!, request)
      .delete("reclamos_proveedor", rmaId, { reclamo_id: id })
      .catch((e) => console.error("Error auditando el reclamo al proveedor:", e))
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (esErrorReclamo(err)) return err.toResponse()
    console.error("Error borrando el reclamo al proveedor:", err)
    return NextResponse.json({ error: "Error al borrar el reclamo al proveedor" }, { status: 500 })
  }
}
