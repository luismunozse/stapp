import { fetchAllRows, fetchAllRowsIn } from "@/lib/fetch-all-rows"

type OrgConUltimoRegistro = { id: string; audit_logs: Array<{ created_at: string }> | null }

const SELECT = "id, audit_logs(created_at)"

// El límite es por organización, no del total: la base busca el último registro de cada
// una por audit_logs_org_created_idx. Leer audit_logs directo se corta en 1000 filas, que
// un par de talleres con mucho uso llenan solos, y el resto parece no tener actividad.
const soloElUltimoRegistro = (query: any) =>
  query
    .order("created_at", { referencedTable: "audit_logs", ascending: false })
    .limit(1, { referencedTable: "audit_logs" })

/**
 * Fecha del último registro de auditoría de cada organización (archivadas incluidas).
 * Las que nunca tuvieron actividad no están en el mapa. Sin `orgIds`, lee todas.
 * Si la consulta falla, lanza: un error nunca se degrada a "sin actividad".
 */
export async function ultimaActividadPorOrg(orgIds?: readonly string[]): Promise<Map<string, string>> {
  const filas = orgIds
    ? await fetchAllRowsIn<OrgConUltimoRegistro>("organizations", SELECT, "id", orgIds, soloElUltimoRegistro)
    : await fetchAllRows<OrgConUltimoRegistro>("organizations", SELECT, soloElUltimoRegistro)

  const ultima = new Map<string, string>()
  for (const { id, audit_logs } of filas) {
    const fecha = audit_logs?.[0]?.created_at
    if (fecha) ultima.set(id, fecha)
  }
  return ultima
}
