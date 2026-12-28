import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { resolverAlcanceOrdenesPorId } from "@/lib/ordenes/alcance-lectura"
import { leerReclamoEnAlcance } from "@/lib/garantias/reclamos"
import { esErrorReclamo } from "@/lib/garantias/errores"
import { avisosCobertura, esAlcanceCubierto, esCausaReclamo, exclusionesConocidas } from "@/lib/garantias/cobertura"
import { listarFotosReclamo } from "@/lib/garantias/fotos-reclamo"
import { numeroSerieReclamada } from "@/lib/garantias/resolver-venta"

/**
 * GET /api/garantias/reclamos/[id]/evidencia — lo que el ADMIN mira para
 * decidir un reclamo (444): la causa, la cobertura de la garantía, los avisos
 * "esto no lo cubre" (no bloquean), las fotos del reclamo y a qué orden o
 * venta pertenece. Las fotos de recepción, los daños y el checklist los pide
 * el diálogo a las rutas de la orden.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error
    if (role !== "ADMIN") {
      return NextResponse.json(
        { error: "Solo un administrador puede ver la evidencia del reclamo.", code: "SOLO_ADMIN" },
        { status: 403 }
      )
    }
    const { id } = await params
    const alcance = await resolverAlcanceOrdenesPorId({
      role,
      userId,
      userSucursalId: session!.user.sucursalId ?? null,
    })
    const { reclamo, garantia } = await leerReclamoEnAlcance(organizationId!, id, alcance)
    const causa = esCausaReclamo(reclamo.causa) ? reclamo.causa : null
    const alcanceGarantia = esAlcanceCubierto(garantia.alcance) ? garantia.alcance : null
    const [fotosReclamo, serieReclamada] = await Promise.all([
      listarFotosReclamo(organizationId!, id),
      numeroSerieReclamada(organizationId!, reclamo),
    ])

    return NextResponse.json({
      reclamo: {
        id: reclamo.id,
        estado: reclamo.estado,
        descripcion: reclamo.descripcion,
        causa,
        fecha: reclamo.fecha_reclamo ?? null,
      },
      garantia: {
        origen: garantia.origen,
        alcance: alcanceGarantia,
        exclusiones: exclusionesConocidas(garantia.exclusiones ?? []),
        diaVencimiento: garantia.dia_vencimiento,
      },
      avisos: avisosCobertura({ causa, alcance: alcanceGarantia }),
      fotosReclamo,
      ordenOriginal: garantia.orden_id
        ? { id: garantia.orden_id, numero: garantia.codigo_orden ?? (garantia.numero_orden != null ? `#${garantia.numero_orden}` : null) }
        : null,
      venta: garantia.venta_id
        ? {
            id: garantia.venta_id,
            numero: garantia.numero_venta,
            fecha: garantia.fecha_inicio,
            producto: garantia.descripcion,
            serie: garantia.serie ?? null,
            // La unidad que se reclama (445).
            unidad: { numeroSerie: serieReclamada, cantidad: reclamo.cantidad ?? 1 },
          }
        : null,
    })
  } catch (err) {
    if (esErrorReclamo(err)) return err.toResponse()
    console.error("Error leyendo la evidencia del reclamo:", err)
    return NextResponse.json({ error: "Error al leer la evidencia del reclamo" }, { status: 500 })
  }
}
