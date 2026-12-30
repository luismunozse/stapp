import { fetchAllRows } from "@/lib/fetch-all-rows"

export interface Cancelacion {
  organizationId: string
  nombre: string
  slug: string
  canceledAt: string
}

type FilaCancelacion = {
  organization_id: string
  canceled_at: string
  organizations: { id: string; nombre: string; slug: string; activo: boolean; deleted_at: string | null } | null
}

/**
 * Talleres que cancelaron, o no renovaron un pago único, y ya no tienen el plan pago.
 *
 * Al terminar lo pagado pasan a Free (ACTIVE), así que no alcanza con mirar
 * status = CANCELED. Los distingue `canceled_at`, que se borra al volver a
 * pagar. Quedan afuera los que todavía usan lo que pagaron
 * (cancel_at_period_end) y los talleres eliminados.
 */
export async function leerCancelaciones(desde?: Date): Promise<Cancelacion[]> {
  const filas = await fetchAllRows<FilaCancelacion>(
    "subscriptions",
    "id, organization_id, canceled_at, organizations(id, nombre, slug, activo, deleted_at)",
    (q) => {
      const canceladas = q.eq("cancel_at_period_end", false).not("canceled_at", "is", null)
      return desde ? canceladas.gte("canceled_at", desde.toISOString()) : canceladas
    }
  )
  return filas.flatMap((f) => {
    const org = f.organizations
    if (!org || !org.activo || org.deleted_at || org.slug === "superadmin") return []
    return [{ organizationId: f.organization_id, nombre: org.nombre, slug: org.slug, canceledAt: f.canceled_at }]
  })
}
