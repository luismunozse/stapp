import { supabaseAdmin } from "@/lib/supabase"

export const PAGE = 1000
export const IN_CHUNK = 200

export type Row = Record<string, unknown>

export async function fetchAllRows(table: string, select: string, apply: (q: any) => any): Promise<Row[]> {
  const rows: Row[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await apply(supabaseAdmin.from(table).select(select))
      .order("id")
      .range(from, from + PAGE - 1)
    // Un error no puede degradar a un CSV vacío: el respaldo falla entero.
    if (error) throw new Error(`${table}: ${error.message}`)
    rows.push(...((data ?? []) as Row[]))
    if (!data || data.length < PAGE) break
  }
  return rows
}

/** Filas de una tabla sin `organization_id`: se piden por el id de su padre, de a tandas. */
export async function fetchByIds(
  table: string,
  columna: string,
  ids: string[],
  select = "*",
  apply: (q: any) => any = (q) => q
): Promise<Row[]> {
  const out: Row[] = []
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK)
    out.push(...(await fetchAllRows(table, select, (q) => apply(q.in(columna, chunk)))))
  }
  return out
}
