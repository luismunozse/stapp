import { supabaseAdmin } from "./supabase"
import { resolveTerminologia } from "./terminologia"

/**
 * Resuelve los campos extras necesarios para dibujar un PDF de cotización
 * a partir de la fila cruda de DB (con equipo_snapshot/checklist_snapshot en JSON).
 *
 * Para el checklist necesitamos hidratar los labels del template, por eso hace
 * un fetch adicional cuando la cotización es tipo PRESUPUESTO con checklist.
 */
export async function buildCotizacionPdfExtras(cotizacion: any) {
  const tipo: "ORDEN" | "PRESUPUESTO" = cotizacion?.tipo === "PRESUPUESTO" ? "PRESUPUESTO" : "ORDEN"

  const equipoRaw = cotizacion?.equipo_snapshot as Record<string, any> | null
  const equipo = tipo === "PRESUPUESTO" && equipoRaw
    ? {
        dispositivo: equipoRaw.dispositivo || "",
        tipoDispositivo: equipoRaw.tipoDispositivo || null,
        marca: equipoRaw.marca || null,
        modelo: equipoRaw.modelo || null,
        color: equipoRaw.color || null,
        imei: equipoRaw.imei || null,
        numeroSerie: equipoRaw.numeroSerie || null,
        problemaReportado: equipoRaw.problemaReportado || "",
      }
    : null

  const cnd = equipoRaw?.condiciones as Record<string, any> | null | undefined
  const condiciones = tipo === "PRESUPUESTO" && cnd && (
    cnd.diagnostico || cnd.plazoEstimadoDias || cnd.anticipoValor ||
    (cnd.garantiaAlcance && cnd.garantiaAlcance !== "NINGUNA") || cnd.politicaAbandonoDias
  )
    ? {
        diagnostico: cnd.diagnostico || null,
        plazoEstimadoDias: typeof cnd.plazoEstimadoDias === "number" ? cnd.plazoEstimadoDias : null,
        anticipoTipo: cnd.anticipoTipo || "porcentaje",
        anticipoValor: typeof cnd.anticipoValor === "number" ? cnd.anticipoValor : 0,
        garantiaDias: typeof cnd.garantiaDias === "number" ? cnd.garantiaDias : 0,
        garantiaAlcance: cnd.garantiaAlcance || "NINGUNA",
        politicaAbandonoDias: typeof cnd.politicaAbandonoDias === "number" ? cnd.politicaAbandonoDias : null,
      }
    : null

  let checklist: { items: Array<{ label: string; valor: string; categoria?: string | null }>; notas?: string | null } | null = null
  const chkSnap = cotizacion?.checklist_snapshot as Record<string, any> | null

  if (tipo === "PRESUPUESTO" && chkSnap && chkSnap.templateId && chkSnap.valores) {
    // Fetch template para mapear itemId → label/categoria
    const { data: template } = await supabaseAdmin
      .from("checklist_templates")
      .select("id, nombre, checklist_template_items (id, label, categoria, tipo, orden)")
      .eq("id", chkSnap.templateId)
      .single()

    const templateItems: Array<{ id: string; label: string; categoria: string; tipo: string; orden: number }> =
      (template as any)?.checklist_template_items || []

    templateItems.sort((a, b) => (a.orden || 0) - (b.orden || 0))

    const items: Array<{ label: string; valor: string; categoria?: string | null }> = []
    for (const ti of templateItems) {
      const raw = chkSnap.valores[ti.id]
      if (raw === undefined || raw === null || raw === "") continue
      let valor: string
      if (typeof raw === "boolean") valor = raw ? "Sí" : "No"
      else valor = String(raw)
      items.push({ label: ti.label, valor, categoria: ti.categoria })
    }

    if (items.length > 0 || chkSnap.notas) {
      checklist = { items, notas: chkSnap.notas || null }
    }
  }

  // Presupuesto sin revisar: el equipo no ingresó al taller (equipo_snapshot.sinRevisar).
  const sinRevisar = tipo === "PRESUPUESTO" && equipoRaw?.sinRevisar === true

  // Vocabulario de la org para el documento: "Vehículo" y "Patente" en un taller
  // mecánico en vez de "Equipo" y "N° de serie". Solo hace falta con equipo.
  let vocabulario: { equipo: string; serie: string } | null = null
  if (equipo && cotizacion?.organization_id) {
    const { data: org } = await supabaseAdmin
      .from("organizations")
      .select("terminologia")
      .eq("id", cotizacion.organization_id)
      .maybeSingle()
    const term = resolveTerminologia((org as any)?.terminologia ?? null)
    vocabulario = { equipo: term.equipo, serie: term.serie }
  }

  // El diagnóstico que el técnico cargó en la orden. Es el mismo que el cliente
  // ya lee en el seguimiento. Si el presupuesto trae uno propio manda ese, y sin
  // revisar no puede haber diagnóstico.
  const diagnosticoOrden: string | null =
    cotizacion?.diagnostico_tecnico || condiciones?.diagnostico || sinRevisar
      ? null
      : cotizacion?.ordenes_servicio?.diagnostico?.trim() || null

  // Los cuatro campos del informe viajan por aca porque las cuatro rutas que
  // emiten el documento -PDF interno, envio por mail, PDF publico y JSON
  // publico- hacen spread de este objeto. Agregarlos en cada ruta seria
  // agregarlos cuatro veces y olvidarse en una.
  return {
    tipo,
    equipo,
    checklist,
    condiciones,
    sinRevisar,
    vocabulario,
    veredicto: cotizacion?.veredicto ?? null,
    diagnosticoTecnico: cotizacion?.diagnostico_tecnico ?? null,
    diagnosticoOrden,
    causaDano: cotizacion?.causa_dano ?? null,
    presentadoAnte: cotizacion?.presentado_ante ?? null,
  }
}
