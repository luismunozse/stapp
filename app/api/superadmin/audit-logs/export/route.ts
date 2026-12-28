import { NextResponse } from "next/server"
import { requireSuperadmin } from "@/lib/superadmin-auth"
import { supabaseAdmin } from "@/lib/supabase"
import { createSuperadminAuditLogger } from "@/lib/superadmin-audit"
import { FETCH_PAGE_SIZE, fetchAllRowsIn } from "@/lib/fetch-all-rows"
import { arrayToCSV, type CSVColumn } from "@/lib/csv-export"
import { MAX_REGISTROS_EXPORTADOS, filtrarAuditoria } from "@/lib/superadmin/filtros-auditoria"

interface RegistroAuditoria {
  organization_id: string | null
  user_id: string | null
  action: string
  entity: string
  entity_id: string | null
  changes: { performer_email?: string; description?: string; action_description?: string } | null
  description: string | null
  ip_address: string | null
  created_at: string
}

const COLUMNAS: CSVColumn<Record<string, unknown>>[] = [
  { key: "created_at", header: "Fecha" },
  { key: "action", header: "Acción" },
  { key: "entity", header: "Entidad" },
  { key: "organizacion", header: "Organización" },
  { key: "usuario", header: "Usuario" },
  { key: "email", header: "Email" },
  { key: "ip_address", header: "IP" },
  { key: "detalle", header: "Descripción" },
  { key: "entity_id", header: "Entity ID" },
]

export async function GET(request: Request) {
  try {
    const { error, email } = await requireSuperadmin()
    if (error) return error

    const { searchParams } = new URL(request.url)

    // PostgREST corta en 1000 filas por lectura: se pide de a páginas, hasta un tope.
    // Lo que se registre mientras tanto queda afuera: correría las páginas.
    const inicio = new Date().toISOString()
    const logs: RegistroAuditoria[] = []
    let total = 0
    while (logs.length < MAX_REGISTROS_EXPORTADOS) {
      const { data, error: dbError, count } = await filtrarAuditoria(
        supabaseAdmin
          .from("audit_logs")
          .select(
            "id, organization_id, user_id, action, entity, entity_id, changes, description, ip_address, created_at",
            logs.length === 0 ? { count: "exact" } : undefined
          ),
        searchParams
      )
        .lte("created_at", inicio)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(logs.length, logs.length + FETCH_PAGE_SIZE - 1)
      if (dbError) throw dbError
      if (logs.length === 0) total = count ?? 0
      logs.push(...(data ?? []))
      if (!data || data.length < FETCH_PAGE_SIZE) break
    }

    const unicos = (ids: Array<string | null>) => [...new Set(ids.filter((id): id is string => !!id))]
    const [users, orgs] = await Promise.all([
      fetchAllRowsIn<{ id: string; nombre: string; email: string }>("users", "id, nombre, email", "id", unicos(logs.map((l) => l.user_id))),
      fetchAllRowsIn<{ id: string; nombre: string }>("organizations", "id, nombre", "id", unicos(logs.map((l) => l.organization_id))),
    ])
    const usersMap = new Map(users.map((u) => [u.id, u]))
    const orgsMap = new Map(orgs.map((o) => [o.id, o]))

    const csv = arrayToCSV(
      logs.map((log) => {
        const user = log.user_id ? usersMap.get(log.user_id) : null
        const autor = log.changes?.performer_email || "-"
        return {
          ...log,
          organizacion: (log.organization_id && orgsMap.get(log.organization_id)?.nombre) || "-",
          usuario: user?.nombre || autor,
          email: user?.email || autor,
          detalle: log.description || log.changes?.description || log.changes?.action_description || "",
        }
      }),
      COLUMNAS
    )

    // Audit log de la exportación
    const auditLogger = createSuperadminAuditLogger(email || null, request)
    auditLogger.log({
      action: "EXPORT",
      entity: "system",
      description: `Exportación de audit logs (${logs.length} registros)`,
      metadata: { filters: Object.fromEntries(searchParams), count: logs.length, total },
    }).catch(() => {})

    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        // Cuántos cumplen el filtro: si son más que los exportados, la pantalla lo avisa.
        "X-Registros-Totales": String(total),
        "Content-Disposition": `attachment; filename="audit-logs-${new Date().toISOString().split("T")[0]}.csv"`,
      },
    })
  } catch (error) {
    console.error("Error exporting audit logs:", error)
    return NextResponse.json(
      { error: "Error al exportar logs de auditoría" },
      { status: 500 }
    )
  }
}
