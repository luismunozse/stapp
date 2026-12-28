import { NextResponse } from "next/server"
import { z } from "zod"
import { requireSuperadmin } from "@/lib/superadmin-auth"
import { supabaseAdmin } from "@/lib/supabase"
import { safeParseBody } from "@/lib/api-utils"
import { createSuperadminAuditLogger } from "@/lib/superadmin-audit"
import { cortarDebitoAntesDeArchivar } from "@/lib/superadmin/cortar-debito"

// Archivado masivo (soft delete). El borrado definitivo NO se hace en masa:
// es de a una organización desde DELETE /organizations/[id]?hard=true, que pide
// el slug exacto y pasa por purgeOrganization (cancela el cobro en el
// proveedor y vacía el storage). Antes este endpoint aceptaba `hard + confirm`
// y hacía un DELETE crudo: sin cancelar la suscripción (el taller se seguía
// cobrando) y dejando el storage huérfano. La UI nunca lo usó.
const MAX_ORGS_POR_LOTE = 100
/** Bajas simultáneas contra MercadoPago o Creem. */
const BAJAS_EN_PARALELO = 5

const bulkDeleteSchema = z.object({
  ids: z
    // Los ids de organizations son cuid (TEXT), no UUID.
    .array(z.string().trim().min(1, "ID de organización inválido").max(64, "ID de organización inválido"))
    .min(1, "Debe seleccionar al menos una organización")
    .max(MAX_ORGS_POR_LOTE, `Máximo ${MAX_ORGS_POR_LOTE} organizaciones por vez`),
  hard: z.boolean().optional(),
})

export async function POST(request: Request) {
  try {
    const { error: authError, email } = await requireSuperadmin()
    if (authError) return authError

    const parsed = await safeParseBody(request, bulkDeleteSchema)
    if ("error" in parsed) return parsed.error

    const { ids, hard } = parsed.data

    if (hard === true) {
      return NextResponse.json(
        {
          error:
            "El borrado definitivo es de a una organización, desde su detalle (pide el slug y cancela el cobro). Acá solo se archiva.",
        },
        { status: 400 }
      )
    }

    // Obtener nombres + slug para guard + log
    const { data: orgs, error: orgsError } = await supabaseAdmin
      .from("organizations")
      .select("id, nombre, slug, deleted_at")
      .in("id", ids)
    if (orgsError) throw orgsError

    // Quedan afuera la org del panel admin y las que ya estaban archivadas: a estas
    // no hay que tocarles la suscripción de nuevo.
    const targetOrgs = (orgs || [])
      .filter((o) => o.slug !== "superadmin" && !o.deleted_at)
      .map((o) => ({ id: o.id, nombre: o.nombre }))
    const targetIds = targetOrgs.map((o) => o.id)

    if (targetIds.length === 0) {
      return NextResponse.json(
        { error: "Ninguna organización para archivar (ya lo estaban, o es la del panel admin)" },
        { status: 400 }
      )
    }

    const audit = createSuperadminAuditLogger(email, request)

    // Archivado (soft delete). Auditoría fail-closed ANTES de archivar.
    const intento = await audit.exigir({
      action: "ARCHIVE",
      entity: "organizations",
      description: `Archivado masivo de ${targetIds.length} organización(es)`,
      metadata: { ids: targetIds, orgs: targetOrgs },
    })
    if (!intento.ok) return intento.respuesta

    // El débito primero, taller por taller: el que no se pudo cortar no se archiva.
    const fallidas: { id: string; nombre: string; motivo: string }[] = []
    const cortadas: string[] = []
    for (let i = 0; i < targetOrgs.length; i += BAJAS_EN_PARALELO) {
      const tanda = targetOrgs.slice(i, i + BAJAS_EN_PARALELO)
      const debitos = await Promise.all(tanda.map((org) => cortarDebitoAntesDeArchivar(org.id, email)))
      debitos.forEach((debito, j) => {
        if (debito.ok) cortadas.push(tanda[j].id)
        else fallidas.push({ ...tanda[j], motivo: debito.motivo })
      })
    }
    const noArchivadas = fallidas.map((f) => `${f.nombre} (${f.motivo})`).join(", ")
    if (cortadas.length === 0) {
      await intento.completar({ error: "baja_en_proveedor", fallidas }, "fallido")
      return NextResponse.json({ error: `No se archivó ninguna: ${noArchivadas}`, fallidas }, { status: 502 })
    }

    const { data: archivadas, error: archiveError } = await supabaseAdmin
      .from("organizations")
      .update({ deleted_at: new Date().toISOString(), deleted_by: email })
      .in("id", cortadas)
      .neq("slug", "superadmin")
      .is("deleted_at", null)
      .select("id")

    if (archiveError) {
      await intento.completar({ error: archiveError.message, fallidas }, "fallido")
      console.error("Bulk archive error:", archiveError)
      return NextResponse.json(
        { error: "Error al archivar organizaciones" },
        { status: 500 }
      )
    }

    const archived = archivadas?.length ?? 0

    await intento.completar({ archived_count: archived, fallidas })

    return NextResponse.json({
      success: true,
      archived,
      deleted: archived,
      fallidas,
      message:
        (archived === 1 ? "1 organización archivada." : `${archived} organizaciones archivadas.`) +
        (noArchivadas ? ` No se archivó: ${noArchivadas}` : ""),
    })
  } catch (error) {
    console.error("Error in bulk delete:", error)
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    )
  }
}
