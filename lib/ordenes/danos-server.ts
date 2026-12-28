import { supabaseAdmin } from "@/lib/supabase"
import { diagramaPorRef, refDiagrama, resolverDiagrama } from "@/components/ordenes/danos/diagramas"
import type { DanoOrden } from "@/lib/ordenes/danos"

const COLUMNAS_DANO = "id, numero, diagrama, vista, x, y, tipo, nota, momento, created_at, created_by"

/**
 * Si el cliente firmó la recepción: en el checklist de la orden o, si vino de una
 * recepción múltiple, en la firma del lote. Ante un error responde que no: es
 * preferible omitir la leyenda a afirmar una firma que no se pudo comprobar.
 */
async function recepcionFirmada(ordenId: string, recepcionId: string | null): Promise<boolean> {
  const [checklist, lote] = await Promise.all([
    supabaseAdmin.from("checklist_recepcion").select("firma_cliente").eq("orden_id", ordenId).maybeSingle(),
    recepcionId
      ? supabaseAdmin.from("recepciones").select("firma_cliente").eq("id", recepcionId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ])
  if (checklist.error || lote.error) {
    console.error("Error al consultar la firma de recepción:", checklist.error ?? lote.error)
  }
  return !!(checklist.data?.firma_cliente || lote.data?.firma_cliente)
}

/**
 * Daños de una orden ordenados por número, el flag "sin daños" y la referencia del diagrama:
 * la del primer pin (de recepción si hay; el dibujo con el que se marcó) y, si no, la que
 * corresponde al tipo de equipo actual.
 */
export async function listarDanosOrden(
  ordenId: string,
  organizationId: string,
  opts: { incluirAutor: boolean },
): Promise<{ danos: DanoOrden[]; sinDanos: boolean; diagrama: string; firmado: boolean }> {
  const { data: orden, error: ordenError } = await supabaseAdmin
    .from("ordenes_servicio")
    .select("id, tipo_dispositivo, recepcion_sin_danos, recepcion_id")
    .eq("id", ordenId)
    .eq("organization_id", organizationId)
    .single()
  if (ordenError && ordenError.code !== "PGRST116") throw ordenError

  const select = opts.incluirAutor ? `${COLUMNAS_DANO}, users:created_by (nombre)` : COLUMNAS_DANO
  const { data: filas, error } = await supabaseAdmin
    .from("orden_danos")
    .select(select)
    .eq("orden_id", ordenId)
    .eq("organization_id", organizationId)
    .order("numero", { ascending: true })
  if (error) throw error

  const danos: DanoOrden[] = ((filas ?? []) as any[]).map((f) => ({
    id: f.id,
    numero: f.numero,
    diagrama: f.diagrama,
    vista: f.vista,
    x: Number(f.x),
    y: Number(f.y),
    tipo: f.tipo,
    nota: f.nota ?? null,
    momento: f.momento,
    createdAt: f.created_at,
    createdByNombre: opts.incluirAutor ? (f.users?.nombre ?? null) : null,
  }))

  // Sin pins de recepción manda el primero de diagnóstico: una orden marcada sobre
  // el genérico no pasa a otro dibujo cuando su tipo de equipo gana uno propio.
  const primerPin = danos.find((d) => d.momento === "recepcion") ?? danos[0]
  const diagrama = primerPin
    ? primerPin.diagrama
    : refDiagrama(resolverDiagrama(orden?.tipo_dispositivo ?? null))

  const firmado =
    danos.some((d) => d.momento === "recepcion") &&
    (await recepcionFirmada(ordenId, orden?.recepcion_id ?? null))

  return { danos, sinDanos: orden?.recepcion_sin_danos === true, diagrama, firmado }
}

export function vistaExisteEnDiagrama(ref: string, vista: string): boolean {
  return diagramaPorRef(ref).vistas.some((v) => v.id === vista)
}
