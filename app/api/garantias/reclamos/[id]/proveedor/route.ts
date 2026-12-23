import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { createAuditLogger } from "@/lib/audit"
import { leerReclamoEnAlcance } from "@/lib/garantias/reclamos"
import { crearRma, leerRma, rmaNuevoSchema } from "@/lib/garantias/rma-servidor"
import { esErrorReclamo } from "@/lib/garantias/errores"

type Ctx = { params: Promise<{ id: string }> }

/**
 * GET /api/garantias/reclamos/[id]/proveedor — los reclamos al proveedor de un
 * reclamo de garantía aceptado, qué se puede reclamar y a quién (446, solo ADMIN).
 */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error
    const { id } = await params
    const { reclamo, garantia } = await leerReclamoEnAlcance(organizationId!, id, { tipo: "todas" })
    return NextResponse.json(await leerRma(organizationId!, reclamo, garantia))
  } catch (err) {
    if (esErrorReclamo(err)) return err.toResponse()
    console.error("Error leyendo los reclamos al proveedor:", err)
    return NextResponse.json({ error: "Error al leer los reclamos al proveedor" }, { status: 500 })
  }
}

/** POST — cargar un reclamo al proveedor. Repetir la misma `clave` devuelve el que ya existe. */
export async function POST(request: Request, { params }: Ctx) {
  try {
    const { error, organizationId, userId } = await requireAdmin()
    if (error) return error
    const { id } = await params
    const parsed = rmaNuevoSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 })
    }
    const { reclamo } = await leerReclamoEnAlcance(organizationId!, id, { tipo: "todas" })
    const { rma, repetido } = await crearRma({ organizationId: organizationId!, userId: userId!, reclamo, datos: parsed.data })
    if (!repetido) {
      await createAuditLogger(organizationId!, userId!, request)
        .create("reclamos_proveedor", rma.id, { reclamo_id: id, ...rma })
        .catch((e) => console.error("Error auditando el reclamo al proveedor:", e))
    }
    return NextResponse.json(rma, { status: repetido ? 200 : 201 })
  } catch (err) {
    if (esErrorReclamo(err)) return err.toResponse()
    console.error("Error cargando el reclamo al proveedor:", err)
    return NextResponse.json({ error: "Error al cargar el reclamo al proveedor" }, { status: 500 })
  }
}
