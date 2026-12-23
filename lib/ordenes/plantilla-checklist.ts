import { supabaseAdmin } from "@/lib/supabase"
import { preguntaFrena, type AlcancePlantilla } from "@/lib/ordenes/checklist-obligatorio"

const SELECT_PLANTILLA = "*, checklist_template_items (*)"

/**
 * Plantilla activa para un tipo de equipo: la suya, si no la general del
 * negocio, y como último recurso cualquiera que tenga activa.
 */
export async function buscarPlantillaChecklist(
  organizationId: string,
  tipoDispositivoId: string | null | undefined,
): Promise<Record<string, any> | null> {
  const activas = () =>
    supabaseAdmin
      .from("checklist_templates")
      .select(SELECT_PLANTILLA)
      .eq("organization_id", organizationId)
      .eq("activo", true)
      .order("orden", { referencedTable: "checklist_template_items", ascending: true })

  if (tipoDispositivoId) {
    const { data } = await activas().eq("tipo_dispositivo_id", tipoDispositivoId).limit(1).single()
    if (data) return data
  }

  const { data: general } = await activas().is("tipo_dispositivo_id", null).limit(1).single()
  if (general) return general

  const { data: cualquiera } = await activas().limit(1).single()
  return cualquiera ?? null
}

/**
 * La plantilla como la consumen los formularios. `requerido` ya sale resuelto
 * para el tipo que se recibe (ver `preguntaFrena`), así la orden nueva y la
 * ficha piden lo mismo.
 */
export async function plantillaParaTipo(
  organizationId: string,
  tipoDispositivoId: string | null | undefined,
  plantilla: Record<string, any>,
) {
  const items: any[] = plantilla.checklist_template_items || []
  const alcance: AlcancePlantilla = !plantilla.tipo_dispositivo_id
    ? "general"
    : plantilla.tipo_dispositivo_id === tipoDispositivoId
      ? "propia"
      : "prestada"

  let rubro: string | null = null
  let tipo: { codigo: string; nombre: string } | null = null
  if (alcance !== "propia" && tipoDispositivoId && items.some((item) => item.requerido)) {
    const [org, tipoFila] = await Promise.all([
      supabaseAdmin.from("organizations").select("rubro").eq("id", organizationId).maybeSingle(),
      supabaseAdmin
        .from("tipos_dispositivo")
        .select("codigo, nombre")
        .eq("id", tipoDispositivoId)
        .eq("organization_id", organizationId)
        .maybeSingle(),
    ])
    rubro = org.data?.rubro ?? null
    tipo = tipoFila.data ?? null
  }

  return {
    id: plantilla.id as string,
    nombre: plantilla.nombre as string,
    items: items.map((item) => ({
      id: item.id,
      label: item.label,
      tipo: item.tipo,
      categoria: item.categoria,
      opciones: item.opciones,
      orden: item.orden,
      requerido: preguntaFrena(item, { rubro, alcance, tipo }),
    })),
  }
}
