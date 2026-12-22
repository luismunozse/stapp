import { NextResponse } from "next/server"
import { z } from "zod"
import { requireAuth } from "@/lib/auth-utils"
import { decidirReclamo } from "@/lib/garantias/reclamos"
import { formatReclamo } from "@/lib/garantias/formato"
import { esErrorReclamo } from "@/lib/garantias/errores"
import { CAUSAS_RECLAMO } from "@/lib/garantias/cobertura"
import { METODOS_REINTEGRO, TIPOS_RESOLUCION } from "@/lib/garantias/resolucion"
import { avisoResolucionCliente } from "@/lib/garantias/aviso-resolucion"

const ID = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "Id inválido")

const decisionSchema = z.object({
  accion: z.enum(["aceptar", "rechazar"]),
  motivo: z.string().trim().max(1000).optional().nullable(),
  /** El ADMIN corrige la causa al decidir (444). Sin la clave no se toca. */
  causa: z.enum(CAUSAS_RECLAMO, { message: "La causa del reclamo no existe." }).optional(),
  /** Cómo se resuelve al aceptar (445). Sin la clave: re-ingreso. */
  resolucion: z
    .object({
      tipo: z.enum(TIPOS_RESOLUCION, { message: "Elegí cómo se resuelve el reclamo." }),
      serieFalladaId: ID.optional().nullable(),
      serieReemplazoId: ID.optional().nullable(),
      metodoReembolso: z.enum(METODOS_REINTEGRO, { message: "Ese medio de reembolso no existe." }).optional().nullable(),
      referencia: z.string().trim().max(200).optional().nullable(),
    })
    .optional(),
})

/**
 * PUT /api/garantias/reclamos/[id] — decidir un reclamo (solo ADMIN).
 *   { accion: "aceptar" }                → ACEPTADO + orden de re-ingreso vinculada
 *   { accion: "aceptar", resolucion: { tipo: "CAMBIO", serieReemplazoId? } }
 *   { accion: "aceptar", resolucion: { tipo: "REINTEGRO", metodoReembolso? } }
 *                                         → RESUELTO en el acto (solo venta, 445)
 *   { accion: "rechazar", motivo: "…" }  → RECHAZADO (el motivo es obligatorio)
 * RESUELTO no se pide: lo pone la entrega del re-ingreso.
 */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { error, organizationId, userId, role } = await requireAuth()
    if (error) return error
    // El rol antes de leer nada: cualquier otro recibe el mismo 403 para cualquier id.
    if (role !== "ADMIN") {
      return NextResponse.json(
        { error: "Solo un administrador puede aceptar o rechazar reclamos.", code: "SOLO_ADMIN" },
        { status: 403 }
      )
    }

    const { id } = await params
    const data = decisionSchema.parse(await request.json())
    const decision = await decidirReclamo({
      organizationId: organizationId!,
      actor: { userId: userId!, role },
      reclamoId: id,
      accion: data.accion,
      motivo: data.motivo ?? null,
      causa: data.causa,
      resolucion: data.resolucion,
      request,
    })
    const { reclamo, orden } = decision
    return NextResponse.json({
      reclamo: formatReclamo(reclamo),
      orden: orden
        ? { id: orden.id, numeroOrden: orden.numero_orden, codigoOrden: orden.codigo_orden }
        : null,
      // Cambio o reintegro: un texto listo para mandarle al cliente. No se envía solo.
      avisoCliente: await avisoResolucionCliente(organizationId!, decision),
    })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.issues[0].message }, { status: 400 })
    }
    if (esErrorReclamo(err)) return err.toResponse()
    console.error("Error decidiendo el reclamo de garantía:", err)
    return NextResponse.json({ error: "Error al actualizar el reclamo" }, { status: 500 })
  }
}
