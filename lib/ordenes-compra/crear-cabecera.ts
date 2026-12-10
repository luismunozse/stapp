import { supabaseAdmin } from "@/lib/supabase"

/** Intentos de numerar antes de rendirse (cada uno vuelve a pedir el número). */
const MAX_INTENTOS_NUMERO = 5

/**
 * Inserta la cabecera de una orden de compra con el próximo número libre.
 *
 * `get_next_oc_number` devuelve MAX + 1 sin bloquear nada, así que dos altas
 * simultáneas de la misma organización reciben el mismo número. El índice único
 * (organization_id, numero_oc) rechaza a la segunda con 23505 y, antes de esto,
 * el usuario veía un 500. Acá se vuelve a pedir el número y se reintenta: la
 * que perdió la carrera sale con el número siguiente.
 *
 * Cualquier otro error se devuelve tal cual, en el primer intento.
 */
export async function insertarOrdenCompraNumerada(
  organizationId: string,
  cabecera: Record<string, unknown>
): Promise<{ data: any; error: any }> {
  let ultimoError: any = null

  for (let intento = 0; intento < MAX_INTENTOS_NUMERO; intento++) {
    const { data: numeroOC, error: numError } = await supabaseAdmin.rpc("get_next_oc_number", {
      p_org_id: organizationId,
    })
    if (numError) return { data: null, error: numError }

    const { data, error } = await supabaseAdmin
      .from("ordenes_compra")
      .insert({ ...cabecera, organization_id: organizationId, numero_oc: numeroOC })
      .select("*")
      .single()

    if (!error) return { data, error: null }
    if ((error as { code?: string }).code !== "23505") return { data: null, error }
    ultimoError = error
  }

  return { data: null, error: ultimoError }
}
