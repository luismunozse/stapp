import { escapeOrIlikeTerm } from "@/lib/pg-search"
import { dayRangeUtc } from "@/lib/timezone"

/** Tope de la exportación: más registros no entran en el tiempo ni en la memoria de una respuesta. */
export const MAX_REGISTROS_EXPORTADOS = 20_000

/** Filtros de Auditoría. Los comparten la lista y su exportación: tienen que traer lo mismo. */
export function filtrarAuditoria(query: any, searchParams: URLSearchParams): any {
  const valor = (nombre: string) => searchParams.get(nombre) || ""
  const tab = valor("tab")

  if (tab === "security") {
    query = query.in("action", ["LOGIN", "LOGOUT", "LOGIN_FAILED"])
  } else if (tab === "superadmin") {
    // Toda acción registrada por el helper de superadmin lleva la marca, sea
    // cual sea su `action` (CREATE/UPDATE/ARCHIVE/...); antes se filtraba por
    // una lista fija de acciones y quedaban afuera cambios de rol, archivados,
    // planes, etc. Los logins también llevan la marca: van en "security".
    query = query
      .eq("changes->>is_superadmin_action", "true")
      .not("action", "in", "(LOGIN,LOGOUT,LOGIN_FAILED)")
  }

  if (valor("organizationId")) query = query.eq("organization_id", valor("organizationId"))
  if (valor("entity")) query = query.eq("entity", valor("entity"))
  if (valor("action")) query = query.eq("action", valor("action").toUpperCase())
  if (valor("dateFrom")) query = query.gte("created_at", dayRangeUtc(valor("dateFrom")).desde)
  if (valor("dateTo")) query = query.lte("created_at", dayRangeUtc(valor("dateTo")).hasta)

  const s = escapeOrIlikeTerm(valor("search"))
  if (s) {
    query = query.or(
      ["action", "entity", "ip_address", "description", "changes->>performer_email", "changes->>description"]
        .map((columna) => `${columna}.ilike.%${s}%`)
        .join(",")
    )
  }
  return query
}
